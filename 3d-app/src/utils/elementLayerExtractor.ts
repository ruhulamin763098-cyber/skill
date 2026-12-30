import type { Element3dLayerSpec } from '../types/studio';
import {
  loopsToCompoundPathD,
  traceMaskContoursMarchingSquares,
} from './rasterVectorCut';

export interface ExtractElementLayersOptions {
  /** Working resolution cap for fast deterministic decomposition (default 420px). */
  maxDim?: number;
  /** Maximum distinct element layers emitted (default 10). */
  maxLayers?: number;
  /** Maximum K-means color clusters before merging similar shades (default 12). */
  maxClusters?: number;
  /** Target placement rectangle inside the parent SVG viewBox (matches uvNormBounds * svgSize). */
  placement?: {
    offsetX: number;
    offsetY: number;
    targetW: number;
    targetH: number;
  };
}

interface ColorCluster {
  r: number;
  g: number;
  b: number;
  count: number;
}

interface ConnectedComponent {
  id: number;
  clusterIdx: number;
  pixels: number[];
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  r: number;
  g: number;
  b: number;
  luma: number;
  chroma: number;
  touchesOuterBg: boolean;
  isBroadPanel: boolean;
  isNestedDetail: boolean;
  edgeContrast: number;
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function toHex(r: number, g: number, b: number): string {
  return (
    '#' +
    clamp255(r).toString(16).padStart(2, '0') +
    clamp255(g).toString(16).padStart(2, '0') +
    clamp255(b).toString(16).padStart(2, '0')
  );
}

function rgbDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr * 0.9 + dg * dg * 1.15 + db * db * 0.85;
}

function rgbDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  return Math.sqrt(rgbDistSq(r1, g1, b1, r2, g2, b2));
}

function colorChroma(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function colorLuma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Detects smooth monotonic color ramps (gradients / pre-rendered 3D shading)
 * across strictly interior foreground pixels.
 * Unlike anti-aliased edges (where ΔRGB spikes sharply for 1px then hits 0),
 * smooth gradients step moderately in the SAME RGB direction over consecutive pixels.
 */
function measureCoherentGradientRampRatio(
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
  w: number,
  h: number,
): number {
  let interiorSamples = 0;
  let rampHits = 0;

  for (let y = 1; y < h - 2; y++) {
    const row = y * w;
    for (let x = 1; x < w - 2; x++) {
      const idx = row + x;
      if (!fg[idx] || rgba[idx * 4 + 3] < 220) continue;
      // Only test strictly interior pixels (avoid silhouette AA edges)
      if (!fg[idx - 1] || !fg[idx + 1] || !fg[idx + 2]) continue;
      if (!fg[idx - w] || !fg[idx + w] || !fg[idx + 2 * w]) continue;

      const p0 = idx * 4;
      const px1 = (idx + 1) * 4;
      const px2 = (idx + 2) * 4;
      const py1 = (idx + w) * 4;
      const py2 = (idx + 2 * w) * 4;

      // Horizontal consecutive RGB deltas
      const gx1r = rgba[px1] - rgba[p0];
      const gx1g = rgba[px1 + 1] - rgba[p0 + 1];
      const gx1b = rgba[px1 + 2] - rgba[p0 + 2];
      const gx2r = rgba[px2] - rgba[px1];
      const gx2g = rgba[px2 + 1] - rgba[px1 + 1];
      const gx2b = rgba[px2 + 2] - rgba[px1 + 2];
      const lx1 = Math.hypot(gx1r, gx1g, gx1b);
      const lx2 = Math.hypot(gx2r, gx2g, gx2b);
      const hxRamp =
        lx1 >= 1.3 &&
        lx1 <= 26 &&
        lx2 >= 1.3 &&
        lx2 <= 26 &&
        (gx1r * gx2r + gx1g * gx2g + gx1b * gx2b) / (lx1 * lx2) > 0.52;

      // Vertical consecutive RGB deltas
      const gy1r = rgba[py1] - rgba[p0];
      const gy1g = rgba[py1 + 1] - rgba[p0 + 1];
      const gy1b = rgba[py1 + 2] - rgba[p0 + 2];
      const gy2r = rgba[py2] - rgba[py1];
      const gy2g = rgba[py2 + 1] - rgba[py1 + 1];
      const gy2b = rgba[py2 + 2] - rgba[py1 + 2];
      const ly1 = Math.hypot(gy1r, gy1g, gy1b);
      const ly2 = Math.hypot(gy2r, gy2g, gy2b);
      const vyRamp =
        ly1 >= 1.3 &&
        ly1 <= 26 &&
        ly2 >= 1.3 &&
        ly2 <= 26 &&
        (gy1r * gy2r + gy1g * gy2g + gy1b * gy2b) / (ly1 * ly2) > 0.52;

      interiorSamples++;
      if (hxRamp || vyRamp) rampHits++;
    }
  }

  return interiorSamples >= 120 ? rampHits / interiorSamples : 0;
}

/**
 * Computes the fraction of foreground pixels covered by a broad flat interior light panel
 * (e.g. an enclosed white clock face), ignoring thin borders and outer edges.
 */
function hasFlatInteriorLightPanel(
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
  w: number,
  h: number,
  fgCount: number,
): boolean {
  let flatLight = 0;
  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const idx = row + x;
      if (!fg[idx] || !fg[idx - 2] || !fg[idx + 2] || !fg[idx - 2 * w] || !fg[idx + 2 * w]) {
        continue;
      }
      const p = idx * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      if (colorLuma(r, g, b) > 195 && colorChroma(r, g, b) < 28) {
        const pr = (idx + 1) * 4;
        const pd = (idx + w) * 4;
        if (
          rgbDist(r, g, b, rgba[pr], rgba[pr + 1], rgba[pr + 2]) < 6 &&
          rgbDist(r, g, b, rgba[pd], rgba[pd + 1], rgba[pd + 2]) < 6
        ) {
          flatLight++;
        }
      }
    }
  }
  return flatLight >= fgCount * 0.08;
}

