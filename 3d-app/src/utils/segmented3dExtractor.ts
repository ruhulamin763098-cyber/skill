import type { Element3dLayerSpec } from '../types/studio';
import {
  loopsToCompoundPathD,
  traceMaskContoursMarchingSquares,
} from './rasterVectorCut';

export interface ExtractSegmentedPartsOptions {
  /** Working resolution cap for fast local (<120ms) segmentation. */
  maxDim?: number;
  /** Maximum distinct 3D segmented parts emitted (default 18). */
  maxParts?: number;
  /** Optional AI-guided hex color palette to keep every identified wedge/part separated. */
  paletteHints?: string[];
  /** Target placement rectangle inside parent SVG viewBox (matches uvNormBounds * svgSize). */
  placement?: {
    offsetX: number;
    offsetY: number;
    targetW: number;
    targetH: number;
  };
}

export interface Segmented3dExtractionResult {
  layers: Element3dLayerSpec[];
  /** True when the image clearly looks like a bold-outlined flat multi-color icon. */
  isSegmentedIcon: boolean;
  /** Fraction of foreground pixels belonging to dark separator outlines. */
  strokeFraction: number;
  /** Number of distinct solid-color regions detected. */
  regionCount: number;
}

interface RawRegion {
  id: number;
  pixels: number[];
  sr: number;
  sg: number;
  sb: number;
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  touchesOuter: boolean;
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

function colorLuma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function colorChroma(r: number, g: number, b: number): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function rgbDist(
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
  return Math.sqrt(dr * dr * 0.9 + dg * dg * 1.15 + db * db * 0.85);
}

function downsampleCutout(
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
      let vr = 0;
      let vg = 0;
      let vb = 0;
      let sa = 0;
      let valid = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (rowOff + sx) * 4;
          const a = rgba[i + 3];
          sa += a;
          cnt++;
          if (a >= 120) {
            vr += rgba[i];
            vg += rgba[i + 1];
            vb += rgba[i + 2];
            valid++;
          }
        }
      }
      const oi = (y * w + x) * 4;
      const avgA = cnt > 0 ? sa / cnt : 0;
      out[oi + 3] = clamp255(avgA);
      if (avgA >= 135 && valid > 0) {
        out[oi] = clamp255(vr / valid);
        out[oi + 1] = clamp255(vg / valid);
        out[oi + 2] = clamp255(vb / valid);
        fg[y * w + x] = 1;
        fgCount++;
      }
    }
  }
  return { w, h, rgba: out, fg, fgCount };
}

function measureInteriorGradientRatio(
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
  stroke: Uint8Array,
  w: number,
  h: number,
): number {
  let samples = 0;
  let rampHits = 0;
  for (let y = 1; y < h - 2; y++) {
    const row = y * w;
    for (let x = 1; x < w - 2; x++) {
      const idx = row + x;
      if (!fg[idx] || stroke[idx]) continue;
      if (
        !fg[idx - 1] || !fg[idx + 1] || !fg[idx + 2] ||
        stroke[idx - 1] || stroke[idx + 1] || stroke[idx + 2] ||
        !fg[idx - w] || !fg[idx + w] || !fg[idx + 2 * w] ||
        stroke[idx - w] || stroke[idx + w] || stroke[idx + 2 * w]
      ) {
        continue;
      }
      const p0 = idx * 4;
      const px1 = (idx + 1) * 4;
      const px2 = (idx + 2) * 4;
      const gx1r = rgba[px1] - rgba[p0];
      const gx1g = rgba[px1 + 1] - rgba[p0 + 1];
      const gx1b = rgba[px1 + 2] - rgba[p0 + 2];
      const gx2r = rgba[px2] - rgba[px1];
      const gx2g = rgba[px2 + 1] - rgba[px1 + 1];
      const gx2b = rgba[px2 + 2] - rgba[px1 + 2];
      const lx1 = Math.hypot(gx1r, gx1g, gx1b);
      const lx2 = Math.hypot(gx2r, gx2g, gx2b);
      const hRamp =
        lx1 >= 1.5 &&
        lx1 <= 24 &&
        lx2 >= 1.5 &&
        lx2 <= 24 &&
        (gx1r * gx2r + gx1g * gx2g + gx1b * gx2b) / (lx1 * lx2) > 0.55;

      const py1 = (idx + w) * 4;
      const py2 = (idx + 2 * w) * 4;
      const gy1r = rgba[py1] - rgba[p0];
      const gy1g = rgba[py1 + 1] - rgba[p0 + 1];
      const gy1b = rgba[py1 + 2] - rgba[p0 + 2];
      const gy2r = rgba[py2] - rgba[py1];
      const gy2g = rgba[py2 + 1] - rgba[py1 + 1];
      const gy2b = rgba[py2 + 2] - rgba[py1 + 2];
      const ly1 = Math.hypot(gy1r, gy1g, gy1b);
      const ly2 = Math.hypot(gy2r, gy2g, gy2b);
      const vRamp =
        ly1 >= 1.5 &&
        ly1 <= 24 &&
        ly2 >= 1.5 &&
        ly2 <= 24 &&
        (gy1r * gy2r + gy1g * gy2g + gy1b * gy2b) / (ly1 * ly2) > 0.55;

      samples++;
      if (hRamp || vRamp) rampHits++;
    }
  }
  return samples >= 80 ? rampHits / samples : 0;
}

