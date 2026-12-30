import * as THREE from 'three';
import type { BaseColorBlendSettings, ElementBlendMode } from '../types/studio';

export const DEFAULT_COLOR_BLEND: BaseColorBlendSettings = {
  enabled: false,
  mode: 'normal',
  strength: 0.78,
  useGradient: true,
  colorA: '#00e5a3',
  colorB: '#2563eb',
  angle: 135,
  hueShift: 0,
  saturation: 1,
  brightness: 1,
};

export const BLEND_MODES: { id: ElementBlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'screen', label: 'Screen' },
  { id: 'hue', label: 'Hue' },
  { id: 'color', label: 'Color' },
];

export interface GradientBlendPreset {
  id: string;
  name: string;
  colorA: string;
  colorB: string;
  angle: number;
  mode: ElementBlendMode;
}

export const GRADIENT_BLEND_PRESETS: GradientBlendPreset[] = [
  {
    id: 'mint-blue',
    name: 'Mint Blue',
    colorA: '#10b981',
    colorB: '#2563eb',
    angle: 135,
    mode: 'normal',
  },
  {
    id: 'sunset',
    name: 'Sunset',
    colorA: '#ff512f',
    colorB: '#f09819',
    angle: 135,
    mode: 'normal',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    colorA: '#06b6d4',
    colorB: '#1d4ed8',
    angle: 135,
    mode: 'normal',
  },
  {
    id: 'royal-violet',
    name: 'Violet',
    colorA: '#ec4899',
    colorB: '#6366f1',
    angle: 135,
    mode: 'normal',
  },
  {
    id: 'gold-amber',
    name: 'Gold',
    colorA: '#fde047',
    colorB: '#d97706',
    angle: 120,
    mode: 'normal',
  },
  {
    id: 'chrome',
    name: 'Chrome',
    colorA: '#f8fafc',
    colorB: '#64748b',
    angle: 135,
    mode: 'normal',
  },
  {
    id: 'ruby-rose',
    name: 'Ruby',
    colorA: '#fb7185',
    colorB: '#be123c',
    angle: 135,
    mode: 'normal',
  },
  {
    id: 'neon-lime',
    name: 'Neon Lime',
    colorA: '#a3e635',
    colorB: '#059669',
    angle: 135,
    mode: 'normal',
  },
];

export const QUICK_ELEMENT_COLORS = [
  '#ffffff',
  '#0f172a',
  '#ef4444',
  '#f97316',
  '#facc15',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#d97706',
  '#cbd5e1',
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || '#808080').trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [128, 128, 128];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbTupleToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsl(
  r255: number,
  g255: number,
  b255: number,
): [number, number, number] {
  const r = clamp01(r255 / 255);
  const g = clamp01(g255 / 255);
  const b = clamp01(b255 / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

export function hslToRgb(
  h: number,
  s: number,
  l: number,
): [number, number, number] {
  const hh = ((h % 1) + 1) % 1;
  const ss = clamp01(s);
  const ll = clamp01(l);
  if (ss === 0) {
    const v = Math.round(ll * 255);
    return [v, v, v];
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hh + 1 / 3) * 255),
    Math.round(hue2rgb(hh) * 255),
    Math.round(hue2rgb(hh - 1 / 3) * 255),
  ];
}

function blendChannel(b: number, t: number, mode: ElementBlendMode): number {
  switch (mode) {
    case 'multiply':
      return b * t;
    case 'screen':
      return 1 - (1 - b) * (1 - t);
    case 'overlay':
      return b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t);
    case 'normal':
    default:
      return t;
  }
}

