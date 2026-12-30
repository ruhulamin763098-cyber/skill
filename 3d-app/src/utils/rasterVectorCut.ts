export interface Point2D {
  x: number;
  y: number;
}

export interface RasterCutOptions {
  /** Color distance tolerance (0..120) for cutting backdrop/white background */
  bgTolerance?: number;
  /** Also cut enclosed interior white/backdrop cavities (e.g. gear ring & wrench holes) */
  cutInteriorHoles?: boolean;
  /** 'silhouette' = unified 1-layer foreground; 'color-layers' = dark frame + merged dominant color layers */
  layerMode?: 'silhouette' | 'color-layers';
  /** Number of foreground color clusters (2..6) when layerMode === 'color-layers' */
  maxColors?: number;
  /** Smoothness factor (0..100) applied to traced vector contours */
  contourSmoothness?: number;
}

export interface RasterCutStats {
  width: number;
  height: number;
  layersCount: number;
  outerContours: number;
  holesCut: number;
  foregroundPercent: number;
}

export interface RasterCutResult {
  svg: string;
  stats: RasterCutStats;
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
  return dr * dr + dg * dg + db * db;
}

function isNearWhiteBackdrop(r: number, g: number, b: number, tol: number): boolean {
  const minC = Math.min(r, g, b);
  const maxC = Math.max(r, g, b);
  const chroma = maxC - minC;
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  const lumaFloor = Math.max(185, 248 - tol * 0.9);
  const maxChroma = Math.min(48, 16 + tol * 0.45);
  return luma >= lumaFloor && chroma <= maxChroma;
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Estimates dominant perimeter backdrop color using quantized RGB histogram voting
 * so a single contrasting header/footer bar (e.g. screenshot chrome or watermark banner)
 * cannot poison backdrop detection.
 */
function detectBorderBackdropColor(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { r: number; g: number; b: number; hasSolidBorder: boolean; isModalBackdrop: boolean } {
  const buckets = new Map<
    number,
    { sumR: number; sumG: number; sumB: number; count: number }
  >();
  let opaqueCount = 0;

  const sample = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    if (rgba[idx + 3] < 128) return;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = buckets.get(key);
    if (entry) {
      entry.sumR += r;
      entry.sumG += g;
      entry.sumB += b;
      entry.count++;
    } else {
      buckets.set(key, { sumR: r, sumG: g, sumB: b, count: 1 });
    }
    opaqueCount++;
  };

  for (let x = 0; x < w; x++) {
    sample(x, 0);
    if (h > 1) sample(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    sample(0, y);
    if (w > 1) sample(w - 1, y);
  }

  const totalPerimeter = Math.max(1, 2 * w + 2 * Math.max(0, h - 2));
  if (opaqueCount < totalPerimeter * 0.2 || buckets.size === 0) {
    // Mostly transparent border already
    return { r: 255, g: 255, b: 255, hasSolidBorder: false, isModalBackdrop: false };
  }

  // Pick winning modal color bucket, then average nearby pixels within distance 28 for precision
  let best: { sumR: number; sumG: number; sumB: number; count: number } | null = null;
  buckets.forEach((b) => {
    if (!best || b.count > best.count) best = b;
  });
  const modeR = best!.sumR / best!.count;
  const modeG = best!.sumG / best!.count;
  const modeB = best!.sumB / best!.count;

  // If the winning mode covers < 52% of the perimeter (e.g. smooth multi-color sky gradient),
  // fall back to full perimeter average so gradient predictors behave identically.
  if (best!.count < opaqueCount * 0.52) {
    let sumR = 0, sumG = 0, sumB = 0;
    buckets.forEach((b) => {
      sumR += b.sumR;
      sumG += b.sumG;
      sumB += b.sumB;
    });
    return {
      r: Math.round(sumR / opaqueCount),
      g: Math.round(sumG / opaqueCount),
      b: Math.round(sumB / opaqueCount),
      hasSolidBorder: true,
      isModalBackdrop: false,
    };
  }

  let accR = 0, accG = 0, accB = 0, accCnt = 0;
  const mergeSample = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    if (rgba[idx + 3] < 128) return;
    if (rgbDistSq(rgba[idx], rgba[idx + 1], rgba[idx + 2], modeR, modeG, modeB) <= 28 * 28) {
      accR += rgba[idx];
      accG += rgba[idx + 1];
      accB += rgba[idx + 2];
      accCnt++;
    }
  };
  for (let x = 0; x < w; x++) {
    mergeSample(x, 0);
    if (h > 1) mergeSample(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    mergeSample(0, y);
    if (w > 1) mergeSample(w - 1, y);
  }

  return {
    r: Math.round(accCnt > 0 ? accR / accCnt : modeR),
    g: Math.round(accCnt > 0 ? accG / accCnt : modeG),
    b: Math.round(accCnt > 0 ? accB / accCnt : modeB),
    hasSolidBorder: true,
    isModalBackdrop: true,
  };
}

/**
 * Detects full-width/full-height contrasting solid header/footer/side bars
 * (such as screenshot window chrome or stock watermark footer banners) so they
 * are trimmed cleanly before corner backdrop estimation and flood filling.
 */
function detectContrastingEdgeStrips(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  backdrop: { r: number; g: number; b: number; hasSolidBorder: boolean; isModalBackdrop: boolean },
): { top: number; bottom: number; left: number; right: number } {
  const result = { top: 0, bottom: 0, left: 0, right: 0 };
  if (!backdrop.hasSolidBorder || !backdrop.isModalBackdrop || w < 24 || h < 24) return result;

  const isCloseToBackdrop = (x: number, y: number): boolean => {
    const idx = (y * w + x) * 4;
    if (rgba[idx + 3] < 110) return true;
    return rgbDistSq(rgba[idx], rgba[idx + 1], rgba[idx + 2], backdrop.r, backdrop.g, backdrop.b) <= 32 * 32;
  };

  const rowBackdropFraction = (y: number): number => {
    let match = 0;
    const step = Math.max(1, Math.floor(w / 96));
    let total = 0;
    for (let x = 0; x < w; x += step) {
      total++;
      if (isCloseToBackdrop(x, y)) match++;
    }
    return total > 0 ? match / total : 1;
  };

  const colBackdropFraction = (x: number): number => {
    let match = 0;
    const step = Math.max(1, Math.floor(h / 96));
    let total = 0;
    for (let y = 0; y < h; y += step) {
      total++;
      if (isCloseToBackdrop(x, y)) match++;
    }
    return total > 0 ? match / total : 1;
  };

  const maxRowStrip = Math.max(2, Math.floor(h * 0.16));
  const maxColStrip = Math.max(2, Math.floor(w * 0.16));

  // Detect solid contrasting banner row/col (e.g. Dreamstime blue footer or OS screenshot title bar)
  const checkHorizontalEdge = (fromTop: boolean): number => {
    const outerY = fromTop ? 0 : h - 1;
    if (rowBackdropFraction(outerY) > 0.25) return 0;
    // Also verify the strip isn't a real smooth vertical gradient by checking where backdrop resumes
    let depth = 0;
    while (depth < maxRowStrip) {
      const y = fromTop ? depth : h - 1 - depth;
      if (rowBackdropFraction(y) >= 0.8) {
        return depth;
      }
      depth++;
    }
    return 0;
  };

  const checkVerticalEdge = (fromLeft: boolean): number => {
    const outerX = fromLeft ? 0 : w - 1;
    if (colBackdropFraction(outerX) > 0.25) return 0;
    let depth = 0;
    while (depth < maxColStrip) {
      const x = fromLeft ? depth : w - 1 - depth;
      if (colBackdropFraction(x) >= 0.8) {
        return depth;
      }
      depth++;
    }
    return 0;
  };

  result.top = checkHorizontalEdge(true);
  result.bottom = checkHorizontalEdge(false);
  result.left = checkVerticalEdge(true);
  result.right = checkVerticalEdge(false);
  return result;
}

/**
 * Samples 4 corner patches (inside optional trimmed box) to build a smooth bilinear
 * backdrop color predictor so gradient sky/studio backgrounds and interior gaps cut cleanly.
 */
function buildBilinearBackdropPredictor(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  fallback: { r: number; g: number; b: number },
  box: { minX: number; minY: number; maxX: number; maxY: number } = {
    minX: 0,
    minY: 0,
    maxX: w - 1,
    maxY: h - 1,
  },
): (x: number, y: number) => [number, number, number] {
  const samplePatch = (x0: number, y0: number, x1: number, y1: number): [number, number, number] => {
    let sr = 0, sg = 0, sb = 0, cnt = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i4 = (y * w + x) * 4;
        if (rgba[i4 + 3] >= 128) {
          sr += rgba[i4];
          sg += rgba[i4 + 1];
          sb += rgba[i4 + 2];
          cnt++;
        }
      }
    }
    return cnt > 0 ? [sr / cnt, sg / cnt, sb / cnt] : [fallback.r, fallback.g, fallback.b];
  };

  const bw = Math.max(1, box.maxX - box.minX + 1);
  const bh = Math.max(1, box.maxY - box.minY + 1);
  const pw = Math.max(1, Math.min(8, Math.floor(bw * 0.04)));
  const ph = Math.max(1, Math.min(8, Math.floor(bh * 0.04)));
  const tl = samplePatch(box.minX, box.minY, Math.min(box.maxX, box.minX + pw), Math.min(box.maxY, box.minY + ph));
  const tr = samplePatch(Math.max(box.minX, box.maxX - pw), box.minY, box.maxX, Math.min(box.maxY, box.minY + ph));
  const bl = samplePatch(box.minX, Math.max(box.minY, box.maxY - ph), Math.min(box.maxX, box.minX + pw), box.maxY);
  const br = samplePatch(Math.max(box.minX, box.maxX - pw), Math.max(box.minY, box.maxY - ph), box.maxX, box.maxY);
  const denomW = Math.max(1, box.maxX - box.minX);
  const denomH = Math.max(1, box.maxY - box.minY);

  return (x: number, y: number) => {
    const u = Math.max(0, Math.min(1, (x - box.minX) / denomW));
    const v = Math.max(0, Math.min(1, (y - box.minY) / denomH));
    const topR = tl[0] + (tr[0] - tl[0]) * u;
    const topG = tl[1] + (tr[1] - tl[1]) * u;
    const topB = tl[2] + (tr[2] - tl[2]) * u;
    const botR = bl[0] + (br[0] - bl[0]) * u;
    const botG = bl[1] + (br[1] - bl[1]) * u;
    const botB = bl[2] + (br[2] - bl[2]) * u;
    return [
      topR + (botR - topR) * v,
      topG + (botG - topG) * v,
      topB + (botB - topB) * v,
    ];
  };
}

/**
 * Flood-fills exterior background starting from image edges (supporting gradient backdrops
 * and automatically trimming contrasting solid UI headers/footers/banners),
 * and optionally cuts enclosed interior backdrop cavities ("gap gorto").
 */