function buildPartMaterial(r: number, g: number, b: number) {
  const luma = colorLuma(r, g, b);
  const chroma = colorChroma(r, g, b);

  // Dark slate/charcoal rubber parts (e.g. dropper bulb, collar)
  if (luma < 115 && chroma < 40) {
    return { metalness: 0.05, roughness: 0.34, clearcoat: 0.42 };
  }
  // Light glossy glass/highlight parts (e.g. glass pipette neck, water droplet)
  if (luma > 172 && b >= r - 5 && chroma < 110) {
    return { metalness: 0.06, roughness: 0.08, clearcoat: 0.96 };
  }
  // Rich vibrant glossy clay/toy 3D cushions (color wheel wedges, liquid)
  return { metalness: 0.03, roughness: 0.19, clearcoat: 0.72 };
}

function describePartName(r: number, g: number, b: number, index: number): string {
  const luma = colorLuma(r, g, b);
  const chroma = colorChroma(r, g, b);
  if (chroma < 32) {
    if (luma < 65) return `Dark Part ${index + 1}`;
    if (luma < 155) return `Gray Part ${index + 1}`;
    return `Light Part ${index + 1}`;
  }
  if (r > g && r > b) {
    if (g > 180) return `Yellow Part ${index + 1}`;
    if (g > 105) return `Orange Part ${index + 1}`;
    if (b > 130) return `Pink Part ${index + 1}`;
    return `Red Part ${index + 1}`;
  }
  if (g >= r && g >= b) {
    if (r > 135) return `Lime Part ${index + 1}`;
    if (b > 140) return `Cyan Part ${index + 1}`;
    return `Green Part ${index + 1}`;
  }
  if (g > 155) return `Sky Part ${index + 1}`;
  if (r > 110) return `Purple Part ${index + 1}`;
  return `Blue Part ${index + 1}`;
}

/**
 * Extracts physically separated, thick, rounded 3D parts from flat/outlined multi-color
 * icons (color wheels, badges, pie charts, layered icons with bold outlines).
 *
 * Uses 4-connected color-coherent region growing strictly bounded by dark outline strokes
 * so adjacent wedges (e.g. yellow/orange/red or cyan/blue) stay completely distinct and
 * NEVER merge into a flat sticker slab.
 */