/**
 * Merges adjacent cluster labels whose shared boundary in the ORIGINAL unquantized
 * image is a soft gradient transition rather than a crisp vector/illustration edge.
 */
function mergeSoftBoundaryClusters(
  cleanLabel: Int16Array,
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
  w: number,
  h: number,
  numClusters: number,
): void {
  if (numClusters < 2) return;

  const edgeCounts = new Int32Array(numClusters * numClusters);
  const sharpCounts = new Int32Array(numClusters * numClusters);
  const jumpSums = new Float64Array(numClusters * numClusters);

  const recordEdge = (aIdx: number, bIdx: number, ax: number, ay: number, bx: number, by: number) => {
    const la = cleanLabel[aIdx];
    const lb = cleanLabel[bIdx];
    if (la < 0 || lb < 0 || la === lb) return;
    const lo = la < lb ? la : lb;
    const hi = la < lb ? lb : la;
    const key = lo * numClusters + hi;

    // Sample slightly back from the 1px transition line to skip anti-aliasing softness
    const dx = bx - ax;
    const dy = by - ay;
    const pxA = Math.max(0, Math.min(w - 1, ax - dx));
    const pyA = Math.max(0, Math.min(h - 1, ay - dy));
    const pxB = Math.max(0, Math.min(w - 1, bx + dx));
    const pyB = Math.max(0, Math.min(h - 1, by + dy));
    const ia = fg[pyA * w + pxA] ? (pyA * w + pxA) * 4 : aIdx * 4;
    const ib = fg[pyB * w + pxB] ? (pyB * w + pxB) * 4 : bIdx * 4;

    const jump = rgbDist(
      rgba[ia],
      rgba[ia + 1],
      rgba[ia + 2],
      rgba[ib],
      rgba[ib + 1],
      rgba[ib + 2],
    );
    edgeCounts[key]++;
    jumpSums[key] += jump;
    if (jump >= 28) sharpCounts[key]++;
  };

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (!fg[idx]) continue;
      if (x + 1 < w && fg[idx + 1]) recordEdge(idx, idx + 1, x, y, x + 1, y);
      if (y + 1 < h && fg[idx + w]) recordEdge(idx, idx + w, x, y, x, y + 1);
    }
  }

  // Union-find merge for pairs separated solely by soft shading / gradient drift
  const parent = new Int16Array(numClusters);
  for (let i = 0; i < numClusters; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let a = 0; a < numClusters; a++) {
    for (let b = a + 1; b < numClusters; b++) {
      const key = a * numClusters + b;
      const cnt = edgeCounts[key];
      if (cnt < 8) continue;
      const meanJump = jumpSums[key] / cnt;
      const sharpFrac = sharpCounts[key] / cnt;
      if (meanJump < 24 && sharpFrac < 0.28) {
        union(a, b);
      }
    }
  }

  for (let i = 0; i < cleanLabel.length; i++) {
    if (cleanLabel[i] >= 0) {
      cleanLabel[i] = find(cleanLabel[i]);
    }
  }
}