function buildForegroundMask(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  bgTolerance: number,
  cutInteriorHoles: boolean,
  upscaleFactor = 1,
): Uint8Array {
  const n = w * h;
  const isBg = new Uint8Array(n);
  const backdrop = detectBorderBackdropColor(rgba, w, h);
  const strips = detectContrastingEdgeStrips(rgba, w, h, backdrop);
  const innerBox = {
    minX: strips.left,
    minY: strips.top,
    maxX: Math.max(strips.left, w - 1 - strips.right),
    maxY: Math.max(strips.top, h - 1 - strips.bottom),
  };

  // Mark any detected contrasting UI header/footer/side strips directly as exterior background
  for (let y = 0; y < h; y++) {
    const inHorizStrip = y < strips.top || y > h - 1 - strips.bottom;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      if (inHorizStrip || x < strips.left || x > w - 1 - strips.right) {
        isBg[rowOff + x] = 1;
      }
    }
  }

  const predictBg = buildBilinearBackdropPredictor(rgba, w, h, backdrop, innerBox);

  // Measure actual backdrop deviation from the bilinear predictor along the trimmed perimeter
  const borderErrs: number[] = [];
  if (backdrop.hasSolidBorder) {
    const pushErr = (x: number, y: number) => {
      const i4 = (y * w + x) * 4;
      if (rgba[i4 + 3] < 128) return;
      const [pr, pg, pb] = predictBg(x, y);
      borderErrs.push(Math.sqrt(rgbDistSq(rgba[i4], rgba[i4 + 1], rgba[i4 + 2], pr, pg, pb)));
    };
    const bw = Math.max(1, innerBox.maxX - innerBox.minX + 1);
    const bh = Math.max(1, innerBox.maxY - innerBox.minY + 1);
    const stepX = Math.max(1, Math.floor(bw / 48));
    const stepY = Math.max(1, Math.floor(bh / 48));
    for (let x = innerBox.minX; x <= innerBox.maxX; x += stepX) {
      pushErr(x, innerBox.minY);
      if (innerBox.maxY > innerBox.minY) pushErr(x, innerBox.maxY);
    }
    for (let y = innerBox.minY + 1; y < innerBox.maxY; y += stepY) {
      pushErr(innerBox.minX, y);
      if (innerBox.maxX > innerBox.minX) pushErr(innerBox.maxX, y);
    }
    borderErrs.sort((a, b) => a - b);
  }
  const p80BorderErr =
    borderErrs.length > 0 ? borderErrs[Math.floor(borderErrs.length * 0.8)] : 8;
  const isSmoothGradient = p80BorderErr <= 18;

  // Tightly calibrated perceptual distance threshold around predictBg(x, y):
  // tracks shaded/gradient sky & studio backdrops while protecting bright rim highlights & white dials
  const fitBase = Math.max(11.5, Math.min(24, p80BorderErr * 1.25 + 5.5));
  const sliderDelta =
    bgTolerance <= 46
      ? (bgTolerance - 46) * 0.3
      : (bgTolerance - 46) * 0.65;
  const effectiveTol = Math.max(
    8,
    Math.min(Math.max(14, bgTolerance * 1.05), fitBase + sliderDelta),
  );
  const tolSq = effectiveTol * effectiveTol;
  const globalTolSq = isSmoothGradient ? Math.min(tolSq, 10 * 10) : tolSq;
  const envTolSq = (effectiveTol * 1.28) ** 2;
  const localStepTol = Math.min(9, Math.max(4, bgTolerance * 0.14));
  const localStepSq = localStepTol * localStepTol;

  const perceptualDistSq = (
    r: number,
    g: number,
    b: number,
    pr: number,
    pg: number,
    pb: number,
  ): number => {
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const pxChroma = Math.max(r, g, b) - Math.min(r, g, b);
    const bgChroma = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
    const dChroma = pxChroma - bgChroma;
    return dr * dr + dg * dg + db * db + 1.5 * dChroma * dChroma;
  };

  const matchesExteriorBg = (
    idx4: number,
    x: number,
    y: number,
    prevR?: number,
    prevG?: number,
    prevB?: number,
  ): boolean => {
    const a = rgba[idx4 + 3];
    if (a < 110) return true;
    if (!backdrop.hasSolidBorder) return false;
    const r = rgba[idx4];
    const g = rgba[idx4 + 1];
    const b = rgba[idx4 + 2];
    const [pr, pg, pb] = predictBg(x, y);
    const dPredSq = perceptualDistSq(r, g, b, pr, pg, pb);
    if (
      dPredSq <= tolSq ||
      perceptualDistSq(r, g, b, backdrop.r, backdrop.g, backdrop.b) <= globalTolSq
    ) {
      return true;
    }
    if (
      prevR !== undefined &&
      prevG !== undefined &&
      prevB !== undefined &&
      dPredSq <= envTolSq &&
      rgbDistSq(r, g, b, prevR, prevG, prevB) <= localStepSq
    ) {
      return true;
    }
    // Also catch subtle JPEG/anti-aliased white halos when border is bright,
    // without eating shaded white/light-gray 3D bodies on clean pure-white backdrops.
    if (backdrop.r >= 225 && backdrop.g >= 225 && backdrop.b >= 225) {
      if (isSmoothGradient && p80BorderErr <= 5) {
        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        const chroma = maxC - minC;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const sliderExtra = Math.max(0, bgTolerance - 46);
        const cleanWhiteFloor = Math.max(232, 244 - p80BorderErr * 1.4 - sliderExtra * 0.7);
        const cleanMaxChroma = Math.min(24, 13 + p80BorderErr + sliderExtra * 0.3);
        if (luma >= cleanWhiteFloor && chroma <= cleanMaxChroma) {
          return true;
        }
      } else if (isNearWhiteBackdrop(r, g, b, bgTolerance)) {
        return true;
      }
    }
    return false;
  };

  // BFS queue seeded from all 4 edges of the trimmed innerBox (immediately past any stripped banner bars)
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  const trySeed = (x: number, y: number) => {
    const p = y * w + x;
    if (isBg[p]) return;
    if (matchesExteriorBg(p * 4, x, y)) {
      isBg[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = innerBox.minX; x <= innerBox.maxX; x++) {
    trySeed(x, innerBox.minY);
    trySeed(x, innerBox.maxY);
  }
  for (let y = innerBox.minY + 1; y < innerBox.maxY; y++) {
    trySeed(innerBox.minX, y);
    trySeed(innerBox.maxX, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p / w) | 0;
    const pi4 = p * 4;
    const pr = rgba[pi4];
    const pg = rgba[pi4 + 1];
    const pb = rgba[pi4 + 2];

    if (x > 0) {
      const np = p - 1;
      if (!isBg[np] && matchesExteriorBg(np * 4, x - 1, y, pr, pg, pb)) {
        isBg[np] = 1;
        queue[tail++] = np;
      }
    }
    if (x + 1 < w) {
      const np = p + 1;
      if (!isBg[np] && matchesExteriorBg(np * 4, x + 1, y, pr, pg, pb)) {
        isBg[np] = 1;
        queue[tail++] = np;
      }
    }
    if (y > 0) {
      const np = p - w;
      if (!isBg[np] && matchesExteriorBg(np * 4, x, y - 1, pr, pg, pb)) {
        isBg[np] = 1;
        queue[tail++] = np;
      }
    }
    if (y + 1 < h) {
      const np = p + w;
      if (!isBg[np] && matchesExteriorBg(np * 4, x, y + 1, pr, pg, pb)) {
        isBg[np] = 1;
        queue[tail++] = np;
      }
    }
  }

  // Optionally cut enclosed interior transparent or true backdrop-matching cavities
  // while protecting bright glossy highlights / pastel shines inside artwork.
  if (cutInteriorHoles) {
    const candHole = new Uint8Array(n);
    const borderIsWhite =
      !backdrop.hasSolidBorder ||
      isNearWhiteBackdrop(backdrop.r, backdrop.g, backdrop.b, bgTolerance);
    const strictTol = Math.min(26, Math.max(14, effectiveTol * 1.32));
    const strictTolSq = strictTol * strictTol;

    for (let p = 0; p < n; p++) {
      if (isBg[p]) continue;
      const i4 = p * 4;
      if (rgba[i4 + 3] < 110) {
        isBg[p] = 1;
        continue;
      }
      if (!backdrop.hasSolidBorder) continue;

      const x = p % w;
      const y = (p / w) | 0;
      const [bgR, bgG, bgB] = predictBg(x, y);
      const r = rgba[i4];
      const g = rgba[i4 + 1];
      const b = rgba[i4 + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const dLocalSq = perceptualDistSq(r, g, b, bgR, bgG, bgB);
      const dGlobalSq = perceptualDistSq(r, g, b, backdrop.r, backdrop.g, backdrop.b);
      if (
        (dLocalSq <= strictTolSq || (!isSmoothGradient && dGlobalSq <= strictTolSq)) &&
        (!borderIsWhite || chroma <= 12)
      ) {
        candHole[p] = 1;
      }
    }

    if (backdrop.hasSolidBorder) {
      const backdropLuma =
        0.299 * backdrop.r + 0.587 * backdrop.g + 0.114 * backdrop.b;
      const minHolePx = Math.max(24, Math.round(n * 0.00012));
      const cVisited = new Uint8Array(n);
      const cQueue = new Int32Array(n);
      const compMark = new Int32Array(n);
      const islandVisit = new Int32Array(n);
      const iQueue = new Int32Array(n);
      let compStamp = 0;
      let islandStamp = 0;
      const comp: number[] = [];
      const ringSet = new Set<number>();

      for (let start = 0; start < n; start++) {
        if (!candHole[start] || cVisited[start]) continue;
        compStamp++;
        let head = 0;
        let tail = 0;
        comp.length = 0;
        ringSet.clear();
        let cMinX = w, cMaxX = 0, cMinY = h, cMaxY = 0;
        cVisited[start] = 1;
        compMark[start] = compStamp;
        cQueue[tail++] = start;

        let corePureCount = 0;
        while (head < tail) {
          const p = cQueue[head++];
          comp.push(p);
          const i4 = p * 4;
          const r = rgba[i4];
          const g = rgba[i4 + 1];
          const b = rgba[i4 + 2];
          const x = p % w;
          const y = (p / w) | 0;
          if (x < cMinX) cMinX = x;
          if (x > cMaxX) cMaxX = x;
          if (y < cMinY) cMinY = y;
          if (y > cMaxY) cMaxY = y;
          const [bgR, bgG, bgB] = predictBg(x, y);
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (
            rgbDistSq(r, g, b, bgR, bgG, bgB) <= 16 * 16 * 3 &&
            (!borderIsWhite || chroma <= 10)
          ) {
            corePureCount++;
          }
          const nbrs = [
            x > 0 ? p - 1 : -1,
            x + 1 < w ? p + 1 : -1,
            y > 0 ? p - w : -1,
            y + 1 < h ? p + w : -1,
          ];
          for (const np of nbrs) {
            if (np < 0) continue;
            if (candHole[np]) {
              if (!cVisited[np]) {
                cVisited[np] = 1;
                compMark[np] = compStamp;
                cQueue[tail++] = np;
              }
            } else if (!isBg[np]) {
              ringSet.add(np);
            }
          }
        }

        if (comp.length < minHolePx) continue;
        if (corePureCount < comp.length * 0.4) continue;

        // Measure outer wall luma 2-4px beyond the AA fringe so pale anti-aliased hole edges
        // never masquerade as bright pastel artwork (which caused @ and clock handle gaps to stay filled).
        let ringLumaSum = 0;
        let ringCount = 0;
        let minWallLuma = 255;
        const sampleWall = (rp: number) => {
          const ri4 = rp * 4;
          const rr = rgba[ri4];
          const rg = rgba[ri4 + 1];
          const rb = rgba[ri4 + 2];
          const luma = 0.299 * rr + 0.587 * rg + 0.114 * rb;
          const chroma = Math.max(rr, rg, rb) - Math.min(rr, rg, rb);
          // Skip near-white AA transition pixels that are merely blending into the hole itself
          if (borderIsWhite && luma >= 238 && chroma <= 14) return;
          ringLumaSum += luma;
          if (luma < minWallLuma) minWallLuma = luma;
          ringCount++;
        };
        const wallRad = Math.min(28, Math.max(3, Math.round(upscaleFactor * 2.8)));
        const wallStep = Math.max(1, Math.floor(wallRad / 4));
        const wallSeen = new Set<number>();
        ringSet.forEach((rp) => {
          const rx = rp % w;
          const ry = (rp / w) | 0;
          for (let dy = -wallRad; dy <= wallRad; dy += wallStep) {
            const ny = ry + dy;
            if (ny < 0 || ny >= h) continue;
            for (let dx = -wallRad; dx <= wallRad; dx += wallStep) {
              const nx = rx + dx;
              if (nx < 0 || nx >= w) continue;
              const np = ny * w + nx;
              if (isBg[np] || compMark[np] === compStamp || wallSeen.has(np)) continue;
              wallSeen.add(np);
              sampleWall(np);
            }
          }
        });

        const avgRingLuma =
          ringCount > 0 ? ringLumaSum / ringCount : backdropLuma;
        const corePurity = corePureCount / comp.length;
        // Reject glossy specular highlights sitting inside bright pastel areas (>205 luma),
        // while still cutting pure-white backdrop gaps framed by solid silver/gray artwork
        // (e.g. hollow arch under a light gray/silver clock handle).
        const isCrispFramedWhiteGap =
          corePurity >= 0.68 && avgRingLuma <= 224 && minWallLuma <= 192;
        if (
          borderIsWhite &&
          ringCount > 0 &&
          avgRingLuma > 205 &&
          !isCrispFramedWhiteGap
        ) {
          continue;
        }
        if (!borderIsWhite && backdropLuma < 80 && avgRingLuma < 50) continue;

        // Protect painted white/backdrop panels that contain floating interior artwork islands
        // (e.g. a white clock dial containing clock hands, pin, or numerals 12/3/6/9).
        const minIslandPx = Math.max(12, Math.round(comp.length * 0.002));
        let hasEnclosedIsland = false;
        if (cMaxX - cMinX >= 6 && cMaxY - cMinY >= 6) {
          for (let y = cMinY + 1; y < cMaxY && !hasEnclosedIsland; y++) {
            let sawCompLeft = false;
            const rowOff = y * w;
            for (let x = cMinX; x <= cMaxX; x++) {
              const p = rowOff + x;
              if (compMark[p] === compStamp) {
                sawCompLeft = true;
                continue;
              }
              if (!sawCompLeft || isBg[p] || islandVisit[p] === compStamp) continue;
              // Flood-fill this foreground region; if it never touches comp's bbox edge, it's enclosed!
              islandStamp++;
              let iHead = 0;
              let iTail = 0;
              let escapes = false;
              islandVisit[p] = compStamp;
              iQueue[iTail++] = p;
              while (iHead < iTail) {
                const ip = iQueue[iHead++];
                const ix = ip % w;
                const iy = (ip / w) | 0;
                if (ix <= cMinX || ix >= cMaxX || iy <= cMinY || iy >= cMaxY) {
                  escapes = true;
                }
                const inbrs = [
                  ix > 0 ? ip - 1 : -1,
                  ix + 1 < w ? ip + 1 : -1,
                  iy > 0 ? ip - w : -1,
                  iy + 1 < h ? ip + w : -1,
                ];
                for (const inp of inbrs) {
                  if (inp < 0 || compMark[inp] === compStamp || isBg[inp]) continue;
                  if (islandVisit[inp] === compStamp) continue;
                  const iix = inp % w;
                  const iiy = (inp / w) | 0;
                  if (iix < cMinX || iix > cMaxX || iiy < cMinY || iiy > cMaxY) {
                    escapes = true;
                    continue;
                  }
                  islandVisit[inp] = compStamp;
                  iQueue[iTail++] = inp;
                }
              }
              if (!escapes && iTail >= minIslandPx && islandStamp > 0) {
                hasEnclosedIsland = true;
                break;
              }
            }
          }
        }
        if (hasEnclosedIsland) continue;

        for (let k = 0; k < comp.length; k++) {
          isBg[comp[k]] = 1;
        }
      }
    }
  }

  // Peel 1-pixel anti-aliased boundary halo (<50% foreground coverage between backdrop & interior)
  // so crisp contours hug the real artwork edge without exterior grey/white fringe.
  const peeledBg = new Uint8Array(isBg);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (isBg[p]) continue;
      const touchesBg =
        (x > 0 && isBg[p - 1]) ||
        (x + 1 < w && isBg[p + 1]) ||
        (y > 0 && isBg[p - w]) ||
        (y + 1 < h && isBg[p + w]);
      if (!touchesBg) continue;

      const i4 = p * 4;
      if (rgba[i4 + 3] < 150) {
        peeledBg[p] = 1;
        continue;
      }
      if (!backdrop.hasSolidBorder) continue;

      const [bgR, bgG, bgB] = predictBg(x, y);
      const dPx = rgba[i4] - bgR;
      const dPy = rgba[i4 + 1] - bgG;
      const dPz = rgba[i4 + 2] - bgB;

      // Find strongest interior foreground neighbor (preferring non-boundary pixels)
      let bestDistSq = 0;
      let qx = 0;
      let qy = 0;
      let qz = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= w) continue;
          const np = ny * w + nx;
          if (isBg[np]) continue;
          const ni4 = np * 4;
          const vx = rgba[ni4] - bgR;
          const vy = rgba[ni4 + 1] - bgG;
          const vz = rgba[ni4 + 2] - bgB;
          const dSq = vx * vx + vy * vy + vz * vz;
          if (dSq > bestDistSq) {
            bestDistSq = dSq;
            qx = vx;
            qy = vy;
            qz = vz;
          }
        }
      }

      if (bestDistSq >= 45 * 45 * 3) {
        const t = (dPx * qx + dPy * qy + dPz * qz) / bestDistSq;
        if (t < 0.5) {
          const rx = dPx - t * qx;
          const ry = dPy - t * qy;
          const rz = dPz - t * qz;
          const perpSq = rx * rx + ry * ry + rz * rz;
          if (perpSq <= 34 * 34 * 3) {
            peeledBg[p] = 1;
          }
        }
      }
    }
  }

  // Targeted second pass strictly for tight 2px V-crevice AA bridges (>58% backdrop color)
  if (backdrop.hasSolidBorder) {
    const peeled2 = new Uint8Array(peeledBg);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (peeledBg[p]) continue;
        const touchesPeeled =
          (x > 0 && peeledBg[p - 1]) ||
          (x + 1 < w && peeledBg[p + 1]) ||
          (y > 0 && peeledBg[p - w]) ||
          (y + 1 < h && peeledBg[p + w]);
        if (!touchesPeeled) continue;

        const i4 = p * 4;
        if (rgba[i4 + 3] < 150) {
          peeled2[p] = 1;
          continue;
        }
        const [bgR, bgG, bgB] = predictBg(x, y);
        const dPx = rgba[i4] - bgR;
        const dPy = rgba[i4 + 1] - bgG;
        const dPz = rgba[i4 + 2] - bgB;

        let bestDistSq = 0;
        let qx = 0;
        let qy = 0;
        let qz = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if ((dx === 0 && dy === 0) || nx < 0 || nx >= w) continue;
            const np = ny * w + nx;
            if (peeledBg[np]) continue;
            const ni4 = np * 4;
            const vx = rgba[ni4] - bgR;
            const vy = rgba[ni4 + 1] - bgG;
            const vz = rgba[ni4 + 2] - bgB;
            const dSq = vx * vx + vy * vy + vz * vz;
            if (dSq > bestDistSq) {
              bestDistSq = dSq;
              qx = vx;
              qy = vy;
              qz = vz;
            }
          }
        }

        if (bestDistSq >= 55 * 55 * 3) {
          const t = (dPx * qx + dPy * qy + dPz * qz) / bestDistSq;
          if (t < 0.42) {
            const rx = dPx - t * qx;
            const ry = dPy - t * qy;
            const rz = dPz - t * qz;
            if (rx * rx + ry * ry + rz * rz <= 28 * 28 * 3) {
              peeled2[p] = 1;
            }
          }
        }
      }
    }
    peeledBg.set(peeled2);
  }

  // Convert to foreground mask and strip tiny isolated foreground dust (< 12 px)
  const fg = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    fg[p] = peeledBg[p] ? 0 : 1;
  }

  removeTinyMaskComponents(fg, w, h, 1, Math.max(12, Math.round(n * 0.0004)));

  // Strip detached faint floor shadows / halo islands whose average color stays close to predictBg
  if (backdrop.hasSolidBorder) {
    const maxShadowComp = Math.max(40, Math.round(n * 0.0022));
    const maxShadowAvgDist = Math.max(28, effectiveTol * 2.1);
    const sVisited = new Uint8Array(n);
    const sQueue = new Int32Array(n);
    const sComp: number[] = [];
    for (let start = 0; start < n; start++) {
      if (sVisited[start] || !fg[start]) continue;
      let head = 0;
      let tail = 0;
      sComp.length = 0;
      sVisited[start] = 1;
      sQueue[tail++] = start;
      let sumDist = 0;
      while (head < tail) {
        const p = sQueue[head++];
        sComp.push(p);
        const x = p % w;
        const y = (p / w) | 0;
        const i4 = p * 4;
        const [bgR, bgG, bgB] = predictBg(x, y);
        sumDist += Math.sqrt(
          rgbDistSq(rgba[i4], rgba[i4 + 1], rgba[i4 + 2], bgR, bgG, bgB),
        );
        if (x > 0 && !sVisited[p - 1] && fg[p - 1]) {
          sVisited[p - 1] = 1;
          sQueue[tail++] = p - 1;
        }
        if (x + 1 < w && !sVisited[p + 1] && fg[p + 1]) {
          sVisited[p + 1] = 1;
          sQueue[tail++] = p + 1;
        }
        if (y > 0 && !sVisited[p - w] && fg[p - w]) {
          sVisited[p - w] = 1;
          sQueue[tail++] = p - w;
        }
        if (y + 1 < h && !sVisited[p + w] && fg[p + w]) {
          sVisited[p + w] = 1;
          sQueue[tail++] = p + w;
        }
      }
      if (sComp.length < maxShadowComp && sumDist / sComp.length <= maxShadowAvgDist) {
        for (let k = 0; k < sComp.length; k++) {
          fg[sComp[k]] = 0;
        }
      }
    }
  }

  // Fill tiny 1-3px foreground pinholes that cause jagged mesh spikes
  removeTinyMaskComponents(fg, w, h, 0, Math.max(10, Math.round(n * 0.00025)));

  // Peel bright off-white JPEG compression halo confetti stuck to colored/dark rims
  if (backdrop.hasSolidBorder) {
    const peelPasses = Math.max(3, Math.min(6, Math.round(upscaleFactor * 2.2)));
    peelHighContrastBackdropFringe(fg, rgba, w, h, backdrop, predictBg, peelPasses);
  }

  // Smooth jagged 1px rim teeth and fill 1px boundary notches
  const morphPasses = Math.max(2, Math.min(4, Math.round(1 + upscaleFactor * 0.65)));
  smoothBinaryMaskEdges(fg, w, h, morphPasses);

  // Clean up any isolated specks or pinholes left by halo peeling
  removeTinyMaskComponents(fg, w, h, 1, Math.max(16, Math.round(n * 0.00045)));
  removeTinyMaskComponents(fg, w, h, 0, Math.max(10, Math.round(n * 0.00025)));

  return fg;
}