export function extractSegmentedPartsFromCutoutRgba(
  rgba: Uint8ClampedArray,
  cutWidth: number,
  cutHeight: number,
  options?: ExtractSegmentedPartsOptions,
): Segmented3dExtractionResult {
  const empty: Segmented3dExtractionResult = {
    layers: [],
    isSegmentedIcon: false,
    strokeFraction: 0,
    regionCount: 0,
  };
  if (cutWidth < 12 || cutHeight < 12 || rgba.length < cutWidth * cutHeight * 4) {
    return empty;
  }

  const maxDim = options?.maxDim ?? 320;
  const maxParts = options?.maxParts ?? 18;
  const { w, h, rgba: small, fg, fgCount } = downsampleCutout(
    rgba,
    cutWidth,
    cutHeight,
    maxDim,
  );
  if (fgCount < 200) return empty;

  // 1. Identify crisp dark separator stroke pixels (keeps slate/gray bulbs intact!)
  const isStroke = new Uint8Array(w * h);
  let strokeCount = 0;
  for (let i = 0; i < w * h; i++) {
    if (!fg[i]) continue;
    const p = i * 4;
    const r = small[p];
    const g = small[p + 1];
    const b = small[p + 2];
    if (colorLuma(r, g, b) < 52 && colorChroma(r, g, b) < 40) {
      isStroke[i] = 1;
      strokeCount++;
    }
  }
  const strokeFraction = strokeCount / Math.max(1, fgCount);

  // If the image is a smooth continuous gradient without crisp flat color regions, bail out cleanly
  const rampRatio = measureInteriorGradientRatio(small, fg, isStroke, w, h);
  if (rampRatio >= 0.30 && strokeFraction < 0.08) {
    return {
      layers: [],
      isSegmentedIcon: false,
      strokeFraction,
      regionCount: 0,
    };
  }

  // 2. Compute proximity to exterior background for foreground/base heuristics
  const nearOuter = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      if (!fg[idx]) continue;
      let hit = false;
      for (let dy = -3; dy <= 3 && !hit; dy++) {
        const ny = y + dy;
        for (let dx = -3; dx <= 3; dx++) {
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

  const isBorderlessFlatIcon = strokeFraction < 0.055 && rampRatio < 0.22;
  const hasPaletteHints = Boolean(options?.paletteHints && options.paletteHints.length >= 2);
  const parsedPalette: [number, number, number][] = hasPaletteHints
    ? options!.paletteHints!
        .map((hex) => hex.trim().replace('#', ''))
        .filter((h) => /^[0-9a-fA-F]{6}$/.test(h))
        .map((h) => [
          parseInt(h.slice(0, 2), 16),
          parseInt(h.slice(2, 4), 16),
          parseInt(h.slice(4, 6), 16),
        ])
    : [];

  // 3. 4-connected color-coherent flood fill:
  //    - For outlined icons: strictly separated by dark strokes.
  //    - For borderless flat icons (e.g. an 8-wedge wheel with no black lines):
  //      skip anti-aliased edge pixels as seeds and use tight color-step thresholds
  //      so close neighboring hues (like hot pink vs rose, or sky vs blue) stay separate!
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const rawRegions: RawRegion[] = [];
  const minRegionArea = Math.max(
    12,
    Math.floor(fgCount * (isBorderlessFlatIcon ? 0.012 : 0.0028)),
  );
  const dirs = [-1, 1, -w, w];
  const stepLimit = isBorderlessFlatIcon ? 14 : 28;
  const meanLimit = isBorderlessFlatIcon ? 26 : 42;

  const isFlatSeed = (idx: number, x: number, y: number): boolean => {
    if (!isBorderlessFlatIcon) return true;
    const p = idx * 4;
    const cr = small[p];
    const cg = small[p + 1];
    const cb = small[p + 2];
    for (let d = 0; d < 4; d++) {
      if (d === 0 && x === 0) continue;
      if (d === 1 && x === w - 1) continue;
      if (d === 2 && y === 0) continue;
      if (d === 3 && y === h - 1) continue;
      const ni = idx + dirs[d];
      if (!fg[ni]) continue;
      const np = ni * 4;
      if (rgbDist(cr, cg, cb, small[np], small[np + 1], small[np + 2]) > 12) {
        return false;
      }
    }
    return true;
  };

  for (let start = 0; start < w * h; start++) {
    if (!fg[start] || (!isBorderlessFlatIcon && isStroke[start]) || visited[start]) continue;
    const sy0 = Math.floor(start / w);
    const sx0 = start - sy0 * w;
    if (!isFlatSeed(start, sx0, sy0)) continue;
    const sp = start * 4;
    // Skip isolated near-black AA specks inside stroke edges
    if (
      !isBorderlessFlatIcon &&
      colorLuma(small[sp], small[sp + 1], small[sp + 2]) < 56 &&
      colorChroma(small[sp], small[sp + 1], small[sp + 2]) < 36
    ) {
      continue;
    }

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    const pixels: number[] = [];
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    let touchesOuter = false;

    while (head < tail) {
      const cur = queue[head++];
      const cp = cur * 4;
      const cr = small[cp];
      const cg = small[cp + 1];
      const cb = small[cp + 2];
      pixels.push(cur);
      sr += cr;
      sg += cg;
      sb += cb;

      const cy = Math.floor(cur / w);
      const cx = cur - cy * w;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      if (nearOuter[cur]) touchesOuter = true;

      const meanR = sr / pixels.length;
      const meanG = sg / pixels.length;
      const meanB = sb / pixels.length;

      for (let d = 0; d < 4; d++) {
        const ni = cur + dirs[d];
        if (ni < 0 || ni >= w * h) continue;
        // Guard horizontal wrap-around
        if (d === 0 && cx === 0) continue;
        if (d === 1 && cx === w - 1) continue;
        if (!fg[ni] || (!isBorderlessFlatIcon && isStroke[ni]) || visited[ni]) continue;

        const np = ni * 4;
        const nr = small[np];
        const ng = small[np + 1];
        const nb = small[np + 2];

        const stepDist = rgbDist(cr, cg, cb, nr, ng, nb);
        const meanDist = rgbDist(meanR, meanG, meanB, nr, ng, nb);
        let allowed = stepDist <= stepLimit && meanDist <= meanLimit;
        if (allowed && parsedPalette.length >= 2) {
          // Enforce AI-provided palette boundaries: stop growing if neighbor matches a different swatch better
          let seedBest = 0;
          let seedBestD = Infinity;
          let nextBest = 0;
          let nextBestD = Infinity;
          for (let pi = 0; pi < parsedPalette.length; pi++) {
            const [pr, pg, pb] = parsedPalette[pi];
            const sd = rgbDist(meanR, meanG, meanB, pr, pg, pb);
            if (sd < seedBestD) {
              seedBestD = sd;
              seedBest = pi;
            }
            const nd = rgbDist(nr, ng, nb, pr, pg, pb);
            if (nd < nextBestD) {
              nextBestD = nd;
              nextBest = pi;
            }
          }
          if (seedBest !== nextBest && nextBestD + 6 < seedBestD) {
            allowed = false;
          }
        }
        if (allowed) {
          visited[ni] = 1;
          queue[tail++] = ni;
        }
      }
    }

    if (pixels.length < minRegionArea) continue;
    rawRegions.push({
      id: rawRegions.length,
      pixels,
      sr,
      sg,
      sb,
      area: pixels.length,
      minX,
      minY,
      maxX,
      maxY,
      touchesOuter,
    });
  }

  if (rawRegions.length < 2) {
    return {
      layers: [],
      isSegmentedIcon: false,
      strokeFraction,
      regionCount: rawRegions.length,
    };
  }

  // Sort biggest-first and keep top maxParts
  const kept = rawRegions
    .sort((a, b) => b.area - a.area)
    .slice(0, maxParts);

  // Measure median region area for smart foreground-object Z-lift detection
  const sortedAreas = kept.map((r) => r.area).sort((a, b) => a - b);
  const medianArea = sortedAreas[Math.floor(sortedAreas.length / 2)] || 1;

  // Store pure interior mean RGB before fringe/outline expansion so small parts
  // never get darkened by dividing sr/sg/sb over added black-outline pixels.
  const pureColors: [number, number, number][] = kept.map((r) => [
    r.sr / Math.max(1, r.area),
    r.sg / Math.max(1, r.area),
    r.sb / Math.max(1, r.area),
  ]);

  // Count unique distinct colors (tighter threshold in borderless mode so close pink/rose & sky/blue count separately).
  const uniqueColorThreshold = isBorderlessFlatIcon ? 26 : 46;
  const uniqueColorReps: [number, number, number][] = [];
  for (let i = 0; i < kept.length; i++) {
    const [ri, gi, bi] = pureColors[i];
    const alreadyExists = uniqueColorReps.some(
      ([er, eg, eb]) => rgbDist(ri, gi, bi, er, eg, eb) < uniqueColorThreshold,
    );
    if (!alreadyExists) {
      uniqueColorReps.push([ri, gi, bi]);
    }
  }
  const uniqueColorCount = uniqueColorReps.length;

  // Clean up subtle anti-aliased boundary pixels right next to each kept region
  const regionMap = new Int16Array(w * h).fill(-1);
  for (let i = 0; i < kept.length; i++) {
    const r = kept[i];
    for (let k = 0; k < r.pixels.length; k++) {
      regionMap[r.pixels[k]] = i;
    }
  }
  // Assign unassigned AA seam / edge pixels strictly to their nearest pure-color neighbor
  const fringePasses = isBorderlessFlatIcon ? 3 : 1;
  const maxFringeDist = isBorderlessFlatIcon ? 140 : 52;
  for (let pass = 0; pass < fringePasses; pass++) {
    const fringeAssignments: [number, number][] = [];
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        if (!fg[idx] || (!isBorderlessFlatIcon && isStroke[idx]) || regionMap[idx] >= 0) continue;
        const p = idx * 4;
        const cr = small[p];
        const cg = small[p + 1];
        const cb = small[p + 2];
        let bestReg = -1;
        let bestDist = maxFringeDist;
        for (let d = 0; d < 4; d++) {
          const regIdx = regionMap[idx + dirs[d]];
          if (regIdx < 0) continue;
          const [rr, rg, rb] = pureColors[regIdx];
          const dist = rgbDist(cr, cg, cb, rr, rg, rb);
          if (dist < bestDist) {
            bestDist = dist;
            bestReg = regIdx;
          }
        }
        if (bestReg >= 0) {
          fringeAssignments.push([idx, bestReg]);
        }
      }
    }
    if (fringeAssignments.length === 0) break;
    for (const [idx, regIdx] of fringeAssignments) {
      regionMap[idx] = regIdx;
      kept[regIdx].pixels.push(idx);
      kept[regIdx].area++;
    }
  }

  // Safely close wide black-outline ditches into tight, juicy 1-2px cushion seams
  // without ever letting two distinct segments touch or overlap (outlined icons only).
  if (!isBorderlessFlatIcon) {
    const dirs8 = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
    for (let pass = 0; pass < 2; pass++) {
      const expansions: [number, number][] = [];
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          if (!fg[idx] || regionMap[idx] >= 0) continue;
          // Require at least one 4-neighbor belonging to a region
          let candReg = -1;
          let conflict = false;
          for (let d = 0; d < 4; d++) {
            const nReg = regionMap[idx + dirs[d]];
            if (nReg < 0) continue;
            if (candReg < 0) {
              candReg = nReg;
            } else if (candReg !== nReg) {
              conflict = true;
              break;
            }
          }
          if (candReg < 0 || conflict) continue;
          // Check 8-neighborhood at radius 1 to preserve a crisp seam from every other region
          let nearOther = false;
          for (let d = 0; d < 8; d++) {
            const nReg = regionMap[idx + dirs8[d]];
            if (nReg >= 0 && nReg !== candReg) {
              nearOther = true;
              break;
            }
          }
          if (nearOther) continue;
          // On second pass, avoid bloating the outermost exterior outline too much
          if (pass === 1 && nearOuter[idx]) continue;
          expansions.push([idx, candReg]);
        }
      }
      if (expansions.length === 0) break;
      for (const [idx, regIdx] of expansions) {
        regionMap[idx] = regIdx;
        kept[regIdx].pixels.push(idx);
        kept[regIdx].area++;
      }
    }
  }

  // Build SVG path layers in exact placement coordinate space
  const offsetX = options?.placement?.offsetX ?? 0;
  const offsetY = options?.placement?.offsetY ?? 0;
  const targetW = options?.placement?.targetW ?? cutWidth;
  const targetH = options?.placement?.targetH ?? cutHeight;
  const sx = targetW / w;
  const sy = targetH / h;

  const partMask = new Uint8Array(w * h);
  const layers: Element3dLayerSpec[] = [];

  // Trace silky-smooth curved contours for every distinct segment (smoothPasses = 3)
  for (let i = 0; i < kept.length; i++) {
    const reg = kept[i];
    const [r, g, b] = pureColors[i];
    const luma = colorLuma(r, g, b);
    const chroma = colorChroma(r, g, b);

    partMask.fill(0);
    for (let k = 0; k < reg.pixels.length; k++) {
      partMask[reg.pixels[k]] = 1;
    }

    const rawLoops = traceMaskContoursMarchingSquares(
      partMask,
      w,
      h,
      14,
      0.42,
      3,
      1,
    );
    if (rawLoops.length === 0) continue;

    const scaledLoops = rawLoops.map((loop) =>
      loop.map((pt) => ({ x: offsetX + pt.x * sx, y: offsetY + pt.y * sy })),
    );
    const { d } = loopsToCompoundPathD(scaledLoops);
    if (!d) continue;

    // Compute true oriented aspect ratio via 2D covariance so diagonal tools
    // (like an angled eyedropper barrel, pencil, or arrow) are detected accurately.
    let mx = 0;
    let my = 0;
    for (let k = 0; k < reg.pixels.length; k++) {
      const idx = reg.pixels[k];
      const py = Math.floor(idx / w);
      mx += idx - py * w;
      my += py;
    }
    mx /= reg.pixels.length || 1;
    my /= reg.pixels.length || 1;
    let cxx = 0;
    let cyy = 0;
    let cxy = 0;
    for (let k = 0; k < reg.pixels.length; k++) {
      const idx = reg.pixels[k];
      const py = Math.floor(idx / w);
      const dx = idx - py * w - mx;
      const dy = py - my;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
    const trace = cxx + cyy;
    const disc = Math.sqrt(Math.max(0, (cxx - cyy) * (cxx - cyy) + 4 * cxy * cxy));
    const eig1 = Math.max(0.01, (trace + disc) * 0.5);
    const eig2 = Math.max(0.01, (trace - disc) * 0.5);
    const orientedAspect = Math.sqrt(eig1 / eig2);

    const boxW = Math.max(1, reg.maxX - reg.minX);
    const boxH = Math.max(1, reg.maxY - reg.minY);
    const aspect = Math.max(boxW / boxH, boxH / boxW, orientedAspect);
    const areaRatio = reg.area / fgCount;
    const mat = buildPartMaterial(r, g, b);

    // Smart Z-lift: only for outlined multi-color layered icons (>= 4 unique colors, e.g. an
    // eyedropper resting across a rainbow wheel). For borderless flat wheels or 2-3 color tools,
    // keep every segment flush on one aligned plane so parts never step apart like stairs.
    const allowForegroundLift = !isBorderlessFlatIcon && uniqueColorCount >= 4;
    const isRubberOrGlass =
      (luma < 115 && chroma < 40) || (luma > 172 && b >= r - 5 && chroma < 110);
    const isForegroundOverlay =
      allowForegroundLift &&
      (isRubberOrGlass ||
        (aspect >= 2.05 && reg.area < medianArea * 1.45) ||
        reg.area < medianArea * 0.52);

    const zOffset = isForegroundOverlay ? 1.85 : 0;
    const depth = isForegroundOverlay ? 1.18 : 1.0; // relative multiplier applied in Segmented 3D mode

    layers.push({
      id: `seg_${i}_${toHex(r, g, b).slice(1)}`,
      name: describePartName(r, g, b, i),
      role: isForegroundOverlay ? 'outer-part' : 'outer-rim',
      svgPathD: d,
      color: toHex(r, g, b),
      originalColor: toHex(r, g, b),
      zOffset,
      depth,
      bevelSize: isForegroundOverlay ? 1.35 : 1.55,
      bevelThickness: isForegroundOverlay ? 2.15 : 2.35,
      metalness: mat.metalness,
      roughness: mat.roughness,
      clearcoat: mat.clearcoat,
      areaRatio: Number(areaRatio.toFixed(4)),
    });
  }

  // Auto-detect:
  // 1) Bold-outlined multi-color flat icons (color wheel + dropper, badges, charts)
  // 2) Crisp borderless multi-color flat icons (8-wedge rainbow wheel without black lines)
  const maxAllowedRamp = strokeFraction >= 0.11 ? 0.55 : 0.28;
  const avgAreaRatio =
    layers.length > 0
      ? layers.reduce((acc, l) => acc + l.areaRatio, 0) / layers.length
      : 0;
  const isOutlinedSegmented =
    layers.length >= 4 &&
    uniqueColorCount >= 4 &&
    strokeFraction >= 0.055 &&
    strokeFraction <= 0.58 &&
    rampRatio < maxAllowedRamp;
  const isBorderlessSegmented =
    isBorderlessFlatIcon &&
    layers.length >= 4 &&
    uniqueColorCount >= 4 &&
    rampRatio < 0.16 &&
    avgAreaRatio >= 0.03;

  return {
    layers,
    isSegmentedIcon: isOutlinedSegmented || isBorderlessSegmented,
    strokeFraction,
    regionCount: layers.length,
  };
}