export function blendRgbWithMode(
  br: number,
  bg: number,
  bb: number,
  tr: number,
  tg: number,
  tb: number,
  mode: ElementBlendMode,
  strength: number,
): [number, number, number] {
  const k = clamp01(strength);
  if (k <= 0) return [br, bg, bb];

  let outR: number;
  let outG: number;
  let outB: number;

  if (mode === 'hue' || mode === 'color') {
    const [bh, bs, bl] = rgbToHsl(br, bg, bb);
    const [th, ts] = rgbToHsl(tr, tg, tb);
    const nextS = mode === 'color' ? ts : bs;
    [outR, outG, outB] = hslToRgb(th, nextS, bl);
    if (k < 1) {
      outR = Math.round(br + (outR - br) * k);
      outG = Math.round(bg + (outG - bg) * k);
      outB = Math.round(bb + (outB - bb) * k);
    }
    return [outR, outG, outB];
  }

  const b0 = br / 255;
  const b1 = bg / 255;
  const b2 = bb / 255;
  const t0 = tr / 255;
  const t1 = tg / 255;
  const t2 = tb / 255;

  const m0 = blendChannel(b0, t0, mode);
  const m1 = blendChannel(b1, t1, mode);
  const m2 = blendChannel(b2, t2, mode);

  outR = Math.round(clamp01(b0 + (m0 - b0) * k) * 255);
  outG = Math.round(clamp01(b1 + (m1 - b1) * k) * 255);
  outB = Math.round(clamp01(b2 + (m2 - b2) * k) * 255);
  return [outR, outG, outB];
}

export function blendHexColors(
  baseHex: string,
  topHex: string,
  mode: ElementBlendMode,
  strength: number,
): string {
  const [br, bg, bb] = hexToRgbTuple(baseHex);
  const [tr, tg, tb] = hexToRgbTuple(topHex);
  const [r, g, b] = blendRgbWithMode(br, bg, bb, tr, tg, tb, mode, strength);
  return rgbTupleToHex(r, g, b);
}

export function adjustRgbHsl(
  r: number,
  g: number,
  b: number,
  hueShiftDeg: number,
  saturation: number,
  brightness: number,
): [number, number, number] {
  const [h, s, l] = rgbToHsl(r, g, b);
  const nextH = (h + hueShiftDeg / 360) % 1;
  const nextS = clamp01(s * saturation);
  // Apply brightness smoothly without clipping gradients abruptly
  const nextL =
    brightness >= 1
      ? clamp01(l + (1 - l) * (brightness - 1) * 0.65)
      : clamp01(l * brightness);
  return hslToRgb(nextH, nextS, nextL);
}

/**
 * Pure pixel buffer blend (Node-testable). Preserves exact alpha channel and smooth gradients.
 */
export function applyColorBlendToRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  blend: BaseColorBlendSettings,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const [ar, ag, ab] = hexToRgbTuple(blend.colorA);
  const [br, bg, bb] = hexToRgbTuple(blend.colorB);
  const rad = (blend.angle * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const hasHsl =
    Math.abs(blend.hueShift) > 0.01 ||
    Math.abs(blend.saturation - 1) > 0.005 ||
    Math.abs(blend.brightness - 1) > 0.005;
  const wDen = Math.max(1, width - 1);
  const hDen = Math.max(1, height - 1);
  const strength = clamp01(blend.strength);

  for (let y = 0; y < height; y++) {
    const ny = y / hDen - 0.5;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = rgba[idx + 3];
      if (a === 0) {
        out[idx] = rgba[idx];
        out[idx + 1] = rgba[idx + 1];
        out[idx + 2] = rgba[idx + 2];
        out[idx + 3] = 0;
        continue;
      }

      let r = rgba[idx];
      let g = rgba[idx + 1];
      let b = rgba[idx + 2];

      if (hasHsl) {
        [r, g, b] = adjustRgbHsl(
          r,
          g,
          b,
          blend.hueShift,
          blend.saturation,
          blend.brightness,
        );
      }

      if (strength > 0) {
        let tr = ar;
        let tg = ag;
        let tb = ab;
        if (blend.useGradient) {
          const nx = x / wDen - 0.5;
          // Normalize projection onto [-0.5, 0.5] then map to [0, 1]
          const span = Math.abs(cosA) + Math.abs(sinA) || 1;
          const t = clamp01(0.5 + (nx * cosA + ny * sinA) / span);
          tr = ar + (br - ar) * t;
          tg = ag + (bg - ag) * t;
          tb = ab + (bb - ab) * t;
        }
        [r, g, b] = blendRgbWithMode(r, g, b, tr, tg, tb, blend.mode, strength);
      }

      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = a;
    }
  }
  return out;
}