/**
 * Downsamples preview RGBA into a compact working buffer for fast (<120ms)
 * deterministic element segmentation.
 */
function downsampleCutoutRgba(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxDim: number,
): { w: number; h: number; rgba: Uint8ClampedArray; fg: Uint8Array; fgCount: number } {
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH, 1));
  const w = Math.max(16, Math.round(srcW * scale));
  const h = Math.max(16, Math.round(srcH * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  const fg = new Uint8Array(w * h);
  let fgCount = 0;

  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor((y * srcH) / h);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.floor(((y + 1) * srcH) / h)));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor((x * srcW) / w);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.floor(((x + 1) * srcW) / w)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (rowOff + sx) * 4;
          const a = rgba[i + 3];
          if (a >= 120) {
            sr += rgba[i];
            sg += rgba[i + 1];
            sb += rgba[i + 2];
          }
          sa += a;
          cnt++;
        }
      }
      const oi = (y * w + x) * 4;
      const avgA = cnt > 0 ? sa / cnt : 0;
      out[oi + 3] = clamp255(avgA);
      if (avgA >= 140) {
        let valid = 0;
        let vr = 0;
        let vg = 0;
        let vb = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rowOff = sy * srcW;
          for (let sx = sx0; sx < sx1; sx++) {
            const i = (rowOff + sx) * 4;
            if (rgba[i + 3] >= 120) {
              vr += rgba[i];
              vg += rgba[i + 1];
              vb += rgba[i + 2];
              valid++;
            }
          }
        }
        if (valid > 0) {
          out[oi] = clamp255(vr / valid);
          out[oi + 1] = clamp255(vg / valid);
          out[oi + 2] = clamp255(vb / valid);
        } else {
          out[oi] = clamp255(sr / Math.max(1, cnt));
          out[oi + 1] = clamp255(sg / Math.max(1, cnt));
          out[oi + 2] = clamp255(sb / Math.max(1, cnt));
        }
        fg[y * w + x] = 1;
        fgCount++;
      }
    }
  }
  return { w, h, rgba: out, fg, fgCount };
}

/**
 * Deterministic farthest-point seeded K-means clustering over foreground pixels.
 */