/**
 * Peels exterior JPEG ringing / bright anti-aliased white-fringe confetti pixels that touch
 * the background AND sit next to significantly darker/more-saturated interior artwork.
 * Preserves shaded white bodies (where interior neighbors are also bright near-white).
 */
function peelHighContrastBackdropFringe(
  fg: Uint8Array,
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  backdrop: { r: number; g: number; b: number; hasSolidBorder: boolean },
  predictBg: (x: number, y: number) => [number, number, number],
  maxPasses: number,
): void {
  if (!backdrop.hasSolidBorder || w < 8 || h < 8) return;
  const backdropLuma = 0.299 * backdrop.r + 0.587 * backdrop.g + 0.114 * backdrop.b;
  const isBrightBackdrop = backdropLuma >= 215;
  const nextFg = new Uint8Array(fg.length);

  for (let pass = 0; pass < maxPasses; pass++) {
    nextFg.set(fg);
    let peeledAny = false;

    for (let y = 1; y < h - 1; y++) {
      const rowOff = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = rowOff + x;
        if (!fg[p]) continue;

        let fgNbr8 = 0;
        let touchesBg = false;
        for (let dy = -1; dy <= 1; dy++) {
          const nr = (y + dy) * w;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (fg[nr + x + dx]) fgNbr8++;
            else touchesBg = true;
          }
        }
        if (!touchesBg) continue;

        const i4 = p * 4;
        const r = rgba[i4];
        const g = rgba[i4 + 1];
        const b = rgba[i4 + 2];
        const pxLuma = 0.299 * r + 0.587 * g + 0.114 * b;
        const pxChroma = Math.max(r, g, b) - Math.min(r, g, b);
        const [bgR, bgG, bgB] = predictBg(x, y);
        const pxDist = Math.sqrt(rgbDistSq(r, g, b, bgR, bgG, bgB));

        // Sample strongest contrasting interior neighbor within radius 2
        let maxIntDist = 0;
        let intFgCount = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            if ((dx === 0 && dy === 0) || nx < 0 || nx >= w) continue;
            const np = ny * w + nx;
            if (!fg[np]) continue;
            intFgCount++;
            const ni4 = np * 4;
            const nd = Math.sqrt(rgbDistSq(rgba[ni4], rgba[ni4 + 1], rgba[ni4 + 2], bgR, bgG, bgB));
            if (nd > maxIntDist) maxIntDist = nd;
          }
        }
        if (intFgCount === 0) {
          nextFg[p] = 0;
          peeledAny = true;
          continue;
        }

        // Case 1: Bright off-white / pastel JPEG ringing halo glued to darker/saturated rim
        if (
          isBrightBackdrop &&
          maxIntDist >= 78 &&
          pxLuma >= 198 &&
          pxChroma <= 68 &&
          pxDist <= Math.min(92, maxIntDist * 0.58)
        ) {
          nextFg[p] = 0;
          peeledAny = true;
          continue;
        }

        // Case 2: Exposed protruding stray halo spike (<= 3 neighbors) close to backdrop
        if (
          fgNbr8 <= 3 &&
          maxIntDist >= 88 &&
          pxDist <= Math.min(64, maxIntDist * 0.48)
        ) {
          nextFg[p] = 0;
          peeledAny = true;
          continue;
        }
      }
    }

    fg.set(nextFg);
    if (!peeledAny) break;
  }
}

/**
 * Light morphological majority smoothing that snaps off 1px jagged exterior teeth
 * and fills 1px boundary pinholes without eroding legitimate handles or clock legs.
 */
function smoothBinaryMaskEdges(
  fg: Uint8Array,
  w: number,
  h: number,
  passes: number,
): void {
  if (w < 6 || h < 6 || passes <= 0) return;
  const tmp = new Uint8Array(fg.length);

  for (let pass = 0; pass < passes; pass++) {
    tmp.set(fg);
    let changed = false;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const p = row + x;
        const n = fg[p - w];
        const s = fg[p + w];
        const e = fg[p + 1];
        const wt = fg[p - 1];
        const nbr4 = n + s + e + wt;
        const nbr8 =
          nbr4 + fg[p - w - 1] + fg[p - w + 1] + fg[p + w - 1] + fg[p + w + 1];

        if (fg[p]) {
          if (nbr8 <= 2 || (nbr8 === 3 && nbr4 <= 1)) {
            tmp[p] = 0;
            changed = true;
          }
        } else {
          if (nbr8 >= 6 || (nbr8 >= 5 && nbr4 >= 3)) {
            tmp[p] = 1;
            changed = true;
          }
        }
      }
    }
    fg.set(tmp);
    if (!changed) break;
  }
}

/**
 * Flood-fills connected components matching `targetVal` and flips components
 * smaller than `minSize` to `1 - targetVal`.
 */
function removeTinyMaskComponents(
  mask: Uint8Array,
  w: number,
  h: number,
  targetVal: 0 | 1,
  minSize: number,
): void {
  const n = w * h;
  const visited = new Uint8Array(n);
  const comp: number[] = [];
  const queue = new Int32Array(n);

  for (let start = 0; start < n; start++) {
    if (visited[start] || mask[start] !== targetVal) continue;
    let head = 0;
    let tail = 0;
    comp.length = 0;
    visited[start] = 1;
    queue[tail++] = start;

    let touchesBorder = false;
    while (head < tail) {
      const p = queue[head++];
      comp.push(p);
      const x = p % w;
      const y = (p / w) | 0;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
        touchesBorder = true;
      }

      if (x > 0 && !visited[p - 1] && mask[p - 1] === targetVal) {
        visited[p - 1] = 1;
        queue[tail++] = p - 1;
      }
      if (x + 1 < w && !visited[p + 1] && mask[p + 1] === targetVal) {
        visited[p + 1] = 1;
        queue[tail++] = p + 1;
      }
      if (y > 0 && !visited[p - w] && mask[p - w] === targetVal) {
        visited[p - w] = 1;
        queue[tail++] = p - w;
      }
      if (y + 1 < h && !visited[p + w] && mask[p + w] === targetVal) {
        visited[p + w] = 1;
        queue[tail++] = p + w;
      }
    }

    if (!touchesBorder && comp.length < minSize) {
      const flipVal = targetVal === 1 ? 0 : 1;
      for (let i = 0; i < comp.length; i++) {
        mask[comp[i]] = flipVal;
      }
    }
  }
}

function signedArea(pts: Point2D[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

function pointInPolygon2D(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function simplifyRdpClosed(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 4) return pts;
  const epsSq = epsilon * epsilon;

  const perpDistSq = (p: Point2D, a: Point2D, b: Point2D): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-9) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    return (p.x - px) ** 2 + (p.y - py) ** 2;
  };

  // Split closed loop at the farthest pair of points so seam has zero artifact
  let splitA = 0;
  let splitB = Math.floor(pts.length / 2);
  let maxDistSq = -1;
  const step = Math.max(1, Math.floor(pts.length / 32));
  for (let i = 0; i < pts.length; i += step) {
    for (let j = i + 1; j < pts.length; j += step) {
      const d = (pts[i].x - pts[j].x) ** 2 + (pts[i].y - pts[j].y) ** 2;
      if (d > maxDistSq) {
        maxDistSq = d;
        splitA = i;
        splitB = j;
      }
    }
  }

  const rdpOpen = (arr: Point2D[]): Point2D[] => {
    if (arr.length <= 2) return arr;
    let maxD = 0;
    let idx = 0;
    const first = arr[0];
    const last = arr[arr.length - 1];
    for (let i = 1; i < arr.length - 1; i++) {
      const d = perpDistSq(arr[i], first, last);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > epsSq) {
      const left = rdpOpen(arr.slice(0, idx + 1));
      const right = rdpOpen(arr.slice(idx));
      return left.slice(0, -1).concat(right);
    }
    return [first, last];
  };

  const chain1: Point2D[] = [];
  for (let i = splitA; ; i = (i + 1) % pts.length) {
    chain1.push(pts[i]);
    if (i === splitB) break;
  }
  const chain2: Point2D[] = [];
  for (let i = splitB; ; i = (i + 1) % pts.length) {
    chain2.push(pts[i]);
    if (i === splitA) break;
  }

  const s1 = rdpOpen(chain1);
  const s2 = rdpOpen(chain2);
  return s1.slice(0, -1).concat(s2.slice(0, -1));
}

function chaikinClosed(pts: Point2D[], passes: number): Point2D[] {
  let curr = pts;
  for (let p = 0; p < passes; p++) {
    if (curr.length < 3) break;
    const next: Point2D[] = [];
    const n = curr.length;
    for (let i = 0; i < n; i++) {
      const a = curr[i];
      const b = curr[(i + 1) % n];
      next.push({
        x: 0.75 * a.x + 0.25 * b.x,
        y: 0.75 * a.y + 0.25 * b.y,
      });
      next.push({
        x: 0.25 * a.x + 0.75 * b.x,
        y: 0.25 * a.y + 0.75 * b.y,
      });
    }
    curr = next;
  }
  return curr;
}

/**
 * Eliminates 1px Marching-Squares staircase zigzags on raw half-grid loops BEFORE RDP
 * using multi-step chord-tangent corner locking + zero-shrinkage Taubin fairing.
 * Straight flanks melt into straight sub-pixel lines while sharp corners & V-notches stay crisp.
 */
function fairRawMarchingSquaresLoop(
  pts: Point2D[],
  passes: number,
  upscaleFactor = 1,
): Point2D[] {
  const n = pts.length;
  if (n < 16 || passes <= 0) return pts;

  // Scale chord-tangent span with upscaleFactor so 1px terraces from upscaled
  // low-res images are smoothed across instead of falsely locked as corners.
  const span = Math.min(
    48,
    Math.max(4, Math.round(n / 260), Math.round(upscaleFactor * 2.5)),
  );
  const cornerWeights = new Float32Array(n);
  const fullCos = Math.cos((32 * Math.PI) / 180);
  const lockCos = Math.cos((62 * Math.PI) / 180);

  for (let i = 0; i < n; i++) {
    const pPrev = pts[(i - span + n) % n];
    const pCurr = pts[i];
    const pNext = pts[(i + span) % n];
    const ax = pCurr.x - pPrev.x;
    const ay = pCurr.y - pPrev.y;
    const bx = pNext.x - pCurr.x;
    const by = pNext.y - pCurr.y;
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la < 1e-4 || lb < 1e-4) {
      cornerWeights[i] = 1;
      continue;
    }
    const dot = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
    if (dot >= fullCos) {
      cornerWeights[i] = 1;
    } else if (dot <= lockCos) {
      cornerWeights[i] = 0;
    } else {
      cornerWeights[i] = (dot - lockCos) / (fullCos - lockCos);
    }
  }

  let curr = pts.map((p) => ({ x: p.x, y: p.y }));
  const stepPass = (input: Point2D[], baseWeight: number) => {
    const out: Point2D[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const w = cornerWeights[i];
      if (w <= 1e-4) {
        out[i] = { x: input[i].x, y: input[i].y };
        continue;
      }
      const prev = input[(i - 1 + n) % n];
      const next = input[(i + 1) % n];
      const midX = (prev.x + next.x) * 0.5;
      const midY = (prev.y + next.y) * 0.5;
      const eff = baseWeight * w;
      out[i] = {
        x: input[i].x + eff * (midX - input[i].x),
        y: input[i].y + eff * (midY - input[i].y),
      };
    }
    return out;
  };

  // Strictly damped Taubin pair (|mu| < lambda) prevents high-frequency ringing
  // and backward-folding spikes next to locked corners.
  for (let pass = 0; pass < passes; pass++) {
    curr = stepPass(curr, 0.44);
    curr = stepPass(curr, -0.41);
  }
  return curr;
}

