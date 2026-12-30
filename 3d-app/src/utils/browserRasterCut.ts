export interface DecodedRasterImage {
  name: string;
  fileName: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  hiResWidth: number;
  hiResHeight: number;
  hiResRgba: Uint8ClampedArray;
  upscaleFactor: number;
  previewDataUrl: string;
  aiBase64: string;
  aiMimeType: string;
}

function catmullRomWeight(d: number): number {
  const x = Math.abs(d);
  if (x >= 2) return 0;
  if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
  return ((-0.5 * x + 2.5) * x - 4) * x + 2;
}

function catmullRomClampedSample(
  v0: number,
  v1: number,
  v2: number,
  v3: number,
  w0: number,
  w1: number,
  w2: number,
  w3: number,
): number {
  const val = v0 * w0 + v1 * w1 + v2 * w2 + v3 * w3;
  // Clamp monotonic steps/ramps cleanly to [min(v1,v2), max(v1,v2)] to eliminate ringing halos,
  // while still letting genuine curve crests/valleys ((v1-v0)*(v2-v3) > 0) interpolate smoothly.
  if ((v1 - v0) * (v2 - v3) <= 0) {
    const lo = Math.min(v1, v2);
    const hi = Math.max(v1, v2);
    return val < lo ? lo : val > hi ? hi : val;
  }
  return val;
}

function catmullRomPass(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (dstW === srcW && dstH === srcH) {
    return new Uint8ClampedArray(srcRgba);
  }

  // Horizontal Catmull-Rom pass into Float32 RGBA buffer [dstW * srcH * 4]
  const horiz = new Float32Array(dstW * srcH * 4);
  const scaleX = srcW / dstW;
  for (let x = 0; x < dstW; x++) {
    const sxCenter = (x + 0.5) * scaleX - 0.5;
    const sx0 = Math.floor(sxCenter);
    const frac = sxCenter - sx0;
    const w0 = catmullRomWeight(frac + 1);
    const w1 = catmullRomWeight(frac);
    const w2 = catmullRomWeight(1 - frac);
    const w3 = catmullRomWeight(2 - frac);
    const ix0 = Math.max(0, Math.min(srcW - 1, sx0 - 1));
    const ix1 = Math.max(0, Math.min(srcW - 1, sx0));
    const ix2 = Math.max(0, Math.min(srcW - 1, sx0 + 1));
    const ix3 = Math.max(0, Math.min(srcW - 1, sx0 + 2));

    for (let y = 0; y < srcH; y++) {
      const rowOff = y * srcW;
      const p0 = (rowOff + ix0) * 4;
      const p1 = (rowOff + ix1) * 4;
      const p2 = (rowOff + ix2) * 4;
      const p3 = (rowOff + ix3) * 4;
      const outP = (y * dstW + x) * 4;
      horiz[outP] = catmullRomClampedSample(srcRgba[p0], srcRgba[p1], srcRgba[p2], srcRgba[p3], w0, w1, w2, w3);
      horiz[outP + 1] = catmullRomClampedSample(srcRgba[p0 + 1], srcRgba[p1 + 1], srcRgba[p2 + 1], srcRgba[p3 + 1], w0, w1, w2, w3);
      horiz[outP + 2] = catmullRomClampedSample(srcRgba[p0 + 2], srcRgba[p1 + 2], srcRgba[p2 + 2], srcRgba[p3 + 2], w0, w1, w2, w3);
      horiz[outP + 3] = catmullRomClampedSample(srcRgba[p0 + 3], srcRgba[p1 + 3], srcRgba[p2 + 3], srcRgba[p3 + 3], w0, w1, w2, w3);
    }
  }

  // Vertical Catmull-Rom pass into Uint8ClampedArray [dstW * dstH * 4]
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const syCenter = (y + 0.5) * scaleY - 0.5;
    const sy0 = Math.floor(syCenter);
    const frac = syCenter - sy0;
    const w0 = catmullRomWeight(frac + 1);
    const w1 = catmullRomWeight(frac);
    const w2 = catmullRomWeight(1 - frac);
    const w3 = catmullRomWeight(2 - frac);
    const iy0 = Math.max(0, Math.min(srcH - 1, sy0 - 1)) * dstW;
    const iy1 = Math.max(0, Math.min(srcH - 1, sy0)) * dstW;
    const iy2 = Math.max(0, Math.min(srcH - 1, sy0 + 1)) * dstW;
    const iy3 = Math.max(0, Math.min(srcH - 1, sy0 + 2)) * dstW;
    const outRow = y * dstW;

    for (let x = 0; x < dstW; x++) {
      const p0 = (iy0 + x) * 4;
      const p1 = (iy1 + x) * 4;
      const p2 = (iy2 + x) * 4;
      const p3 = (iy3 + x) * 4;
      const outP = (outRow + x) * 4;
      out[outP] = catmullRomClampedSample(horiz[p0], horiz[p1], horiz[p2], horiz[p3], w0, w1, w2, w3);
      out[outP + 1] = catmullRomClampedSample(horiz[p0 + 1], horiz[p1 + 1], horiz[p2 + 1], horiz[p3 + 1], w0, w1, w2, w3);
      out[outP + 2] = catmullRomClampedSample(horiz[p0 + 2], horiz[p1 + 2], horiz[p2 + 2], horiz[p3 + 2], w0, w1, w2, w3);
      out[outP + 3] = catmullRomClampedSample(horiz[p0 + 3], horiz[p1 + 3], horiz[p2 + 3], horiz[p3 + 3], w0, w1, w2, w3);
    }
  }

  return out;
}