const blendedUrlCache = new Map<string, string>();
const BLEND_CACHE_MAX = 24;

function makeBlendCacheKey(dataUrl: string, blend: BaseColorBlendSettings): string {
  return `${dataUrl.slice(0, 64)}:${dataUrl.length}|${blend.mode}|${blend.strength.toFixed(3)}|${blend.useGradient ? 1 : 0}|${blend.colorA}|${blend.colorB}|${Math.round(blend.angle)}|${Math.round(blend.hueShift)}|${blend.saturation.toFixed(2)}|${blend.brightness.toFixed(2)}`;
}

/**
 * Non-destructively blends an image data URL on an offscreen canvas and returns
 * a cached PNG data URL. Never mutates the original source asset.
 */
export function blendDataUrlWithSettings(
  dataUrl: string,
  blend: BaseColorBlendSettings,
  maxDim = 768,
): Promise<string> {
  if (!blend.enabled || typeof document === 'undefined' || !dataUrl) {
    return Promise.resolve(dataUrl);
  }
  const key = makeBlendCacheKey(dataUrl, blend);
  const cached = blendedUrlCache.get(key);
  if (cached) return Promise.resolve(cached);

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 1;
        const natH = img.naturalHeight || 1;
        const scale = Math.min(1, maxDim / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const blended = applyColorBlendToRgba(imgData.data, w, h, blend);
        const outData = new ImageData(
          new Uint8ClampedArray(blended),
          w,
          h,
        );
        ctx.putImageData(outData, 0, 0);
        const resultUrl = canvas.toDataURL('image/png');
        if (blendedUrlCache.size >= BLEND_CACHE_MAX) {
          const oldest = blendedUrlCache.keys().next().value;
          if (oldest) blendedUrlCache.delete(oldest);
        }
        blendedUrlCache.set(key, resultUrl);
        resolve(resultUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Generates a crisp angled 2-color gradient CanvasTexture for individual 3D elements.
 * Supports optional blend mode + strength mixing the element's base color with the gradient end.
 */
export function createElementGradientTexture(
  startHex: string,
  endHex: string,
  angleDeg = 135,
  blendMode: ElementBlendMode = 'normal',
  blendStrength = 1,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const half = size * 0.72;
  const x0 = cx - Math.cos(rad) * half;
  const y0 = cy - Math.sin(rad) * half;
  const x1 = cx + Math.cos(rad) * half;
  const y1 = cy + Math.sin(rad) * half;

  const mixedEnd =
    blendMode === 'normal' && blendStrength >= 0.99
      ? endHex
      : blendHexColors(startHex, endHex, blendMode, blendStrength);

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, startHex);
  grad.addColorStop(1, mixedEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function getElementSwatchBackground(opts: {
  color: string;
  gradientEnabled?: boolean;
  gradientEndColor?: string;
  gradientAngle?: number;
  blendMode?: ElementBlendMode;
  blendStrength?: number;
}): string {
  if (opts.gradientEnabled && opts.gradientEndColor) {
    const endHex =
      (opts.blendMode ?? 'normal') === 'normal' && (opts.blendStrength ?? 1) >= 0.99
        ? opts.gradientEndColor
        : blendHexColors(
            opts.color,
            opts.gradientEndColor,
            opts.blendMode ?? 'normal',
            opts.blendStrength ?? 1,
          );
    return `linear-gradient(${opts.gradientAngle ?? 135}deg, ${opts.color}, ${endHex})`;
  }
  return opts.color;
}