/**
 * Extracts strictly closed, non-intersecting contours from a binary 0/1 mask
 * using Marching Squares with directed half-edge chaining.
 */
export function traceMaskContoursMarchingSquares(
  mask: Uint8Array,
  w: number,
  h: number,
  minAreaPx: number,
  simplifyEps: number,
  smoothPasses: number,
  upscaleFactor = 1,
): Point2D[][] {
  // Pad by 1 pixel of 0 on all sides so every contour is strictly closed
  const pw = w + 2;
  const ph = h + 2;
  const sample = (px: number, py: number): number => {
    const x = px - 1;
    const y = py - 1;
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    return mask[y * w + x] ? 1 : 0;
  };

  // Directed segments keyed by integer half-grid coordinates (2*x, 2*y)
  // Edges: Top=(2x+1, 2y), Right=(2x+2, 2y+1), Bottom=(2x+1, 2y+2), Left=(2x, 2y+1)
  interface DirSeg {
    sx: number;
    sy: number;
    ex: number;
    ey: number;
    used: boolean;
  }

  const segs: DirSeg[] = [];
  const startBuckets = new Map<number, number[]>();
  const keyOf = (hx: number, hy: number) => hy * (pw * 2 + 4) + hx;

  const addSeg = (sx: number, sy: number, ex: number, ey: number) => {
    const idx = segs.length;
    segs.push({ sx, sy, ex, ey, used: false });
    const k = keyOf(sx, sy);
    const list = startBuckets.get(k);
    if (list) list.push(idx);
    else startBuckets.set(k, [idx]);
  };

  // Standard CW around 1-cells in Y-down coordinates:
  // Marching Squares bits: TL=8, TR=4, BR=2, BL=1
  for (let y = 0; y < ph - 1; y++) {
    for (let x = 0; x < pw - 1; x++) {
      const tl = sample(x, y);
      const tr = sample(x + 1, y);
      const br = sample(x + 1, y + 1);
      const bl = sample(x, y + 1);
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;

      const hxT = 2 * x + 1, hyT = 2 * y;
      const hxR = 2 * x + 2, hyR = 2 * y + 1;
      const hxB = 2 * x + 1, hyB = 2 * y + 2;
      const hxL = 2 * x, hyL = 2 * y + 1;

      switch (code) {
        case 1:
          addSeg(hxB, hyB, hxL, hyL);
          break;
        case 2:
          addSeg(hxR, hyR, hxB, hyB);
          break;
        case 3:
          addSeg(hxR, hyR, hxL, hyL);
          break;
        case 4:
          addSeg(hxT, hyT, hxR, hyR);
          break;
        case 5:
          // Saddle: connect conservatively around 1s
          addSeg(hxT, hyT, hxL, hyL);
          addSeg(hxB, hyB, hxR, hyR);
          break;
        case 6:
          addSeg(hxT, hyT, hxB, hyB);
          break;
        case 7:
          addSeg(hxT, hyT, hxL, hyL);
          break;
        case 8:
          addSeg(hxL, hyL, hxT, hyT);
          break;
        case 9:
          addSeg(hxB, hyB, hxT, hyT);
          break;
        case 10:
          // Saddle: connect conservatively around 1s
          addSeg(hxL, hyL, hxB, hyB);
          addSeg(hxR, hyR, hxT, hyT);
          break;
        case 11:
          addSeg(hxR, hyR, hxT, hyT);
          break;
        case 12:
          addSeg(hxL, hyL, hxR, hyR);
          break;
        case 13:
          addSeg(hxB, hyB, hxR, hyR);
          break;
        case 14:
          addSeg(hxL, hyL, hxB, hyB);
          break;
      }
    }
  }

  const loops: Point2D[][] = [];
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].used) continue;
    const rawPts: Point2D[] = [];
    let currIdx: number | undefined = i;
    let safety = 0;

    while (currIdx !== undefined && safety < segs.length + 4) {
      safety++;
      const s = segs[currIdx];
      s.used = true;
      // Convert half-grid pixel coordinates back to unpadded [0..w, 0..h]
      rawPts.push({ x: s.sx * 0.5 - 0.5, y: s.sy * 0.5 - 0.5 });

      const nextList = startBuckets.get(keyOf(s.ex, s.ey));
      currIdx = undefined;
      if (nextList) {
        for (let k = 0; k < nextList.length; k++) {
          const cand = nextList[k];
          if (!segs[cand].used) {
            currIdx = cand;
            break;
          }
        }
      }
    }

    if (rawPts.length < 4) continue;
    if (Math.abs(signedArea(rawPts)) < minAreaPx) continue;

    const fairedRaw =
      smoothPasses > 0
        ? fairRawMarchingSquaresLoop(
            rawPts,
            smoothPasses >= 2 ? 32 : 12,
            upscaleFactor,
          )
        : rawPts;
    const effectiveEps =
      smoothPasses > 0
        ? Math.max(
            0.34,
            Math.min(
              Math.max(simplifyEps, 0.78),
              (0.32 + smoothPasses * 0.06) * Math.max(1, upscaleFactor * 0.36),
            ),
          )
        : simplifyEps;
    let simplified = simplifyRdpClosed(fairedRaw, effectiveEps);
    if (simplified.length < 3) continue;
    if (smoothPasses > 0) {
      simplified = chaikinClosed(
        simplified,
        simplified.length <= 420 && smoothPasses >= 2 ? 2 : 1,
      );
    }
    if (simplified.length >= 3 && Math.abs(signedArea(simplified)) >= minAreaPx) {
      loops.push(simplified);
    }
  }

  return loops;
}

/**
 * Groups closed loops by containment (outer + nested holes) into compound SVG path `d` strings.
 */