/**
 * Gently smooths minor compression noise on flat/gradient areas while preserving crisp edges.
 */
function edgePreservingDenoise(
  src: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  const threshold = 16;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = (y * w + x) * 4;
      if (src[p + 3] < 200) continue;
      const cr = src[p];
      const cg = src[p + 1];
      const cb = src[p + 2];

      let sr = cr * 2;
      let sg = cg * 2;
      let sb = cb * 2;
      let wt = 2;

      const nbrs = [p - 4, p + 4, p - w * 4, p + w * 4];
      for (const np of nbrs) {
        if (src[np + 3] < 200) continue;
        const dr = src[np] - cr;
        const dg = src[np + 1] - cg;
        const db = src[np + 2] - cb;
        if (Math.abs(dr) + Math.abs(dg) + Math.abs(db) <= threshold * 2.2) {
          sr += src[np];
          sg += src[np + 1];
          sb += src[np + 2];
          wt++;
        }
      }

      if (wt > 2) {
        out[p] = Math.round(sr / wt);
        out[p + 1] = Math.round(sg / wt);
        out[p + 2] = Math.round(sb / wt);
      }
    }
  }
  return out;
}

/**
 * Anti-ringing edge-tightening pass: sharpens 2–4px upscaled ramps using a 5x5 Gaussian reference
 * while clamping every output pixel strictly within its local 3x3 [min, max] range (zero halo ringing).
 */