function quantizeForegroundColors(
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
  maxClusters: number,
  fgCount: number,
): ColorCluster[] {
  const sampleStride = Math.max(1, Math.floor(fgCount / 4500));
  const samplesR: number[] = [];
  const samplesG: number[] = [];
  const samplesB: number[] = [];

  let seen = 0;
  for (let i = 0; i < fg.length; i++) {
    if (!fg[i]) continue;
    if (seen % sampleStride === 0) {
      const p = i * 4;
      samplesR.push(rgba[p]);
      samplesG.push(rgba[p + 1]);
      samplesB.push(rgba[p + 2]);
    }
    seen++;
  }

  if (samplesR.length === 0) return [];

  // Deterministic farthest-point initialization (no Math.random jitter!)
  const centers: ColorCluster[] = [
    { r: samplesR[0], g: samplesG[0], b: samplesB[0], count: 0 },
  ];
  const minDist = new Float32Array(samplesR.length).fill(Infinity);

  while (centers.length < maxClusters) {
    const last = centers[centers.length - 1];
    let farIdx = -1;
    let farD = -1;
    for (let s = 0; s < samplesR.length; s++) {
      const d = rgbDistSq(samplesR[s], samplesG[s], samplesB[s], last.r, last.g, last.b);
      if (d < minDist[s]) minDist[s] = d;
      if (minDist[s] > farD) {
        farD = minDist[s];
        farIdx = s;
      }
    }
    if (farIdx < 0 || farD < 22 * 22) break;
    centers.push({
      r: samplesR[farIdx],
      g: samplesG[farIdx],
      b: samplesB[farIdx],
      count: 0,
    });
  }

  const k = centers.length;
  const sumR = new Float64Array(k);
  const sumG = new Float64Array(k);
  const sumB = new Float64Array(k);
  const counts = new Int32Array(k);

  for (let iter = 0; iter < 8; iter++) {
    sumR.fill(0);
    sumG.fill(0);
    sumB.fill(0);
    counts.fill(0);
    for (let s = 0; s < samplesR.length; s++) {
      const r = samplesR[s];
      const g = samplesG[s];
      const b = samplesB[s];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = rgbDistSq(r, g, b, centers[c].r, centers[c].g, centers[c].b);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      sumR[best] += r;
      sumG[best] += g;
      sumB[best] += b;
      counts[best]++;
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        centers[c].r = sumR[c] / counts[c];
        centers[c].g = sumG[c] / counts[c];
        centers[c].b = sumB[c] / counts[c];
        centers[c].count = counts[c];
      }
    }
  }

  // Merge only nearly identical shades so distinct adjacent colors (like hot pink vs rose
  // or sky blue vs medium blue, distance ~40) stay completely separate.
  const mergeThreshSq = 26 * 26;
  const merged: ColorCluster[] = centers
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((c) => ({ ...c }));

  let didMerge = true;
  while (didMerge && merged.length > 2) {
    didMerge = false;
    for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const d = rgbDistSq(
          merged[i].r,
          merged[i].g,
          merged[i].b,
          merged[j].r,
          merged[j].g,
          merged[j].b,
        );
        if (d < mergeThreshSq) {
          const total = merged[i].count + merged[j].count;
          merged[i].r = (merged[i].r * merged[i].count + merged[j].r * merged[j].count) / total;
          merged[i].g = (merged[i].g * merged[i].count + merged[j].g * merged[j].count) / total;
          merged[i].b = (merged[i].b * merged[i].count + merged[j].b * merged[j].count) / total;
          merged[i].count = total;
          merged.splice(j, 1);
          didMerge = true;
          break;
        }
      }
      if (didMerge) break;
    }
  }

  return merged;
}

function buildRoleMaterialHint(r: number, g: number, b: number, role: Element3dLayerSpec['role']) {
  const chroma = colorChroma(r, g, b);
  const luma = colorLuma(r, g, b);
  const isMetallicGrey = chroma < 34 && luma >= 115 && luma <= 215;
  if (isMetallicGrey) {
    return { metalness: 0.36, roughness: 0.24, clearcoat: 0.44 };
  }
  if (role === 'inner-detail') {
    return { metalness: 0.06, roughness: 0.22, clearcoat: 0.42 };
  }
  if (role === 'outer-part') {
    return { metalness: 0.05, roughness: 0.26, clearcoat: 0.4 };
  }
  return { metalness: 0.03, roughness: 0.30, clearcoat: 0.32 };
}

function describeRoleName(role: Element3dLayerSpec['role'], index: number): string {
  switch (role) {
    case 'outer-rim':
      return `Outer Frame ${index + 1}`;
    case 'outer-part':
      return `Outer Part ${index + 1}`;
    case 'inner-detail':
      return `Inner Detail ${index + 1}`;
    default:
      return `Panel ${index + 1}`;
  }
}

/**
 * Extracts separate crisp flat-topped, straight-walled 3D element layers
 * (outer rims/bezels, outer accessories like bells/handles/legs, and nested
 * inner details like clock hands, center pins, numerals, or emblem shapes)
 * completely locally from a clean cutout RGBA image.
 *
 * Smooth gradient / pre-rendered 3D logos are intentionally left intact (returns [])
 * so their continuous color gradient never gets chopped into flat Lego slabs.
 */