export function loopsToCompoundPathD(loops: Point2D[][]): {
  d: string;
  outerCount: number;
  holeCount: number;
} {
  if (loops.length === 0) {
    return { d: '', outerCount: 0, holeCount: 0 };
  }

  const entries = loops
    .map((pts) => {
      const area = signedArea(pts);
      return { pts, absArea: Math.abs(area) };
    })
    .sort((a, b) => b.absArea - a.absArea);

  const depth = new Int32Array(entries.length);
  const parent = new Int32Array(entries.length).fill(-1);

  for (let i = 0; i < entries.length; i++) {
    const testPt = entries[i].pts[0];
    // Find tightest enclosing ancestor (smallest area larger than i)
    for (let j = i - 1; j >= 0; j--) {
      if (pointInPolygon2D(testPt, entries[j].pts)) {
        parent[i] = j;
        depth[i] = depth[j] + 1;
        break;
      }
    }
  }

  const parts: string[] = [];
  let outerCount = 0;
  let holeCount = 0;

  const formatLoop = (pts: Point2D[]): string => {
    const segs = pts.map(
      (p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`,
    );
    return segs.join(' ') + ' Z';
  };

  for (let i = 0; i < entries.length; i++) {
    if (depth[i] % 2 === 0) {
      outerCount++;
      const outerLoop = entries[i].pts.slice();
      if (signedArea(outerLoop) < 0) outerLoop.reverse();
      parts.push(formatLoop(outerLoop));

      // Attach direct holes (depth === depth[i] + 1, parent === i)
      for (let h = i + 1; h < entries.length; h++) {
        if (parent[h] === i && depth[h] % 2 === 1) {
          holeCount++;
          const holeLoop = entries[h].pts.slice();
          if (signedArea(holeLoop) > 0) holeLoop.reverse();
          parts.push(formatLoop(holeLoop));
        }
      }
    }
  }

  return { d: parts.join(' '), outerCount, holeCount };
}

/**
 * Picks a representative dominant color for the foreground silhouette.
 */
function pickDominantForegroundColor(
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
): string {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  // Prefer saturated brand colors over black outlines when picking single silhouette color
  let satR = 0;
  let satG = 0;
  let satB = 0;
  let satCount = 0;

  for (let p = 0; p < fg.length; p++) {
    if (!fg[p]) continue;
    const i4 = p * 4;
    const r = rgba[i4];
    const g = rgba[i4 + 1];
    const b = rgba[i4 + 2];
    sumR += r;
    sumG += g;
    sumB += b;
    count++;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC - minC > 45) {
      satR += r;
      satG += g;
      satB += b;
      satCount++;
    }
  }

  if (satCount > Math.max(20, count * 0.12)) {
    return toHex(satR / satCount, satG / satCount, satB / satCount);
  }
  if (count > 0) {
    return toHex(sumR / count, sumG / count, sumB / count);
  }
  return '#22d3ee';
}

/**
 * Picks the dominant vibrant rim color around the outer perimeter using hue-bucket voting
 * so multi-color icons (e.g. orange rim + teal dial, green rim + silver bells) get a clean
 * brand-matched back/casing color instead of a muddy RGB average.
 */
function pickDominantEdgeColor(
  rgba: Uint8ClampedArray,
  fullWidth: number,
  cropX: number,
  cropY: number,
  cutWidth: number,
  cutHeight: number,
  cropFg: Uint8Array,
  edgeDist: Int32Array,
  fallbackHex: string,
): string {
  const maxBand = Math.max(8, Math.min(28, Math.round(Math.max(cutWidth, cutHeight) * 0.045)));
  const bins = 18;
  const binCounts = new Int32Array(bins);
  const binR = new Float64Array(bins);
  const binG = new Float64Array(bins);
  const binB = new Float64Array(bins);
  let totalSat = 0;

  let rimR = 0;
  let rimG = 0;
  let rimB = 0;
  let rimCount = 0;

  for (let cy = 0; cy < cutHeight; cy++) {
    const sy = cropY + cy;
    const rowOff = cy * cutWidth;
    for (let cx = 0; cx < cutWidth; cx++) {
      const cp = rowOff + cx;
      if (!cropFg[cp]) continue;
      const d = edgeDist[cp];
      if (d < 2 || d > maxBand) continue;
      const sx = cropX + cx;
      const i4 = (sy * fullWidth + sx) * 4;
      const r = rgba[i4];
      const g = rgba[i4 + 1];
      const b = rgba[i4 + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;

      rimR += r;
      rimG += g;
      rimB += b;
      rimCount++;

      if (chroma < 45 || luma < 38 || luma > 246) continue;
      let hue = 0;
      if (maxC === r) {
        hue = ((g - b) / chroma) % 6;
      } else if (maxC === g) {
        hue = (b - r) / chroma + 2;
      } else {
        hue = (r - g) / chroma + 4;
      }
      if (hue < 0) hue += 6;
      const bin = Math.min(bins - 1, Math.floor((hue / 6) * bins));
      binCounts[bin]++;
      binR[bin] += r;
      binG[bin] += g;
      binB[bin] += b;
      totalSat++;
    }
  }

  if (totalSat >= Math.max(16, rimCount * 0.12)) {
    let bestBin = 0;
    for (let b = 1; b < bins; b++) {
      if (binCounts[b] > binCounts[bestBin]) bestBin = b;
    }
    const cnt = binCounts[bestBin];
    if (cnt > 0) {
      return toHex(binR[bestBin] / cnt, binG[bestBin] / cnt, binB[bestBin] / cnt);
    }
  }
  if (rimCount > 0) {
    return toHex(rimR / rimCount, rimG / rimCount, rimB / rimCount);
  }
  return fallbackHex;
}

/**
 * Segments foreground pixels into K dominant color layers via deterministic k-means
 * with 3x3 majority smoothing so gradient logos never shatter into tiny fragments.
 */
function buildQuantizedColorLayers(
  rgba: Uint8ClampedArray,
  fg: Uint8Array,
  w: number,
  h: number,
  maxColors: number,
): { hex: string; mask: Uint8Array; luma: number; area: number }[] {
  const n = w * h;
  const fgIndices: number[] = [];
  for (let p = 0; p < n; p++) {
    if (fg[p]) fgIndices.push(p);
  }
  if (fgIndices.length === 0) return [];

  const k = Math.max(2, Math.min(8, maxColors));
  // Deterministic evenly spaced sample seeds across foreground
  const sampleStep = Math.max(1, Math.floor(fgIndices.length / 550));
  const samples: number[] = [];
  for (let i = 0; i < fgIndices.length; i += sampleStep) {
    samples.push(fgIndices[i]);
  }

  // Weight hue/chromaticity strongly over brightness so glossy specular highlights unify with their parent color region,
  // while preserving strong luminance separation between dark outlines and bright fills.
  const colorDistWeighted = (
    r1: number,
    g1: number,
    b1: number,
    r2: number,
    g2: number,
    b2: number,
  ): number => {
    const lum1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
    const lum2 = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;
    const dLum = lum1 - lum2;
    const isDarkBorderComparison = lum1 < 90 || lum2 < 90;
    const cr1 = r1 - lum1,
      cg1 = g1 - lum1,
      cb1 = b1 - lum1;
    const cr2 = r2 - lum2,
      cg2 = g2 - lum2,
      cb2 = b2 - lum2;
    const chromaSq = (cr1 - cr2) ** 2 + (cg1 - cg2) ** 2 + (cb1 - cb2) ** 2;
    return isDarkBorderComparison
      ? chromaSq * 1.1 + dLum * dLum * 2.2
      : chromaSq * 1.85 + dLum * dLum * 0.28;
  };

  const chromaSamples = samples.filter((idx) => {
    const i4 = idx * 4;
    const r = rgba[i4],
      g = rgba[i4 + 1],
      b = rgba[i4 + 2];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return !(luma > 205 && chroma < 95);
  });
  const seedPool = chromaSamples.length >= 12 ? chromaSamples : samples;

  const centers: { r: number; g: number; b: number }[] = [];
  // Seed 0 = darkest foreground pixel (often outlines)
  let bestIdx = seedPool[0];
  let lowestLuma = Infinity;
  for (const idx of seedPool) {
    const i4 = idx * 4;
    const luma = rgba[i4] + rgba[i4 + 1] + rgba[i4 + 2];
    if (luma < lowestLuma) {
      lowestLuma = luma;
      bestIdx = idx;
    }
  }
  centers.push({
    r: rgba[bestIdx * 4],
    g: rgba[bestIdx * 4 + 1],
    b: rgba[bestIdx * 4 + 2],
  });

  // Furthest-point deterministic seeding from genuine hue/dark pixels (ignoring specular glare)
  while (centers.length < k) {
    let farIdx = seedPool[0];
    let maxMinDist = -1;
    for (const idx of seedPool) {
      const i4 = idx * 4;
      let minD = Infinity;
      for (const c of centers) {
        const d = colorDistWeighted(
          rgba[i4],
          rgba[i4 + 1],
          rgba[i4 + 2],
          c.r,
          c.g,
          c.b,
        );
        if (d < minD) minD = d;
      }
      if (minD > maxMinDist) {
        maxMinDist = minD;
        farIdx = idx;
      }
    }
    if (maxMinDist < 420) break;
    centers.push({
      r: rgba[farIdx * 4],
      g: rgba[farIdx * 4 + 1],
      b: rgba[farIdx * 4 + 2],
    });
  }

  const actualK = centers.length;
  const labels = new Int16Array(n).fill(-1);

  // 6 k-means refinement iterations
  for (let iter = 0; iter < 6; iter++) {
    const sumR = new Float64Array(actualK);
    const sumG = new Float64Array(actualK);
    const sumB = new Float64Array(actualK);
    const counts = new Int32Array(actualK);

    for (let i = 0; i < fgIndices.length; i++) {
      const p = fgIndices[i];
      const i4 = p * 4;
      const r = rgba[i4];
      const g = rgba[i4 + 1];
      const b = rgba[i4 + 2];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < actualK; c++) {
        const d = colorDistWeighted(r, g, b, centers[c].r, centers[c].g, centers[c].b);
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      labels[p] = bestC;
      sumR[bestC] += r;
      sumG[bestC] += g;
      sumB[bestC] += b;
      counts[bestC]++;
    }

    for (let c = 0; c < actualK; c++) {
      if (counts[c] > 0) {
        centers[c].r = sumR[c] / counts[c];
        centers[c].g = sumG[c] / counts[c];
        centers[c].b = sumB[c] / counts[c];
      }
    }
  }

  // Identify dark outline cluster if present so bright color regions do not get eroded by dark borders
  let darkClusterIdx = -1;
  let minCtrLuma = Infinity;
  for (let c = 0; c < actualK; c++) {
    const luma = 0.299 * centers[c].r + 0.587 * centers[c].g + 0.114 * centers[c].b;
    if (luma < minCtrLuma) {
      minCtrLuma = luma;
      darkClusterIdx = c;
    }
  }
  const hasDarkOutline = minCtrLuma < 85 && actualK >= 2;

  // Keep true saturated chromatic pixels out of the dark outline cluster when there's anti-aliasing bleed
  if (hasDarkOutline) {
    for (let i = 0; i < fgIndices.length; i++) {
      const p = fgIndices[i];
      if (labels[p] !== darkClusterIdx) continue;
      const i4 = p * 4;
      const r = rgba[i4],
        g = rgba[i4 + 1],
        b = rgba[i4 + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // Mid-bright or strongly colored pixels belong to color fills, not dark rim
      if (luma > 88 || (luma > 70 && chroma > 55)) {
        let bestBright = darkClusterIdx;
        let bestD = Infinity;
        for (let c = 0; c < actualK; c++) {
          if (c === darkClusterIdx) continue;
          const d = colorDistWeighted(r, g, b, centers[c].r, centers[c].g, centers[c].b);
          if (d < bestD) {
            bestD = d;
            bestBright = c;
          }
        }
        labels[p] = bestBright;
      }
    }
  }

  // 1 gentle pass of 3x3 majority smoothing (do not let dark outline overwrite chromatic fills)
  const smoothed = new Int16Array(labels);
  const countsScratch = new Int32Array(actualK);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (!fg[p]) continue;
      const currLbl = labels[p];
      if (hasDarkOutline && currLbl === darkClusterIdx) continue;
      countsScratch.fill(0);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const lbl = labels[(y + dy) * w + (x + dx)];
          if (lbl >= 0 && (!hasDarkOutline || lbl !== darkClusterIdx)) {
            countsScratch[lbl]++;
          }
        }
      }
      let bestLbl = currLbl;
      let bestVotes = 0;
      for (let c = 0; c < actualK; c++) {
        if (countsScratch[c] > bestVotes) {
          bestVotes = countsScratch[c];
          bestLbl = c;
        }
      }
      smoothed[p] = bestLbl;
    }
  }

  // Absorb tiny color speckles into adjacent foreground label
  const minRegionPx = Math.max(30, Math.round(fgIndices.length * 0.003));
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const comp: number[] = [];

  for (let s = 0; s < n; s++) {
    if (!fg[s] || visited[s] || smoothed[s] < 0) continue;
    const lbl = smoothed[s];
    let head = 0;
    let tail = 0;
    comp.length = 0;
    visited[s] = 1;
    queue[tail++] = s;

    const neighborCounts = new Int32Array(actualK);
    while (head < tail) {
      const p = queue[head++];
      comp.push(p);
      const x = p % w;
      const y = (p / w) | 0;
      const nbrs = [
        x > 0 ? p - 1 : -1,
        x + 1 < w ? p + 1 : -1,
        y > 0 ? p - w : -1,
        y + 1 < h ? p + w : -1,
      ];
      for (const np of nbrs) {
        if (np < 0 || !fg[np]) continue;
        if (smoothed[np] === lbl) {
          if (!visited[np]) {
            visited[np] = 1;
            queue[tail++] = np;
          }
        } else if (smoothed[np] >= 0) {
          neighborCounts[smoothed[np]]++;
        }
      }
    }

    if (comp.length < minRegionPx) {
      let replacement = -1;
      let maxVotes = 0;
      for (let c = 0; c < actualK; c++) {
        if (c !== lbl && neighborCounts[c] > maxVotes) {
          maxVotes = neighborCounts[c];
          replacement = c;
        }
      }
      if (replacement >= 0) {
        for (const p of comp) {
          smoothed[p] = replacement;
        }
      }
    }
  }

  // Compute vibrant chroma-weighted representative hex and seam-sealed mask for each surviving layer
  const layers: { hex: string; mask: Uint8Array; area: number; luma: number }[] = [];
  for (let c = 0; c < actualK; c++) {
    const mask = new Uint8Array(n);
    let area = 0;
    let sumR = 0,
      sumG = 0,
      sumB = 0,
      sumW = 0;
    for (let p = 0; p < n; p++) {
      if (fg[p] && smoothed[p] === c) {
        mask[p] = 1;
        area++;
        const i4 = p * 4;
        const r = rgba[i4],
          g = rgba[i4 + 1],
          b = rgba[i4 + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const weight =
          c === darkClusterIdx && hasDarkOutline
            ? luma < 75
              ? 3
              : 0.5
            : luma > 235
              ? 0.25
              : 1 + chroma / 60;
        sumR += r * weight;
        sumG += g * weight;
        sumB += b * weight;
        sumW += weight;
      }
    }
    if (area >= minRegionPx && sumW > 0) {
      // Seal 1px boundary seams strictly against neighboring bright fills (never into bg or dark outline)
      if (!hasDarkOutline || c !== darkClusterIdx) {
        const dilated = new Uint8Array(mask);
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const p = y * w + x;
            if (!mask[p]) continue;
            const nbrs = [p - 1, p + 1, p - w, p + w];
            for (const np of nbrs) {
              if (
                fg[np] &&
                !dilated[np] &&
                (!hasDarkOutline || smoothed[np] !== darkClusterIdx)
              ) {
                dilated[np] = 1;
              }
            }
          }
        }
        mask.set(dilated);
      }

      const rr = sumR / sumW;
      const gg = sumG / sumW;
      const bb = sumB / sumW;
      const luma = 0.299 * rr + 0.587 * gg + 0.114 * bb;
      layers.push({
        hex: toHex(rr, gg, bb),
        mask,
        area,
        luma,
      });
    }
  }

  layers.sort((a, b) => b.area - a.area);
  return layers;
}

/**
 * Pure deterministic RGBA image background-cutter and contour-to-SVG tracer.
 * Flood-fills exterior backdrop, optionally cuts interior holes, eliminates gradient
 * confetti fragments, and emits watertight compound SVG paths.
 */
export function cutAndTraceRgbaToSvg(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: RasterCutOptions = {},
): RasterCutResult {
  const bgTolerance = Math.max(8, Math.min(110, options.bgTolerance ?? 38));
  const cutInteriorHoles = options.cutInteriorHoles ?? true;
  const layerMode = options.layerMode ?? 'color-layers';
  const maxColors = Math.max(2, Math.min(8, options.maxColors ?? 6));
  const smoothness = Math.max(0, Math.min(100, options.contourSmoothness ?? 35));

  const fgMask = buildForegroundMask(
    rgba,
    width,
    height,
    bgTolerance,
    cutInteriorHoles,
  );

  let fgCount = 0;
  for (let i = 0; i < fgMask.length; i++) {
    if (fgMask[i]) fgCount++;
  }

  const totalPx = Math.max(1, width * height);
  const fgPct = Number(((fgCount / totalPx) * 100).toFixed(1));
  if (fgCount < 16) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"></svg>`,
      stats: {
        width,
        height,
        layersCount: 0,
        outerContours: 0,
        holesCut: 0,
        foregroundPercent: fgPct,
      },
    };
  }

  const simplifyEps = 0.35 + (smoothness / 100) * 0.45;
  const smoothPasses = smoothness >= 20 ? 1 : 0;
  const minAreaPx = Math.max(14, totalPx * 0.0004);

  const fgLoops = traceMaskContoursMarchingSquares(
    fgMask,
    width,
    height,
    minAreaPx,
    simplifyEps,
    smoothPasses,
  );
  const fgCompound = loopsToCompoundPathD(fgLoops);

  const pathElements: string[] = [];
  let totalOuters = fgCompound.outerCount;
  let totalHoles = fgCompound.holeCount;

  if (layerMode === 'silhouette') {
    if (fgCompound.d) {
      const hex = pickDominantForegroundColor(rgba, fgMask);
      pathElements.push(
        `<path fill="${hex}" fill-rule="evenodd" d="${fgCompound.d}" />`,
      );
    }
  } else {
    const colorLayers = buildQuantizedColorLayers(
      rgba,
      fgMask,
      width,
      height,
      maxColors,
    );

    if (colorLayers.length <= 1) {
      if (fgCompound.d) {
        const hex = colorLayers[0]?.hex ?? pickDominantForegroundColor(rgba, fgMask);
        pathElements.push(
          `<path fill="${hex}" fill-rule="evenodd" d="${fgCompound.d}" />`,
        );
      }
    } else {
      // Detect dark outline/frame layer (common in icons/logos like gear+wrench).
      // Emit unified fgCompound as Layer 0 in the outline color so the 3D base has zero seams
      // and clean through-holes, then stack the bright interior color fills as relief layers.
      const sortedByLuma = colorLayers.slice().sort((a, b) => a.luma - b.luma);
      const darkest = sortedByLuma[0];
      const hasDarkOutlineFrame =
        darkest.luma < 85 &&
        fgCompound.d &&
        colorLayers.some((l) => l !== darkest && l.luma >= 95);

      const layersToTrace = hasDarkOutlineFrame
        ? colorLayers.filter((l) => l !== darkest)
        : colorLayers;

      if (hasDarkOutlineFrame) {
        pathElements.push(
          `<path fill="${darkest.hex}" fill-rule="evenodd" d="${fgCompound.d}" />`,
        );
      }

      for (const layer of layersToTrace) {
        const loops = traceMaskContoursMarchingSquares(
          layer.mask,
          width,
          height,
          minAreaPx,
          simplifyEps,
          smoothPasses,
        );
        const compound = loopsToCompoundPathD(loops);
        if (compound.d) {
          pathElements.push(
            `<path fill="${layer.hex}" fill-rule="evenodd" d="${compound.d}" />`,
          );
          totalOuters = Math.max(totalOuters, compound.outerCount);
          totalHoles = Math.max(totalHoles, compound.holeCount);
        }
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n  ${pathElements.join('\n  ')}\n</svg>`;

  return {
    svg,
    stats: {
      width,
      height,
      layersCount: pathElements.length,
      outerContours: totalOuters,
      holesCut: totalHoles,
      foregroundPercent: fgPct,
    },
  };
}

export interface TexturedCutoutResult {
  svg: string;
  stats: RasterCutStats;
  previewRgba: Uint8ClampedArray;
  textureRgba: Uint8ClampedArray;
  sideTextureRgba: Uint8ClampedArray;
  bumpRgba: Uint8ClampedArray;
  heightField: {
    width: number;
    height: number;
    data: number[];
  };
  cutWidth: number;
  cutHeight: number;
  dominantEdgeColor: string;
  uvNormBounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
}

/**
 * Exact 2D Euclidean Distance Transform (Felzenszwalb-Huttenlocher 1D squared passes).
 * Computes Euclidean pixel distance from every foreground pixel (mask=1) to nearest mask=0 pixel.
 */
function computeExactEdt2D(mask: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h;
  const inf = (w + h) * (w + h);
  const g = new Float32Array(n);
  const dt = new Float32Array(n);
  const maxLen = Math.max(w, h);
  const v = new Int32Array(maxLen);
  const z = new Float32Array(maxLen + 1);

  const edt1D = (f: Float32Array, len: number, out: Float32Array) => {
    let k = 0;
    v[0] = 0;
    z[0] = -1e18;
    z[1] = 1e18;
    for (let q = 1; q < len; q++) {
      let s = 0;
      while (true) {
        const r = v[k];
        s = (f[q] + q * q - (f[r] + r * r)) / (2 * q - 2 * r);
        if (s > z[k]) break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = 1e18;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      const r = v[k];
      out[q] = (q - r) * (q - r) + f[r];
    }
  };

  const colIn = new Float32Array(h);
  const colOut = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      colIn[y] = mask[y * w + x] ? inf : 0;
    }
    edt1D(colIn, h, colOut);
    for (let y = 0; y < h; y++) {
      g[y * w + x] = colOut[y];
    }
  }

  const rowIn = new Float32Array(w);
  const rowOut = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) rowIn[x] = g[off + x];
    edt1D(rowIn, w, rowOut);
    for (let x = 0; x < w; x++) {
      dt[off + x] = Math.sqrt(Math.max(0, rowOut[x]));
    }
  }

  return dt;
}

/**
 * Builds a smooth volumetric 3D heightfield [0..255] (128 = neutral boundary) combining:
 * 1) Local-thickness-normalized Euclidean pillow doming so both small & large parts are full rounded 3D,
 * 2) Color/luma seam crevices between overlapping parts, and
 * 3) Enclosed interior cavity depression ("gorto") + raised interior details inside cavities.
 */
function buildVolumetricHeightField(
  rgba: Uint8ClampedArray,
  fullWidth: number,
  cropX: number,
  cropY: number,
  cutWidth: number,
  cutHeight: number,
  cropFg: Uint8Array,
): { width: number; height: number; data: number[] } {
  const maxCutDim = Math.max(cutWidth, cutHeight, 1);
  const hScale = Math.min(1, 128 / maxCutDim);
  const hW = Math.max(16, Math.round(cutWidth * hScale));
  const hH = Math.max(16, Math.round(cutHeight * hScale));
  const hN = hW * hH;

  const fgH = new Uint8Array(hN);
  const rH = new Float32Array(hN);
  const gH = new Float32Array(hN);
  const bH = new Float32Array(hN);
  const lumaH = new Float32Array(hN);
  const chromaH = new Float32Array(hN);

  for (let hy = 0; hy < hH; hy++) {
    const cy0 = Math.floor((hy * cutHeight) / hH);
    const cy1 = Math.max(cy0 + 1, Math.floor(((hy + 1) * cutHeight) / hH));
    for (let hx = 0; hx < hW; hx++) {
      const cx0 = Math.floor((hx * cutWidth) / hW);
      const cx1 = Math.max(cx0 + 1, Math.floor(((hx + 1) * cutWidth) / hW));
      let fgCnt = 0;
      let totCnt = 0;
      let sr = 0, sg = 0, sb = 0;
      for (let cy = cy0; cy < cy1; cy++) {
        const sy = cropY + cy;
        for (let cx = cx0; cx < cx1; cx++) {
          const sx = cropX + cx;
          totCnt++;
          if (cropFg[cy * cutWidth + cx]) {
            fgCnt++;
            const i4 = (sy * fullWidth + sx) * 4;
            sr += rgba[i4];
            sg += rgba[i4 + 1];
            sb += rgba[i4 + 2];
          }
        }
      }
      const hi = hy * hW + hx;
      if (fgCnt > 0 && fgCnt * 2 >= totCnt) {
        fgH[hi] = 1;
        const r = sr / fgCnt;
        const g = sg / fgCnt;
        const b = sb / fgCnt;
        rH[hi] = r;
        gH[hi] = g;
        bH[hi] = b;
        lumaH[hi] = 0.299 * r + 0.587 * g + 0.114 * b;
        chromaH[hi] = Math.max(r, g, b) - Math.min(r, g, b);
      }
    }
  }

  const edt = computeExactEdt2D(fgH, hW, hH);

  // Estimate smooth local half-thickness per lobe so small floating parts AND big bodies puff cleanly
  let maxEdt = 1;
  for (let i = 0; i < hN; i++) {
    if (edt[i] > maxEdt) maxEdt = edt[i];
  }
  const localR = new Float32Array(edt);
  const localRTmp = new Float32Array(hN);
  for (let pass = 0; pass < 8; pass++) {
    const src = pass % 2 === 0 ? localR : localRTmp;
    const dst = pass % 2 === 0 ? localRTmp : localR;
    dst.set(src);
    for (let y = 1; y < hH - 1; y++) {
      for (let x = 1; x < hW - 1; x++) {
        const p = y * hW + x;
        if (!fgH[p]) continue;
        let m = src[p];
        if (src[p - 1] > m) m = src[p - 1];
        if (src[p + 1] > m) m = src[p + 1];
        if (src[p - hW] > m) m = src[p - hW];
        if (src[p + hW] > m) m = src[p + hW];
        dst[p] = src[p] * 0.35 + m * 0.65;
      }
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    const src = pass % 2 === 0 ? localR : localRTmp;
    const dst = pass % 2 === 0 ? localRTmp : localR;
    dst.set(src);
    for (let y = 1; y < hH - 1; y++) {
      for (let x = 1; x < hW - 1; x++) {
        const p = y * hW + x;
        if (!fgH[p]) continue;
        let sum = 0, wSum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const np = (y + dy) * hW + (x + dx);
            if (!fgH[np]) continue;
            sum += src[np];
            wSum++;
          }
        }
        if (wSum > 0) dst[p] = sum / wSum;
      }
    }
  }

  // Smooth luminance field (fine & broad) for detecting recessed valleys / crevices
  const lumaFine = new Float32Array(lumaH);
  const lumaBase = new Float32Array(lumaH);
  const blurMasked = (arr: Float32Array, passes: number) => {
    const tmp = new Float32Array(hN);
    for (let pass = 0; pass < passes; pass++) {
      const src = pass % 2 === 0 ? arr : tmp;
      const dst = pass % 2 === 0 ? tmp : arr;
      dst.set(src);
      for (let y = 1; y < hH - 1; y++) {
        for (let x = 1; x < hW - 1; x++) {
          const p = y * hW + x;
          if (!fgH[p]) continue;
          let sum = src[p] * 2;
          let wSum = 2;
          const nbrs = [p - 1, p + 1, p - hW, p + hW];
          for (const np of nbrs) {
            if (!fgH[np]) continue;
            sum += src[np];
            wSum++;
          }
          dst[p] = sum / wSum;
        }
      }
    }
    if (passes % 2 === 1) arr.set(tmp);
  };
  blurMasked(lumaFine, 2);
  blurMasked(lumaBase, 10);

  // Color gradient magnitude & edge-barrier cost from outer/hole perimeter (identifies enclosed cavities "gorto")
  const colorGrad = new Float32Array(hN);
  for (let y = 1; y < hH - 1; y++) {
    for (let x = 1; x < hW - 1; x++) {
      const p = y * hW + x;
      if (!fgH[p]) continue;
      let maxDiff = 0;
      const nbrs = [p - 1, p + 1, p - hW, p + hW];
      for (const np of nbrs) {
        if (!fgH[np]) continue;
        const d = Math.hypot(rH[p] - rH[np], gH[p] - gH[np], bH[p] - bH[np]);
        if (d > maxDiff) maxDiff = d;
      }
      colorGrad[p] = Math.min(1, maxDiff / 95);
    }
  }

  // Topological Region Adjacency Depth from background (depth 0):
  // Depth 1 = outer body / bezel / bells / detached floating parts (puffed 3D dome)
  // Depth 2 = enclosed interior panel / clock face ("gorto" recessed cavity)
  // Depth 3+ = nested details inside a cavity such as clock hands & center pin (raised 3D relief)
  const regionId = new Int32Array(hN).fill(0); // 0 = background / exterior
  let fgTotalH = 0;
  for (let i = 0; i < hN; i++) {
    if (fgH[i]) fgTotalH++;
  }

  interface RegionMeta {
    pixels: number[];
    r: number;
    g: number;
    b: number;
    chroma: number;
    maxGrad: number;
    isThinRim: boolean;
  }
  const regions: RegionMeta[] = [
    { pixels: [], r: 0, g: 0, b: 0, chroma: 0, maxGrad: 0, isThinRim: false },
  ];

  const bfsQ = new Int32Array(hN);
  const seedDistSq = 76 * 76 * 3;
  const stepDistSq = 48 * 48 * 3;

  for (let start = 0; start < hN; start++) {
    if (!fgH[start] || regionId[start] !== 0) continue;
    const id = regions.length;
    const sr = rH[start];
    const sg = gH[start];
    const sb = bH[start];
    const pixels: number[] = [];
    let head = 0;
    let tail = 0;
    regionId[start] = id;
    bfsQ[tail++] = start;

    let sumR = 0, sumG = 0, sumB = 0, sumChroma = 0, minGrad = 1;
    while (head < tail) {
      const p = bfsQ[head++];
      pixels.push(p);
      sumR += rH[p];
      sumG += gH[p];
      sumB += bH[p];
      sumChroma += chromaH[p];
      if (colorGrad[p] < minGrad) minGrad = colorGrad[p];

      const x = p % hW;
      const y = (p / hW) | 0;
      const nbrs = [
        x > 0 ? p - 1 : -1,
        x + 1 < hW ? p + 1 : -1,
        y > 0 ? p - hW : -1,
        y + 1 < hH ? p + hW : -1,
      ];
      for (const np of nbrs) {
        if (np < 0 || !fgH[np] || regionId[np] !== 0) continue;
        const dSeed =
          (rH[np] - sr) ** 2 + (gH[np] - sg) ** 2 + (bH[np] - sb) ** 2;
        const dStep =
          (rH[np] - rH[p]) ** 2 + (gH[np] - gH[p]) ** 2 + (bH[np] - bH[p]) ** 2;
        if (dSeed <= seedDistSq && dStep <= stepDistSq) {
          regionId[np] = id;
          bfsQ[tail++] = np;
        }
      }
    }

    const cnt = Math.max(1, pixels.length);
    regions.push({
      pixels,
      r: sumR / cnt,
      g: sumG / cnt,
      b: sumB / cnt,
      chroma: sumChroma / cnt,
      maxGrad: minGrad,
      isThinRim: pixels.length <= 3 || (minGrad > 0.28 && pixels.length < Math.max(12, fgTotalH * 0.035)),
    });
  }

  // Merge 1px AA transition ridge slivers into their strongest adjacent non-background region
  for (let pass = 0; pass < 2; pass++) {
    for (let id = 1; id < regions.length; id++) {
      const reg = regions[id];
      if (reg.pixels.length === 0 || !reg.isThinRim) continue;
      const nbrCounts = new Map<number, number>();
      for (const p of reg.pixels) {
        const x = p % hW;
        const y = (p / hW) | 0;
        const nbrs = [
          x > 0 ? p - 1 : -1,
          x + 1 < hW ? p + 1 : -1,
          y > 0 ? p - hW : -1,
          y + 1 < hH ? p + hW : -1,
        ];
        for (const np of nbrs) {
          if (np < 0) continue;
          const nid = regionId[np];
          if (nid > 0 && nid !== id && !regions[nid].isThinRim) {
            nbrCounts.set(nid, (nbrCounts.get(nid) ?? 0) + 1);
          }
        }
      }
      let bestTarget = 0;
      let bestScore = -1;
      nbrCounts.forEach((sharedEdges, nid) => {
        if (sharedEdges > bestScore) {
          bestScore = sharedEdges;
          bestTarget = nid;
        }
      });
      if (bestTarget > 0) {
        for (const p of reg.pixels) {
          regionId[p] = bestTarget;
          regions[bestTarget].pixels.push(p);
        }
        reg.pixels = [];
      }
    }
  }

  // Build Region Adjacency Graph and compute shortest region-nesting depth from background (0)
  const regCount = regions.length;
  const regAdj: Set<number>[] = Array.from({ length: regCount }, () => new Set<number>());
  for (let y = 0; y < hH; y++) {
    for (let x = 0; x < hW; x++) {
      const p = y * hW + x;
      const rA = regionId[p];
      if (x + 1 < hW) {
        const rB = regionId[p + 1];
        if (rA !== rB) {
          regAdj[rA].add(rB);
          regAdj[rB].add(rA);
        }
      }
      if (y + 1 < hH) {
        const rB = regionId[p + hW];
        if (rA !== rB) {
          regAdj[rA].add(rB);
          regAdj[rB].add(rA);
        }
      }
      // Image border foreground pixels also touch exterior background (0)
      if ((x === 0 || x === hW - 1 || y === 0 || y === hH - 1) && rA > 0) {
        regAdj[0].add(rA);
        regAdj[rA].add(0);
      }
    }
  }

  const regionDepth = new Int32Array(regCount).fill(99);
  regionDepth[0] = 0;
  const rQueue: number[] = [0];
  let rHead = 0;
  while (rHead < rQueue.length) {
    const u = rQueue[rHead++];
    regAdj[u].forEach((v) => {
      if (regionDepth[v] > regionDepth[u] + 1) {
        regionDepth[v] = regionDepth[u] + 1;
        rQueue.push(v);
      }
    });
  }

  const regionHasDeeperChild = new Uint8Array(regCount);
  for (let id = 1; id < regCount; id++) {
    regAdj[id].forEach((nid) => {
      if (nid > 0 && regionDepth[nid] > regionDepth[id]) {
        regionHasDeeperChild[id] = 1;
      }
    });
  }

  // Find strongest parent-region RGB for each depth-2 region so same-hue glossy highlights
  // (e.g. light blue shine on a blue shield) stay puffed instead of cratering inward.
  const parentColorDist = new Float32Array(regCount);
  const parentChroma = new Float32Array(regCount);
  for (let id = 1; id < regCount; id++) {
    const reg = regions[id];
    const targetDepth = regionDepth[id] - 1;
    if (targetDepth < 1) continue;
    let bestPid = 0;
    let bestArea = -1;
    regAdj[id].forEach((nid) => {
      if (nid > 0 && regionDepth[nid] === targetDepth && regions[nid].pixels.length > bestArea) {
        bestArea = regions[nid].pixels.length;
        bestPid = nid;
      }
    });
    if (bestPid > 0) {
      const pReg = regions[bestPid];
      parentColorDist[id] = Math.hypot(reg.r - pReg.r, reg.g - pReg.g, reg.b - pReg.b);
      parentChroma[id] = pReg.chroma;
    }
  }

  // Smooth raw height values into continuous [0..1] (0.5 = neutral boundary)
  const hFloat = new Float32Array(hN).fill(0.5);
  const rimMinRef = Math.max(4.0, maxEdt * 0.16);

  for (let i = 0; i < hN; i++) {
    if (!fgH[i] || edt[i] <= 0.5) {
      hFloat[i] = 0.5;
      continue;
    }

    // 1) Bold C1 rounded 3D cushion dome (zero slope at rim — never a vertical cliff!)
    const normR = Math.max(2.6, localR[i] * 0.86 + rimMinRef * 0.14);
    const t = Math.min(1, edt[i] / normR);
    const st = t * t * (3 - 2 * t);
    const arc = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    const pillow = st * 0.38 + arc * st * 0.62;

    // 2) Gentle seam / valley groove where distinct parts touch (ignore faint pale watermark lines)
    const valley = Math.max(0, Math.min(1, (lumaBase[i] - lumaFine[i]) / 68));
    const isLikelyWatermarkSpeck = lumaH[i] >= 185 && chromaH[i] <= 26;
    const seamDip = isLikelyWatermarkSpeck
      ? 0
      : valley * 0.11 + (colorGrad[i] > 0.48 ? (colorGrad[i] - 0.48) * 0.09 : 0);

    // 3) Topological cavity ("gorto") & nested raised relief:
    const rid = regionId[i];
    const rDepth = rid > 0 ? regionDepth[rid] : 1;
    const regMeta = regions[rid];
    const regArea = regMeta ? regMeta.pixels.length : fgTotalH;
    let cavityOffset = 0;
    let pillowScale = 0.56;

    if (rDepth === 2 && edt[i] > 2.0) {
      const regChroma = regMeta?.chroma ?? chromaH[i];
      const hasDeeperChild = Boolean(regionHasDeeperChild[rid]);
      const distinctFromParent =
        hasDeeperChild ||
        (regChroma < 45 && parentChroma[rid] >= 65) ||
        parentColorDist[rid] >= 120;

      // Only depress genuine enclosed cavities (e.g. white clock dial inside colored bezel) —
      // never carve craters into smooth specular highlights or shading gradients on a shield.
      if (distinctFromParent) {
        const isBroadOrParentPanel = hasDeeperChild || regArea > fgTotalH * 0.09;
        if (isBroadOrParentPanel) {
          const panelBias = regChroma < 65 ? 1.0 : 0.68;
          cavityOffset = -0.38 * panelBias;
          pillowScale = 0.12;
        } else if (regChroma < 65) {
          cavityOffset = -0.22;
          pillowScale = 0.22;
        }
      }
    } else if (rDepth >= 3 && edt[i] > 1.0) {
      // Raised element nested inside an interior cavity (clock hands, emblem center, pins)
      cavityOffset = 0.28;
      pillowScale = 0.46;
    }

    const sculptedDelta = pillowScale * pillow + cavityOffset - seamDip;
    hFloat[i] = Math.max(0.06, Math.min(0.98, 0.5 + sculptedDelta));
  }

  // Multi-pass boundary-pinned Gaussian smoothing so 3D surfaces & cavities are porcelain-smooth
  const hTmp = new Float32Array(hN);
  for (let pass = 0; pass < 14; pass++) {
    const src = pass % 2 === 0 ? hFloat : hTmp;
    const dst = pass % 2 === 0 ? hTmp : hFloat;
    dst.set(src);
    for (let y = 1; y < hH - 1; y++) {
      for (let x = 1; x < hW - 1; x++) {
        const p = y * hW + x;
        if (!fgH[p] || edt[p] <= 0.8) {
          dst[p] = 0.5;
          continue;
        }
        let sum = src[p] * 4;
        let wSum = 4;
        const n4 = [p - 1, p + 1, p - hW, p + hW];
        for (const np of n4) {
          sum += fgH[np] ? src[np] * 2 : 0.5 * 2;
          wSum += 2;
        }
        const d4 = [p - hW - 1, p - hW + 1, p + hW - 1, p + hW + 1];
        for (const np of d4) {
          sum += fgH[np] ? src[np] : 0.5;
          wSum += 1;
        }
        dst[p] = sum / wSum;
      }
    }
  }

  const data = new Array<number>(hN);
  for (let i = 0; i < hN; i++) {
    data[i] = Math.max(0, Math.min(255, Math.round(hFloat[i] * 255)));
  }

  return { width: hW, height: hH, data };
}

/**
 * Fast separable binomial blur [1, 2, 1]/4 turning a binary 0/1 mask into a silky [0..1]
 * continuous coverage field for anti-aliased cutout edges and smooth vector tracing.
 */
function computeSoftMaskField(
  mask: Uint8Array,
  w: number,
  h: number,
  passes: number,
): Float32Array {
  const n = w * h;
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = mask[i] ? 1 : 0;
  if (w < 3 || h < 3 || passes <= 0) return a;

  for (let pass = 0; pass < passes; pass++) {
    // Horizontal pass a -> b
    for (let y = 0; y < h; y++) {
      const row = y * w;
      b[row] = (3 * a[row] + a[row + 1]) * 0.25;
      for (let x = 1; x < w - 1; x++) {
        b[row + x] = (a[row + x - 1] + 2 * a[row + x] + a[row + x + 1]) * 0.25;
      }
      b[row + w - 1] = (a[row + w - 2] + 3 * a[row + w - 1]) * 0.25;
    }
    // Vertical pass b -> a
    for (let x = 0; x < w; x++) {
      a[x] = (3 * b[x] + b[w + x]) * 0.25;
      for (let y = 1; y < h - 1; y++) {
        const p = y * w + x;
        a[p] = (b[p - w] + 2 * b[p] + b[p + w]) * 0.25;
      }
      const bot = (h - 1) * w + x;
      a[bot] = (b[bot - w] + 3 * b[bot]) * 0.25;
    }
  }
  return a;
}

function smoothMaskGaussianThreshold(
  mask: Uint8Array,
  w: number,
  h: number,
  passes: number,
): Uint8Array {
  const soft = computeSoftMaskField(mask, w, h, passes);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    out[i] = soft[i] >= 0.48 ? 1 : 0;
  }
  return out;
}

/**
 * Builds a single ultra-smooth foreground silhouette + interior-hole mesh SVG paired with
 * pixel-aligned, halo-free edge-bleed texture, stripe-free side-wall texture, and sculpted 3D relief bump buffers.
 */
export function buildTexturedCutoutFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    bgTolerance?: number;
    cutInteriorHoles?: boolean;
    contourSmoothness?: number;
    reliefStrength?: number;
    upscaleFactor?: number;
  } = {},
): TexturedCutoutResult {
  const bgTolerance = Math.max(8, Math.min(110, options.bgTolerance ?? 46));
  const cutInteriorHoles = options.cutInteriorHoles ?? true;
  const smoothness = Math.max(0, Math.min(100, options.contourSmoothness ?? 58));
  const reliefStrength = Math.max(0, Math.min(100, options.reliefStrength ?? 25));

  const upscaleFactor = Math.max(1, Math.min(8, options.upscaleFactor ?? 1));
  const fgMask = buildForegroundMask(
    rgba,
    width,
    height,
    bgTolerance,
    cutInteriorHoles,
    upscaleFactor,
  );
  const backdrop = detectBorderBackdropColor(rgba, width, height);
  const borderIsBright =
    !backdrop.hasSolidBorder ||
    (0.299 * backdrop.r + 0.587 * backdrop.g + 0.114 * backdrop.b) >= 200;

  let fgCount = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (fgMask[p]) {
        fgCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPx = Math.max(1, width * height);
  const fgPct = Number(((fgCount / totalPx) * 100).toFixed(1));

  if (fgCount < 16 || maxX < minX || maxY < minY) {
    const emptyBuf = new Uint8ClampedArray(4);
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"></svg>`,
      stats: {
        width,
        height,
        layersCount: 0,
        outerContours: 0,
        holesCut: 0,
        foregroundPercent: fgPct,
      },
      previewRgba: emptyBuf,
      textureRgba: new Uint8ClampedArray(emptyBuf),
      sideTextureRgba: new Uint8ClampedArray(emptyBuf),
      bumpRgba: new Uint8ClampedArray(emptyBuf),
      heightField: { width: 1, height: 1, data: [128] },
      cutWidth: 1,
      cutHeight: 1,
      dominantEdgeColor: '#22d3ee',
      uvNormBounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    };
  }

  // Smooth Marching Squares + Chaikin silhouette contour scaled cleanly to image & upscale resolution
  const resScale = Math.max(1, Math.max(width, height) / 640);
  const effectiveScale = Math.max(resScale, Math.min(4.2, upscaleFactor * 0.58));
  const simplifyEps = (0.42 + (smoothness / 100) * 0.62) * effectiveScale;
  const smoothPasses = smoothness >= 45 ? 3 : smoothness >= 15 ? 2 : 0;
  const minAreaPx = Math.max(12, totalPx * 0.0002);

  // Build smoothed contour mask for crisp, wave-free 3D cutout edges when image is large enough
  const contourMask =
    smoothness >= 25 && Math.max(width, height) >= 220
      ? smoothMaskGaussianThreshold(
          fgMask,
          width,
          height,
          Math.max(2, Math.min(4, Math.round(1 + (smoothness / 40) * Math.min(1.6, Math.max(1, upscaleFactor * 0.6))))),
        )
      : fgMask;

  const fgLoops = traceMaskContoursMarchingSquares(
    contourMask,
    width,
    height,
    minAreaPx,
    simplifyEps,
    smoothPasses,
    upscaleFactor,
  );
  const fgCompound = loopsToCompoundPathD(fgLoops);
  const dominantHex = pickDominantForegroundColor(rgba, fgMask);

  const svg = fgCompound.d
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n  <path fill="${dominantHex}" fill-rule="evenodd" d="${fgCompound.d}" />\n</svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"></svg>`;

  // Generous padded crop region so edge-color bleed cleanly covers bevel chamfers & side walls
  const pad = Math.max(16, Math.round(Math.max(width, height) * 0.04));
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropRight = Math.min(width, maxX + 1 + pad);
  const cropBottom = Math.min(height, maxY + 1 + pad);
  const cutWidth = Math.max(1, cropRight - cropX);
  const cutHeight = Math.max(1, cropBottom - cropY);
  const cutN = cutWidth * cutHeight;

  const previewRgba = new Uint8ClampedArray(cutN * 4);
  const textureRgba = new Uint8ClampedArray(cutN * 4);
  const sideTextureRgba = new Uint8ClampedArray(cutN * 4);
  const bumpRgba = new Uint8ClampedArray(cutN * 4);

  const cropFg = new Uint8Array(cutN);
  const isPureCore = new Uint8Array(cutN);

  for (let cy = 0; cy < cutHeight; cy++) {
    const sy = cropY + cy;
    for (let cx = 0; cx < cutWidth; cx++) {
      const sx = cropX + cx;
      const srcP = sy * width + sx;
      if (fgMask[srcP]) {
        cropFg[cy * cutWidth + cx] = 1;
      }
    }
  }

  // Compute exact inward & outward Manhattan edge distance first so high-res AA halos purge cleanly
  const queue = new Int32Array(cutN);
  const edgeDist = new Int32Array(cutN).fill(-1);
  let bHead = 0;
  let bTail = 0;
  for (let cp = 0; cp < cutN; cp++) {
    if (!cropFg[cp]) {
      edgeDist[cp] = 0;
      queue[bTail++] = cp;
    }
  }
  while (bHead < bTail) {
    const p = queue[bHead++];
    const d = edgeDist[p] + 1;
    const x = p % cutWidth;
    const y = (p / cutWidth) | 0;
    if (x > 0 && edgeDist[p - 1] === -1) {
      edgeDist[p - 1] = d;
      queue[bTail++] = p - 1;
    }
    if (x + 1 < cutWidth && edgeDist[p + 1] === -1) {
      edgeDist[p + 1] = d;
      queue[bTail++] = p + 1;
    }
    if (y > 0 && edgeDist[p - cutWidth] === -1) {
      edgeDist[p - cutWidth] = d;
      queue[bTail++] = p - cutWidth;
    }
    if (y + 1 < cutHeight && edgeDist[p + cutWidth] === -1) {
      edgeDist[p + cutWidth] = d;
      queue[bTail++] = p + cutWidth;
    }
  }

  // Exclude multi-pixel upscaled AA backdrop fringe from Voronoi edge-bleed seeds
  const maxCutDim = Math.max(cutWidth, cutHeight);
  const innerCoreOffset = Math.max(
    3,
    Math.min(
      18,
      Math.max(
        Math.round(maxCutDim / 180),
        Math.ceil(upscaleFactor * 2.1),
      ),
    ),
  );
  const predictCutBg = buildBilinearBackdropPredictor(rgba, width, height, backdrop);
  for (let cy = 0; cy < cutHeight; cy++) {
    const sy = cropY + cy;
    for (let cx = 0; cx < cutWidth; cx++) {
      const sx = cropX + cx;
      const cp = cy * cutWidth + cx;
      if (!cropFg[cp]) continue;

      const si4 = (sy * width + sx) * 4;
      const r = rgba[si4];
      const g = rgba[si4 + 1];
      const b = rgba[si4 + 2];
      const a = rgba[si4 + 3];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const [bgR, bgG, bgB] = predictCutBg(sx, sy);
      const closeToBackdrop =
        backdrop.hasSolidBorder && rgbDistSq(r, g, b, bgR, bgG, bgB) <= 48 * 48;
      const isEdgeFringe =
        edgeDist[cp] <= innerCoreOffset + 2 &&
        (closeToBackdrop ||
          (borderIsBright ? luma > 135 && chroma < 65 : luma < 120 && chroma < 65));

      if (edgeDist[cp] >= innerCoreOffset && !isEdgeFringe && a >= 230) {
        isPureCore[cp] = 1;
      }
    }
  }

  // Fallback for thin shapes/strokes so core seeds always cover solid interior pixels
  let coreCount = 0;
  for (let cp = 0; cp < cutN; cp++) {
    if (isPureCore[cp]) coreCount++;
  }
  if (coreCount < Math.max(4, fgCount * 0.25)) {
    for (let cy = 0; cy < cutHeight; cy++) {
      const sy = cropY + cy;
      for (let cx = 0; cx < cutWidth; cx++) {
        const sx = cropX + cx;
        const cp = cy * cutWidth + cx;
        if (!cropFg[cp] || edgeDist[cp] < 2) continue;
        const si4 = (sy * width + sx) * 4;
        if (rgba[si4 + 3] >= 200) {
          isPureCore[cp] = 1;
        }
      }
    }
    let fallbackCount = 0;
    for (let cp = 0; cp < cutN; cp++) {
      if (isPureCore[cp]) fallbackCount++;
    }
    if (fallbackCount < Math.max(4, fgCount * 0.2)) {
      isPureCore.set(cropFg);
    }
  }

  // BFS Voronoi Edge-Color Dilation: seeds from isPureCore and fills thin boundary fringes
  // AND exterior + interior cavity regions so 3D bevels & soft preview edges match with zero halo.
  const visited = new Uint8Array(cutN);
  let head = 0;
  let tail = 0;

  for (let cy = 0; cy < cutHeight; cy++) {
    const sy = cropY + cy;
    for (let cx = 0; cx < cutWidth; cx++) {
      const sx = cropX + cx;
      const cp = cy * cutWidth + cx;
      if (isPureCore[cp]) {
        const si4 = (sy * width + sx) * 4;
        const ci4 = cp * 4;
        textureRgba[ci4] = rgba[si4];
        textureRgba[ci4 + 1] = rgba[si4 + 1];
        textureRgba[ci4 + 2] = rgba[si4 + 2];
        textureRgba[ci4 + 3] = 255;
        visited[cp] = 1;
        queue[tail++] = cp;
      }
    }
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % cutWidth;
    const y = (p / cutWidth) | 0;
    const pi4 = p * 4;
    const r = textureRgba[pi4];
    const g = textureRgba[pi4 + 1];
    const b = textureRgba[pi4 + 2];

    const pushNbr = (np: number) => {
      if (visited[np]) return;
      visited[np] = 1;
      const ni4 = np * 4;
      textureRgba[ni4] = r;
      textureRgba[ni4 + 1] = g;
      textureRgba[ni4 + 2] = b;
      textureRgba[ni4 + 3] = 255;
      queue[tail++] = np;
    };

    if (x > 0) pushNbr(p - 1);
    if (x + 1 < cutWidth) pushNbr(p + 1);
    if (y > 0) pushNbr(p - cutWidth);
    if (y + 1 < cutHeight) pushNbr(p + cutWidth);
  }

  // Smooth exterior bleed near silhouette over 6 passes (and 1 pass on rim AA transition)
  // so bevel chamfers wrap cleanly while 100% of interior artwork stays tack-sharp.
  const bleedTmp = new Uint8ClampedArray(textureRgba);
  for (let pass = 0; pass < 6; pass++) {
    const srcBuf = pass % 2 === 0 ? textureRgba : bleedTmp;
    const dstBuf = pass % 2 === 0 ? bleedTmp : textureRgba;
    dstBuf.set(srcBuf);
    for (let y = 1; y < cutHeight - 1; y++) {
      for (let x = 1; x < cutWidth - 1; x++) {
        const p = y * cutWidth + x;
        if (isPureCore[p]) continue;
        if (cropFg[p] && pass >= 1) continue;
        if (!cropFg[p] && edgeDist[p] > 18) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ni4 = ((y + dy) * cutWidth + (x + dx)) * 4;
            sr += srcBuf[ni4];
            sg += srcBuf[ni4 + 1];
            sb += srcBuf[ni4 + 2];
          }
        }
        const pi4 = p * 4;
        dstBuf[pi4] = Math.round(sr / 9);
        dstBuf[pi4 + 1] = Math.round(sg / 9);
        dstBuf[pi4 + 2] = Math.round(sb / 9);
      }
    }
  }

  // Build silky anti-aliased preview RGBA using smoothed coverage alpha + halo-free Voronoi edge colors
  const softBlurPasses =
    smoothness >= 20
      ? Math.max(2, Math.min(5, Math.round(1 + (smoothness / 35) * Math.min(1.5, Math.max(1, upscaleFactor * 0.55)))))
      : 1;
  const softAlpha = computeSoftMaskField(cropFg, cutWidth, cutHeight, softBlurPasses);
  for (let cy = 0; cy < cutHeight; cy++) {
    const sy = cropY + cy;
    for (let cx = 0; cx < cutWidth; cx++) {
      const sx = cropX + cx;
      const cp = cy * cutWidth + cx;
      const ci4 = cp * 4;
      const cov = softAlpha[cp];
      // Smoothstep remap turns jagged binary edge into silky 2px anti-aliased vector contour
      const t = Math.max(0, Math.min(1, (cov - 0.3) / 0.42));
      const smoothA = t * t * (3 - 2 * t);
      const outA = Math.round(smoothA * 255);

      if (outA <= 2) {
        previewRgba[ci4] = 0;
        previewRgba[ci4 + 1] = 0;
        previewRgba[ci4 + 2] = 0;
        previewRgba[ci4 + 3] = 0;
        continue;
      }

      if (isPureCore[cp]) {
        const si4 = (sy * width + sx) * 4;
        previewRgba[ci4] = rgba[si4];
        previewRgba[ci4 + 1] = rgba[si4 + 1];
        previewRgba[ci4 + 2] = rgba[si4 + 2];
        previewRgba[ci4 + 3] = outA;
      } else {
        previewRgba[ci4] = textureRgba[ci4];
        previewRgba[ci4 + 1] = textureRgba[ci4 + 1];
        previewRgba[ci4 + 2] = textureRgba[ci4 + 2];
        previewRgba[ci4 + 3] = outA;
      }
    }
  }

  // Build stripe-free perimeter texture for Z-extruded side walls:
  // 1) Detect and down-weight pale watermark / bright JPEG speckle outliers and thin dark outlines
  //    sitting next to saturated colored rims (while preserving neutral silver/white parts),
  // 2) Smooth tangentially & radially across the edge band via weighted normalized convolution, then
  // 3) Smooth the contour seed ring bilaterally (preserving silver-bell vs green-body color splits)
  //    and dilate BOTH outward and inward across the side-wall sampling zone.
  sideTextureRgba.set(textureRgba);
  const sideSmoothBand = Math.max(14, Math.min(36, Math.round(maxCutDim * 0.02)));
  const sideWeight = new Float32Array(cutN);
  sideWeight.fill(1);
  const outlierRad = Math.max(4, Math.min(7, Math.round(maxCutDim * 0.008)));
  const outlierStep = outlierRad >= 6 ? 2 : 1;
  for (let y = 0; y < cutHeight; y++) {
    const rowOff = y * cutWidth;
    for (let x = 0; x < cutWidth; x++) {
      const p = rowOff + x;
      if (!cropFg[p] || edgeDist[p] > sideSmoothBand) continue;
      const pi4 = p * 4;
      const pr = textureRgba[pi4];
      const pg = textureRgba[pi4 + 1];
      const pb = textureRgba[pi4 + 2];
      const pLuma = 0.299 * pr + 0.587 * pg + 0.114 * pb;
      const pChroma = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
      const isPaleCand = pChroma <= 36 && pLuma >= 145;
      const isDarkCand = pLuma < 96;
      if (!isPaleCand && !isDarkCand) continue;

      let fgNbrs = 0;
      let satNbrs = 0;
      let brightSatNbrs = 0;
      for (let dy = -outlierRad; dy <= outlierRad; dy += outlierStep) {
        const ny = y + dy;
        if (ny < 0 || ny >= cutHeight) continue;
        const nRow = ny * cutWidth;
        for (let dx = -outlierRad; dx <= outlierRad; dx += outlierStep) {
          const nx = x + dx;
          if (nx < 0 || nx >= cutWidth) continue;
          const np = nRow + nx;
          if (!cropFg[np]) continue;
          fgNbrs++;
          const ni4 = np * 4;
          const nr = textureRgba[ni4];
          const ng = textureRgba[ni4 + 1];
          const nb = textureRgba[ni4 + 2];
          const nChroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
          if (nChroma >= 45) {
            satNbrs++;
            const nLuma = 0.299 * nr + 0.587 * ng + 0.114 * nb;
            if (nLuma >= 110) brightSatNbrs++;
          }
        }
      }
      if (fgNbrs >= 4) {
        if (isPaleCand && satNbrs >= fgNbrs * 0.24) {
          sideWeight[p] = 0.04;
        } else if (isDarkCand && brightSatNbrs >= fgNbrs * 0.26) {
          sideWeight[p] = 0.04;
        }
      }
    }
  }

  const sideTmp = new Uint8ClampedArray(sideTextureRgba);
  const weightTmp = new Float32Array(sideWeight);
  const weightedPasses = cutN > 300_000 ? 6 : 10;
  for (let pass = 0; pass < weightedPasses; pass++) {
    const srcBuf = pass % 2 === 0 ? sideTextureRgba : sideTmp;
    const dstBuf = pass % 2 === 0 ? sideTmp : sideTextureRgba;
    const srcW = pass % 2 === 0 ? sideWeight : weightTmp;
    const dstW = pass % 2 === 0 ? weightTmp : sideWeight;
    dstBuf.set(srcBuf);
    dstW.set(srcW);
    for (let y = 1; y < cutHeight - 1; y++) {
      for (let x = 1; x < cutWidth - 1; x++) {
        const p = y * cutWidth + x;
        if (edgeDist[p] > sideSmoothBand) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sw = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const np = (y + dy) * cutWidth + (x + dx);
            const w = srcW[np];
            const ni4 = np * 4;
            sr += srcBuf[ni4] * w;
            sg += srcBuf[ni4 + 1] * w;
            sb += srcBuf[ni4 + 2] * w;
            sw += w;
          }
        }
        if (sw > 1e-4) {
          const pi4 = p * 4;
          dstBuf[pi4] = Math.round(sr / sw);
          dstBuf[pi4 + 1] = Math.round(sg / sw);
          dstBuf[pi4 + 2] = Math.round(sb / sw);
          dstW[p] = Math.min(1, sw / 9 + 0.15);
        }
      }
    }
  }
  if (weightedPasses % 2 === 1) {
    sideTextureRgba.set(sideTmp);
  }

  const totalSidePasses = cutN > 300_000 ? 18 : 32;
  for (let pass = 0; pass < totalSidePasses; pass++) {
    const srcBuf = pass % 2 === 0 ? sideTextureRgba : sideTmp;
    const dstBuf = pass % 2 === 0 ? sideTmp : sideTextureRgba;
    dstBuf.set(srcBuf);
    // Stride-3 coarse passes in the middle smoothly erase wide watermark & stair modulation
    const stride =
      pass >= Math.floor(totalSidePasses * 0.25) &&
      pass < Math.floor(totalSidePasses * 0.72) &&
      maxCutDim >= 420
        ? 3
        : 1;
    for (let y = stride; y < cutHeight - stride; y++) {
      for (let x = stride; x < cutWidth - stride; x++) {
        const p = y * cutWidth + x;
        if (edgeDist[p] > sideSmoothBand) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let dy = -stride; dy <= stride; dy += stride) {
          for (let dx = -stride; dx <= stride; dx += stride) {
            const ni4 = ((y + dy) * cutWidth + (x + dx)) * 4;
            sr += srcBuf[ni4];
            sg += srcBuf[ni4 + 1];
            sb += srcBuf[ni4 + 2];
          }
        }
        const pi4 = p * 4;
        dstBuf[pi4] = Math.round(sr / 9);
        dstBuf[pi4 + 1] = Math.round(sg / 9);
        dstBuf[pi4 + 2] = Math.round(sb / 9);
      }
    }
  }

  // Bidirectional radial lock from a single smoothed perimeter ring [sideRingDist..sideRingDist+1]
  // outward to crop borders AND inward across the full side-wall sampling zone.
  const sideRingDist = Math.max(
    innerCoreOffset + 3,
    Math.min(20, Math.round(maxCutDim * 0.013)),
  );
  const sideMaxDilationBand = Math.max(sideRingDist + 6, Math.min(54, Math.round(maxCutDim * 0.028)));
  const sideVisited = new Uint8Array(cutN);
  const sideSeeds: number[] = [];
  let sideHead = 0;
  let sideTail = 0;
  for (let cp = 0; cp < cutN; cp++) {
    if (cropFg[cp] && edgeDist[cp] >= sideRingDist && edgeDist[cp] <= sideRingDist + 1) {
      sideVisited[cp] = 1;
      queue[sideTail++] = cp;
      sideSeeds.push(cp);
    }
  }
  if (sideTail < 8) {
    sideVisited.fill(0);
    sideTail = 0;
    sideSeeds.length = 0;
    const fallbackRing = Math.max(2, innerCoreOffset);
    for (let cp = 0; cp < cutN; cp++) {
      if (cropFg[cp] && edgeDist[cp] >= fallbackRing && edgeDist[cp] <= fallbackRing + 1) {
        sideVisited[cp] = 1;
        queue[sideTail++] = cp;
        sideSeeds.push(cp);
      }
    }
  }
  if (sideTail >= 8) {
    // Bilateral tangential smoothing strictly on seed-ring pixels to erase residual stripes
    // without bleeding silver bells into green/orange clock rims.
    const maxColorDiffSq = 78 * 78;
    const seedTmp = new Uint8ClampedArray(sideTextureRgba.length);
    for (let sp = 0; sp < 6; sp++) {
      const srcBuf = sp % 2 === 0 ? sideTextureRgba : seedTmp;
      const dstBuf = sp % 2 === 0 ? seedTmp : sideTextureRgba;
      dstBuf.set(srcBuf);
      for (let i = 0; i < sideSeeds.length; i++) {
        const p = sideSeeds[i];
        const x = p % cutWidth;
        const y = (p / cutWidth) | 0;
        const pi4 = p * 4;
        const pr = srcBuf[pi4];
        const pg = srcBuf[pi4 + 1];
        const pb = srcBuf[pi4 + 2];
        let sr = pr;
        let sg = pg;
        let sb = pb;
        let cnt = 1;
        for (let dy = -3; dy <= 3; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= cutHeight) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const nx = x + dx;
            if ((dx === 0 && dy === 0) || nx < 0 || nx >= cutWidth) continue;
            const np = ny * cutWidth + nx;
            if (!sideVisited[np]) continue;
            const ni4 = np * 4;
            const nr = srcBuf[ni4];
            const ng = srcBuf[ni4 + 1];
            const nb = srcBuf[ni4 + 2];
            if (rgbDistSq(pr, pg, pb, nr, ng, nb) <= maxColorDiffSq) {
              sr += nr;
              sg += ng;
              sb += nb;
              cnt++;
            }
          }
        }
        dstBuf[pi4] = Math.round(sr / cnt);
        dstBuf[pi4 + 1] = Math.round(sg / cnt);
        dstBuf[pi4 + 2] = Math.round(sb / cnt);
      }
    }

    while (sideHead < sideTail) {
      const p = queue[sideHead++];
      const x = p % cutWidth;
      const y = (p / cutWidth) | 0;
      const pi4 = p * 4;
      const r = sideTextureRgba[pi4];
      const g = sideTextureRgba[pi4 + 1];
      const b = sideTextureRgba[pi4 + 2];
      const pushSide = (np: number) => {
        if (sideVisited[np]) return;
        if (cropFg[np] && edgeDist[np] > sideMaxDilationBand) return;
        sideVisited[np] = 1;
        const ni4 = np * 4;
        sideTextureRgba[ni4] = r;
        sideTextureRgba[ni4 + 1] = g;
        sideTextureRgba[ni4 + 2] = b;
        sideTextureRgba[ni4 + 3] = 255;
        queue[sideTail++] = np;
      };
      if (x > 0) pushSide(p - 1);
      if (x + 1 < cutWidth) pushSide(p + 1);
      if (y > 0) pushSide(p - cutWidth);
      if (y + 1 < cutHeight) pushSide(p + cutWidth);
    }
  }

  // Build full-amplitude smooth volumetric 3D puff & recessed-cavity heightfield (used for real 3D mesh sculpting)
  const heightField = buildVolumetricHeightField(
    rgba,
    width,
    cropX,
    cropY,
    cutWidth,
    cutHeight,
    cropFg,
  );

  // Upsample smooth volumetric heightfield bilinearly into bumpRgba scaled by reliefStrength
  const reliefGain = Math.max(0, Math.min(1, reliefStrength / 100));
  const hfW = heightField.width;
  const hfH = heightField.height;
  const hfData = heightField.data;
  for (let cy = 0; cy < cutHeight; cy++) {
    const fy = (cy / Math.max(1, cutHeight - 1)) * Math.max(0, hfH - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(hfH - 1, y0 + 1);
    const wy = fy - y0;
    for (let cx = 0; cx < cutWidth; cx++) {
      const fx = (cx / Math.max(1, cutWidth - 1)) * Math.max(0, hfW - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(hfW - 1, x0 + 1);
      const wx = fx - x0;
      const v00 = hfData[y0 * hfW + x0];
      const v10 = hfData[y0 * hfW + x1];
      const v01 = hfData[y1 * hfW + x0];
      const v11 = hfData[y1 * hfW + x1];
      const v =
        (v00 * (1 - wx) + v10 * wx) * (1 - wy) +
        (v01 * (1 - wx) + v11 * wx) * wy;
      const byteVal = Math.max(0, Math.min(255, Math.round(128 + (v - 128) * reliefGain)));
      const i4 = (cy * cutWidth + cx) * 4;
      bumpRgba[i4] = byteVal;
      bumpRgba[i4 + 1] = byteVal;
      bumpRgba[i4 + 2] = byteVal;
      bumpRgba[i4 + 3] = 255;
    }
  }

  const dominantEdgeColor = pickDominantEdgeColor(
    rgba,
    width,
    cropX,
    cropY,
    cutWidth,
    cutHeight,
    cropFg,
    edgeDist,
    dominantHex,
  );

  return {
    svg,
    stats: {
      width,
      height,
      layersCount: fgCompound.d ? 1 : 0,
      outerContours: fgCompound.outerCount,
      holesCut: fgCompound.holeCount,
      foregroundPercent: fgPct,
    },
    previewRgba,
    textureRgba,
    sideTextureRgba,
    bumpRgba,
    heightField,
    cutWidth,
    cutHeight,
    dominantEdgeColor,
    uvNormBounds: {
      minX: cropX / width,
      minY: cropY / height,
      maxX: cropRight / width,
      maxY: cropBottom / height,
    },
  };
}

