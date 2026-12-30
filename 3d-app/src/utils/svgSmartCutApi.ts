import { parseSvgPathToSubpaths } from './svgCornerApi';
import { sanitizeSvgSource } from './svgSanitizer';

export interface SmartCutSvgStats {
  backgroundLayersRemoved: number;
  microShardsRemoved: number;
  elementsKept: number;
}

export interface SmartCutSvgResult {
  cutSvg: string;
  stats: SmartCutSvgStats;
}

interface ParsedColor {
  r: number;
  g: number;
  b: number;
  isLightBackdrop: boolean;
}

function parseColorAttr(raw: string | null): ParsedColor | null {
  if (!raw) return null;
  const c = raw.trim().toLowerCase();
  if (c === 'none' || c === 'transparent') return null;

  if (c === 'white') return { r: 255, g: 255, b: 255, isLightBackdrop: true };
  if (c === 'black') return { r: 0, g: 0, b: 0, isLightBackdrop: false };

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return { r, g, b, isLightBackdrop: luma >= 220 && chroma <= 28 };
  }

  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return { r, g, b, isLightBackdrop: luma >= 220 && chroma <= 28 };
  }

  return { r: 128, g: 128, b: 128, isLightBackdrop: false };
}

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function getStyleProp(tag: string, prop: string): string | null {
  const style = getAttr(tag, 'style');
  if (!style) return null;
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
  const m = re.exec(style);
  return m ? m[1].trim() : null;
}

function polygonAreaAbs(pts: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) * 0.5;
}

function pointsBounds(pts: { x: number; y: number }[]) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Strips full-canvas background plates (<rect> or outer near-white <path>/<polygon>)
 * and tiny floating trace confetti shards from uploaded/auto-traced SVGs.
 */
export function smartCutSvgBackgroundAndShards(
  rawSvg: string,
): SmartCutSvgResult {
  const sanitized = sanitizeSvgSource(rawSvg);
  if (!sanitized.valid) {
    throw new Error(sanitized.error ?? 'Invalid SVG source.');
  }

  const svg = sanitized.sanitizedSvg;
  const vbMatch = /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(svg);
  let vbW = sanitized.width || 200;
  let vbH = sanitized.height || 200;
  if (vbMatch) {
    const nums = (vbMatch[1] ?? vbMatch[2] ?? '')
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter(Number.isFinite);
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
      vbW = nums[2];
      vbH = nums[3];
    }
  }
  const canvasArea = Math.max(1, vbW * vbH);

  let backgroundLayersRemoved = 0;
  let microShardsRemoved = 0;
  let elementsKept = 0;

  // Inspect shape elements: <rect .../>, <path .../>, <polygon .../>
  const shapeRe = /<(rect|path|polygon)\b([^>]*?)\/?>/gi;
  const cutSvg = svg.replace(shapeRe, (fullMatch, tagNameRaw: string) => {
    const tagName = tagNameRaw.toLowerCase();
    const fillStr = getStyleProp(fullMatch, 'fill') ?? getAttr(fullMatch, 'fill');
    const fillInfo = parseColorAttr(fillStr);
    const strokeStr =
      getStyleProp(fullMatch, 'stroke') ?? getAttr(fullMatch, 'stroke');
    const hasVisibleStroke =
      strokeStr !== null &&
      strokeStr.toLowerCase() !== 'none' &&
      strokeStr.toLowerCase() !== 'transparent';

    if (tagName === 'rect') {
      const rw = Number(getAttr(fullMatch, 'width') ?? 0);
      const rh = Number(getAttr(fullMatch, 'height') ?? 0);
      const widthRatio = rw / vbW;
      const heightRatio = rh / vbH;
      const isFullBleed = widthRatio >= 0.85 && heightRatio >= 0.85;
      if (
        isFullBleed &&
        (!hasVisibleStroke || fillInfo?.isLightBackdrop) &&
        (fillInfo === null || fillInfo.isLightBackdrop || widthRatio >= 0.96)
      ) {
        backgroundLayersRemoved++;
        return '';
      }
      elementsKept++;
      return fullMatch;
    }

    if (tagName === 'path') {
      const d = getAttr(fullMatch, 'd') ?? '';
      if (!d.trim()) return '';
      const subpaths = parseSvgPathToSubpaths(d, 8);
      if (subpaths.length === 0) {
        elementsKept++;
        return fullMatch;
      }

      let totalArea = 0;
      let maxSubArea = 0;
      const allPts: { x: number; y: number }[] = [];
      for (const sp of subpaths) {
        const area = polygonAreaAbs(sp.points);
        totalArea += area;
        if (area > maxSubArea) maxSubArea = area;
        for (const pt of sp.points) allPts.push(pt);
      }
      const b = pointsBounds(allPts);
      const wRatio = b.width / vbW;
      const hRatio = b.height / vbH;
      const outerBoxFillRatio = maxSubArea / Math.max(1, b.width * b.height);

      // Remove full-bleed white/backdrop plate paths (with or without inner cutout hole)
      if (
        wRatio >= 0.86 &&
        hRatio >= 0.86 &&
        (fillInfo?.isLightBackdrop ||
          (subpaths.length === 1 && outerBoxFillRatio >= 0.9 && !hasVisibleStroke))
      ) {
        backgroundLayersRemoved++;
        return '';
      }

      // Strip microscopic confetti trace shards (< 0.08% of canvas)
      if (!hasVisibleStroke && totalArea < canvasArea * 0.0008 && allPts.length > 0) {
        microShardsRemoved++;
        return '';
      }

      elementsKept++;
      return fullMatch;
    }

    if (tagName === 'polygon') {
      const ptsAttr = getAttr(fullMatch, 'points') ?? '';
      const nums = ptsAttr
        .trim()
        .split(/[\s,]+/)
        .map(Number)
        .filter(Number.isFinite);
      const pts: { x: number; y: number }[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pts.push({ x: nums[i], y: nums[i + 1] });
      }
      if (pts.length >= 3) {
        const b = pointsBounds(pts);
        const area = polygonAreaAbs(pts);
        if (
          b.width / vbW >= 0.86 &&
          b.height / vbH >= 0.86 &&
          fillInfo?.isLightBackdrop
        ) {
          backgroundLayersRemoved++;
          return '';
        }
        if (!hasVisibleStroke && area < canvasArea * 0.0008) {
          microShardsRemoved++;
          return '';
        }
      }
      elementsKept++;
      return fullMatch;
    }

    elementsKept++;
    return fullMatch;
  });

  // Ensure we didn't accidentally strip the entire artwork
  const verified = sanitizeSvgSource(cutSvg);
  if (!verified.valid) {
    return {
      cutSvg: svg,
      stats: {
        backgroundLayersRemoved: 0,
        microShardsRemoved: 0,
        elementsKept,
      },
    };
  }

  return {
    cutSvg: verified.sanitizedSvg,
    stats: {
      backgroundLayersRemoved,
      microShardsRemoved,
      elementsKept,
    },
  };
}