function tightenEdgesClamped(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  amount: number,
  tightenAlpha: boolean,
): Uint8ClampedArray {
  // Separable 5-tap Gaussian blur [1, 4, 6, 4, 1] / 16
  const horiz = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm2 = Math.max(0, x - 2);
      const xm1 = Math.max(0, x - 1);
      const xp1 = Math.min(w - 1, x + 1);
      const xp2 = Math.min(w - 1, x + 2);
      const p0 = (row + xm2) * 4;
      const p1 = (row + xm1) * 4;
      const p2 = (row + x) * 4;
      const p3 = (row + xp1) * 4;
      const p4 = (row + xp2) * 4;
      for (let c = 0; c < 4; c++) {
        horiz[p2 + c] =
          (src[p0 + c] + 4 * src[p1 + c] + 6 * src[p2 + c] + 4 * src[p3 + c] + src[p4 + c]) /
          16;
      }
    }
  }

  const out = new Uint8ClampedArray(src);
  for (let y = 1; y < h - 1; y++) {
    const ym2 = Math.max(0, y - 2) * w;
    const ym1 = (y - 1) * w;
    const y0 = y * w;
    const yp1 = (y + 1) * w;
    const yp2 = Math.min(h - 1, y + 2) * w;

    for (let x = 1; x < w - 1; x++) {
      const p = (y0 + x) * 4;
      const alpha = src[p + 3];

      if (tightenAlpha && alpha > 6 && alpha < 250) {
        const blurA =
          (horiz[(ym2 + x) * 4 + 3] +
            4 * horiz[(ym1 + x) * 4 + 3] +
            6 * horiz[p + 3] +
            4 * horiz[(yp1 + x) * 4 + 3] +
            horiz[(yp2 + x) * 4 + 3]) /
          16;
        const sharpenedA = alpha + (alpha - blurA) * 0.75;
        out[p + 3] = Math.max(0, Math.min(255, Math.round(sharpenedA)));
      }

      if (alpha < 140) continue;

      const rowStride = w * 4;
      const pN = p - rowStride;
      const pS = p + rowStride;

      for (let c = 0; c < 3; c++) {
        const blurVal =
          (horiz[(ym2 + x) * 4 + c] +
            4 * horiz[(ym1 + x) * 4 + c] +
            6 * horiz[p + c] +
            4 * horiz[(yp1 + x) * 4 + c] +
            horiz[(yp2 + x) * 4 + c]) /
          16;
        const diff = src[p + c] - blurVal;
        if (Math.abs(diff) <= 2.5) continue;

        // Compute strict 3x3 bounds so sharpening NEVER creates overshoot halos
        const v0 = src[pN - 4 + c],
          v1 = src[pN + c],
          v2 = src[pN + 4 + c],
          v3 = src[p - 4 + c],
          v4 = src[p + c],
          v5 = src[p + 4 + c],
          v6 = src[pS - 4 + c],
          v7 = src[pS + c],
          v8 = src[pS + 4 + c];
        const localMin = Math.min(v0, v1, v2, v3, v4, v5, v6, v7, v8);
        const localMax = Math.max(v0, v1, v2, v3, v4, v5, v6, v7, v8);
        if (localMax - localMin <= 10) continue;

        const target = Math.max(
          localMin,
          Math.min(localMax, Math.round(v4 + diff * amount)),
        );
        out[p + c] = target;
      }
    }
  }
  return out;
}

/**
 * Progressive 2x Catmull-Rom super-resolution + halo-free clamped edge tightening
 * so low-res icons upscale smoothly & sharply to >= 2048px for 4K–8K crispness.
 */
export function upscaleAndSharpenRgba(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  targetMinDim = 2048,
  targetMaxDim = 2560,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const maxDim = Math.max(srcW, srcH, 1);
  let scale = 1;
  if (maxDim < targetMinDim) {
    scale = Math.min(8, targetMinDim / maxDim);
  } else if (maxDim > targetMaxDim) {
    scale = targetMaxDim / maxDim;
  }

  const finalW = Math.max(24, Math.round(srcW * scale));
  const finalH = Math.max(24, Math.round(srcH * scale));

  let currRgba =
    scale > 1.25
      ? edgePreservingDenoise(srcRgba, srcW, srcH)
      : new Uint8ClampedArray(srcRgba);
  let currW = srcW;
  let currH = srcH;

  if (scale > 1.05) {
    // Progressive ~2x stages prevent diagonal stair-stepping & tighten edges smoothly per octave
    while (currW < finalW || currH < finalH) {
      const nextW = Math.min(finalW, Math.round(currW * 2));
      const nextH = Math.min(finalH, Math.round(currH * 2));
      const resampled = catmullRomPass(currRgba, currW, currH, nextW, nextH);
      currRgba = tightenEdgesClamped(resampled, nextW, nextH, 0.55, true);
      currW = nextW;
      currH = nextH;
    }
  } else {
    const resampled = catmullRomPass(currRgba, currW, currH, finalW, finalH);
    currRgba = tightenEdgesClamped(resampled, finalW, finalH, 0.25, false);
    currW = finalW;
    currH = finalH;
  }

  return { rgba: currRgba, width: currW, height: currH };
}

/**
 * Converts a cropped RGBA pixel buffer into a crisp PNG data URL.
 */
export function rgbaToPngDataUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Converts an RGBA buffer into a PNG data URL, optionally downscaling smoothly so
 * auxiliary maps (side gradient & bump) encode in a fraction of the time.
 */
export function rgbaToResizedPngDataUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxDim = 512,
): string {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  if (Math.max(safeW, safeH) <= maxDim) {
    return rgbaToPngDataUrl(rgba, safeW, safeH);
  }
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = safeW;
  srcCanvas.height = safeH;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return '';
  srcCtx.putImageData(new ImageData(new Uint8ClampedArray(rgba), safeW, safeH), 0, 0);

  const scale = maxDim / Math.max(safeW, safeH);
  const dstW = Math.max(1, Math.round(safeW * scale));
  const dstH = Math.max(1, Math.round(safeH * scale));
  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = dstW;
  dstCanvas.height = dstH;
  const dstCtx = dstCanvas.getContext('2d');
  if (!dstCtx) return '';
  dstCtx.imageSmoothingEnabled = true;
  dstCtx.imageSmoothingQuality = 'high';
  dstCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);
  return dstCanvas.toDataURL('image/png');
}

/**
 * Loads a PNG or JPG File in browser canvas and builds:
 * - a responsive preview buffer (<= 640px) for instant modal sliders & turntable preview
 * - a sharp high-resolution buffer (1024px–1280px) via progressive 2x Catmull-Rom + edge tightening
 */
export async function decodeImageFileForCutting(
  file: File,
  maxPreviewDim = 640,
): Promise<DecodedRasterImage> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported or corrupted PNG/JPG image file.'));
    el.src = dataUrl;
  });

  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);

  // Extract native pixels up to 1280px (4x faster cutting & PNG encoding with crisp 3D fidelity)
  const capScale = Math.min(1, 1280 / Math.max(srcW, srcH));
  const natW = Math.max(24, Math.round(srcW * capScale));
  const natH = Math.max(24, Math.round(srcH * capScale));
  const natCanvas = document.createElement('canvas');
  natCanvas.width = natW;
  natCanvas.height = natH;
  const natCtx = natCanvas.getContext('2d', { willReadFrequently: true });
  if (!natCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  natCtx.clearRect(0, 0, natW, natH);
  natCtx.imageSmoothingEnabled = true;
  natCtx.imageSmoothingQuality = 'high';
  natCtx.drawImage(img, 0, 0, natW, natH);
  const natRgba = natCtx.getImageData(0, 0, natW, natH).data;

  const hiRes = upscaleAndSharpenRgba(natRgba, natW, natH, 1024, 1280);

  // Fast preview buffer (<= 640px)
  const prevScale = Math.min(1, maxPreviewDim / Math.max(srcW, srcH));
  const pw = Math.max(24, Math.round(srcW * prevScale));
  const ph = Math.max(24, Math.round(srcH * prevScale));
  const prevCanvas = document.createElement('canvas');
  prevCanvas.width = pw;
  prevCanvas.height = ph;
  const prevCtx = prevCanvas.getContext('2d', { willReadFrequently: true });
  if (!prevCtx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  prevCtx.clearRect(0, 0, pw, ph);
  prevCtx.imageSmoothingEnabled = true;
  prevCtx.imageSmoothingQuality = 'high';
  prevCtx.drawImage(img, 0, 0, pw, ph);
  const prevData = prevCtx.getImageData(0, 0, pw, ph);
  const pngDataUrl = prevCanvas.toDataURL('image/png');
  const aiBase64 = pngDataUrl.replace(/^data:image\/png;base64,/, '');

  return {
    name: file.name.replace(/\.(png|jpe?g|jfif)$/i, ''),
    fileName: file.name,
    width: pw,
    height: ph,
    rgba: prevData.data,
    hiResWidth: hiRes.width,
    hiResHeight: hiRes.height,
    hiResRgba: hiRes.rgba,
    upscaleFactor: Math.max(1, hiRes.width / Math.max(1, natW)),
    previewDataUrl: pngDataUrl,
    aiBase64,
    aiMimeType: 'image/png',
  };
}

/**
 * Renders any SVG markup onto an offscreen canvas so Gemini Vision AI Brain Cut
 * can inspect messy auto-traced SVGs visually and extract crisp foreground layers.
 */
export async function rasterizeSvgToPngBase64(
  svgSource: string,
  size = 512,
): Promise<string> {
  const blob = new Blob([svgSource], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to rasterize SVG preview.'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);

    const w = Math.max(1, img.naturalWidth || img.width || size);
    const h = Math.max(1, img.naturalHeight || img.height || size);
    const scale = Math.min((size * 0.9) / w, (size * 0.9) / h);
    const dw = w * scale;
    const dh = h * scale;
    ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);

    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.replace(/^data:image\/png;base64,/, '');
  } finally {
    URL.revokeObjectURL(url);
  }
}