export function extractElementLayersFromCutoutRgba(
  rgba: Uint8ClampedArray,
  cutWidth: number,
  cutHeight: number,
  options?: ExtractElementLayersOptions,
): Element3dLayerSpec[] {
  if (cutWidth < 8 || cutHeight < 8 || rgba.length < cutWidth * cutHeight * 4) {
    return [];
  }

  const maxDim = options?.maxDim ?? 420;
  const maxLayers = options?.maxLayers ?? 14;
  const maxClusters = options?.maxClusters ?? 12;

  const { w, h, rgba: smallRgba, fg, fgCount } = downsampleCutoutRgba(
    rgba,
    cutWidth,
    cutHeight,
    maxDim,
  );
  if (fgCount < 180) return [];

  // Guard 1: Keep smooth gradient / pre-rendered 3D artwork completely seamless
  const rampRatio = measureCoherentGradientRampRatio(smallRgba, fg, w, h);
  const hasFlatWhiteDial = hasFlatInteriorLightPanel(smallRgba, fg, w, h, fgCount);
  if (rampRatio >= 0.14 && !hasFlatWhiteDial) {
    return [];
  }
  if (rampRatio >= 0.34) {
    return [];
  }

  const clusters = quantizeForegroundColors(smallRgba, fg, maxClusters, fgCount);
  if (clusters.length < 2) {
    // Single flat solid-color silhouette — no separate inner/outer elements needed
    return [];
  }

  // Assign each foreground pixel to its nearest color cluster
  const labelMap = new Int16Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) {
    if (!fg[i]) continue;
    const p = i * 4;
    const r = smallRgba[p];
    const g = smallRgba[p + 1];
    const b = smallRgba[p + 2];
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < clusters.length; c++) {
      const d = rgbDistSq(r, g, b, clusters[c].r, clusters[c].g, clusters[c].b);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    labelMap[i] = best;
  }

  // 1-pass 3x3 majority mode filter over foreground to erase 1px AA transition rings
  const cleanLabel = new Int16Array(labelMap);
  const voteCounts = new Int32Array(clusters.length);
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = rowOff + x;
      if (!fg[idx]) continue;
      voteCounts.fill(0);
      let topLabel = labelMap[idx];
      let topVotes = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const nr = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) {
          const nl = labelMap[nr + x + dx];
          if (nl >= 0) {
            const v = ++voteCounts[nl];
            if (v > topVotes) {
              topVotes = v;
              topLabel = nl;
            }
          }
        }
      }
      cleanLabel[idx] = topLabel;
    }
  }

  // Merge adjacent clusters whose real unquantized boundary is soft shading/gradient drift
  mergeSoftBoundaryClusters(cleanLabel, smallRgba, fg, w, h, clusters.length);

  // If all regions unified into a single continuous shaded shape, keep seamless texture
  let firstActiveLabel = -1;
  let distinctLabels = 0;
  for (let i = 0; i < cleanLabel.length; i++) {
    const l = cleanLabel[i];
    if (l < 0) continue;
    if (firstActiveLabel === -1) {
      firstActiveLabel = l;
      distinctLabels = 1;
    } else if (l !== firstActiveLabel) {
      distinctLabels = 2;
      break;
    }
  }
  if (distinctLabels < 2) return [];

  // Compute outer boundary proximity (true if within 2px of transparent exterior)
  const nearOuter = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!fg[idx]) continue;
      let hit = false;
      for (let dy = -2; dy <= 2 && !hit; dy++) {
        const ny = y + dy;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !fg[ny * w + nx]) {
            hit = true;
            break;
          }
        }
      }
      if (hit) nearOuter[idx] = 1;
    }
  }

  // 8-connected component labeling within each merged cluster
  const visited = new Uint8Array(w * h);
  const components: ConnectedComponent[] = [];
  const queue = new Int32Array(w * h);
  const minCompArea = Math.max(10, Math.floor(fgCount * 0.0012));

  for (let start = 0; start < w * h; start++) {
    if (!fg[start] || visited[start] || cleanLabel[start] < 0) continue;
    const cIdx = cleanLabel[start];
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    const pixels: number[] = [];
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let touchesOuterBg = false;
    let edgeContrastSum = 0;
    let edgeContrastCnt = 0;

    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      const cy = Math.floor(cur / w);
      const cx = cur - cy * w;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      if (nearOuter[cur]) touchesOuterBg = true;
      const p4 = cur * 4;
      const cr = smallRgba[p4];
      const cg = smallRgba[p4 + 1];
      const cb = smallRgba[p4 + 2];
      sr += cr;
      sg += cg;
      sb += cb;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= h) continue;
        const nRow = ny * w;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = nRow + nx;
          if (!visited[ni] && cleanLabel[ni] === cIdx) {
            visited[ni] = 1;
            queue[tail++] = ni;
          } else if (fg[ni] && cleanLabel[ni] >= 0 && cleanLabel[ni] !== cIdx) {
            const np4 = ni * 4;
            edgeContrastSum += rgbDist(
              cr,
              cg,
              cb,
              smallRgba[np4],
              smallRgba[np4 + 1],
              smallRgba[np4 + 2],
            );
            edgeContrastCnt++;
          }
        }
      }
    }

    const area = pixels.length;
    if (area < minCompArea) continue;
    const mr = sr / area;
    const mg = sg / area;
    const mb = sb / area;
    const luma = colorLuma(mr, mg, mb);
    const chroma = colorChroma(mr, mg, mb);
    const edgeContrast = edgeContrastCnt > 0 ? edgeContrastSum / edgeContrastCnt : 999;

    // Filter out faint pale watermark specks (e.g. Dreamstime spirals on colored rings)
    if (luma > 175 && chroma < 32 && !touchesOuterBg && area < fgCount * 0.015) {
      continue;
    }
    // Skip soft low-contrast shading smudges that aren't true distinct elements
    if (edgeContrast < 26 && area < fgCount * 0.2) {
      continue;
    }

    components.push({
      id: components.length,
      clusterIdx: cIdx,
      pixels,
      area,
      minX,
      minY,
      maxX,
      maxY,
      r: mr,
      g: mg,
      b: mb,
      luma,
      chroma,
      touchesOuterBg,
      isBroadPanel: false,
      isNestedDetail: false,
      edgeContrast,
    });
  }

  if (components.length === 0) return [];

  // Detect broad interior panels (e.g. enclosed white clock dial)
  // that stay recessed on the base body while surrounding rims & inner details rise above them.
  let hasBroadPanel = false;
  for (const comp of components) {
    if (!comp.touchesOuterBg && comp.area >= fgCount * 0.08 && comp.luma > 140) {
      comp.isBroadPanel = true;
      hasBroadPanel = true;
    }
  }

  // Detect nested inner detail components (e.g. clock hands, center pin, numerals, inner emblems)
  for (const comp of components) {
    if (comp.touchesOuterBg || comp.isBroadPanel) continue;
    const cx = (comp.minX + comp.maxX) * 0.5;
    const cy = (comp.minY + comp.maxY) * 0.5;
    for (const parent of components) {
      if (parent.id === comp.id || parent.clusterIdx === comp.clusterIdx) continue;
      if (parent.area <= comp.area * 2.2) continue;
      if (
        cx >= parent.minX &&
        cx <= parent.maxX &&
        cy >= parent.minY &&
        cy <= parent.maxY
      ) {
        comp.isNestedDetail = true;
        break;
      }
    }
  }

  // Bucket components by (role, clusterIdx) so every distinct color+tier becomes a crisp solid 3D mesh
  type LayerBucket = {
    role: Element3dLayerSpec['role'];
    clusterIdx: number;
    pixels: number[];
    sr: number;
    sg: number;
    sb: number;
    area: number;
  };

  const buckets = new Map<string, LayerBucket>();
  // Track largest outer-touching component's cluster as 'outer-rim'
  let largestOuterArea = 0;
  let largestOuterCluster = -1;
  for (const comp of components) {
    if (comp.touchesOuterBg && comp.area > largestOuterArea) {
      largestOuterArea = comp.area;
      largestOuterCluster = comp.clusterIdx;
    }
  }

  for (const comp of components) {
    if (comp.isBroadPanel) continue; // stays cleanly recessed on base face

    // Avoid duplicating the entire solid base silhouette when there is no recessed inner panel
    if (!hasBroadPanel && comp.touchesOuterBg && comp.area >= fgCount * 0.72) {
      continue;
    }

    let role: Element3dLayerSpec['role'];
    if (comp.touchesOuterBg) {
      role = comp.clusterIdx === largestOuterCluster ? 'outer-rim' : 'outer-part';
    } else if (comp.isNestedDetail || comp.area < fgCount * 0.06) {
      role = 'inner-detail';
    } else {
      // Mid-sized non-touching colored ring (e.g. teal inner bezel inside orange alarm clock)
      role = 'outer-rim';
    }

    const key = `${role}:${comp.clusterIdx}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        role,
        clusterIdx: comp.clusterIdx,
        pixels: [],
        sr: 0,
        sg: 0,
        sb: 0,
        area: 0,
      };
      buckets.set(key, b);
    }
    for (let i = 0; i < comp.pixels.length; i++) b.pixels.push(comp.pixels[i]);
    b.sr += comp.r * comp.area;
    b.sg += comp.g * comp.area;
    b.sb += comp.b * comp.area;
    b.area += comp.area;
  }

  const orderedBuckets = Array.from(buckets.values())
    .sort((a, b) => {
      const rank = { 'outer-rim': 0, 'outer-part': 1, 'inner-detail': 2, 'inner-panel': 3 };
      if (rank[a.role] !== rank[b.role]) return rank[a.role] - rank[b.role];
      return b.area - a.area;
    })
    .slice(0, maxLayers);

  const offsetX = options?.placement?.offsetX ?? 0;
  const offsetY = options?.placement?.offsetY ?? 0;
  const targetW = options?.placement?.targetW ?? cutWidth;
  const targetH = options?.placement?.targetH ?? cutHeight;
  const sx = targetW / w;
  const sy = targetH / h;
  const layerMask = new Uint8Array(w * h);
  const layers: Element3dLayerSpec[] = [];

  for (let i = 0; i < orderedBuckets.length; i++) {
    const b = orderedBuckets[i];
    if (b.area < minCompArea) continue;
    layerMask.fill(0);
    for (let k = 0; k < b.pixels.length; k++) {
      layerMask[b.pixels[k]] = 1;
    }

    const minContourArea = b.role === 'inner-detail' ? 8 : 14;
    const simplifyEps = b.role === 'inner-detail' ? 0.45 : 0.65;
    const smoothPasses = b.role === 'inner-detail' ? 1 : 3;
    const rawLoops = traceMaskContoursMarchingSquares(
      layerMask,
      w,
      h,
      minContourArea,
      simplifyEps,
      smoothPasses,
      1,
    );
    if (rawLoops.length === 0) continue;

    // Map traced coordinates cleanly into the exact full-image SVG viewBox crop rectangle
    const scaledLoops = rawLoops.map((loop) =>
      loop.map((pt) => ({ x: offsetX + pt.x * sx, y: offsetY + pt.y * sy })),
    );
    const { d } = loopsToCompoundPathD(scaledLoops);
    if (!d) continue;

    const r = b.sr / b.area;
    const g = b.sg / b.area;
    const bl = b.sb / b.area;
    const matHint = buildRoleMaterialHint(r, g, bl, b.role);
    const areaRatio = b.area / fgCount;

    // Smoothly rounded stepped Z-heights (non-balloon, cohesive 3D elements)
    let depth = 1.65;
    let zOffset = -0.25;
    let bevelSize = 0.34;
    let bevelThickness = 0.46;
    if (b.role === 'outer-rim') {
      depth = areaRatio > 0.25 ? 1.6 : 1.45;
      zOffset = -0.1;
      bevelSize = 0.42;
      bevelThickness = 0.52;
    } else if (b.role === 'outer-part') {
      depth = 2.05;
      zOffset = -0.1;
      bevelSize = 0.36;
      bevelThickness = 0.48;
    } else if (b.role === 'inner-detail') {
      // Smoothly beveled raised details (clock hands, center pin, numerals, inner emblems)
      depth = 1.3;
      zOffset = -0.14;
      bevelSize = 0.16;
      bevelThickness = 0.28;
    }

    layers.push({
      id: `elem_${b.role}_${b.clusterIdx}_${i}`,
      name: describeRoleName(b.role, i),
      role: b.role,
      svgPathD: d,
      color: toHex(r, g, bl),
      zOffset,
      depth,
      bevelSize,
      bevelThickness,
      metalness: matHint.metalness,
      roughness: matHint.roughness,
      clearcoat: matHint.clearcoat,
      areaRatio: Number(areaRatio.toFixed(4)),
    });
  }

  return layers;
}
