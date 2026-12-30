import type { Ai3dLayerRole, Ai3dLayerSpec, Ai3dStylePreset } from '../types/studio';
import { sanitizeSvgSource } from './svgSanitizer';

export const AI_3D_STYLE_PRESETS: Ai3dStylePreset[] = [
  'pro-glossy',
  'soft-clay',
  'metallic',
  'frosted-glass',
];

export const AI_3D_LAYER_ROLES: Ai3dLayerRole[] = [
  'body',
  'bezel',
  'dial',
  'accent',
  'detail',
  'cutout-frame',
];

export interface Ai3dReconstructSpec {
  title: string;
  notes: string;
  viewBox: string;
  combinedSvg: string;
  layers: Ai3dLayerSpec[];
}

export interface SanitizedAi3dResult {
  valid: boolean;
  spec?: Ai3dReconstructSpec;
  error?: string;
}

const HEX_COLOR_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const SAFE_PATH_D_RE = /^[0-9eE+\-.,\sMmLlHhVvCcSsQqTtAaZz]+$/;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function normalizeHex(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const trimmed = input.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match) return fallback;
  const hex = match[1].toLowerCase();
  if (hex.length === 3) {
    const [r, g, b] = hex;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return `#${hex}`;
}

function normalizeOptionalHex(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined;
  const trimmed = input.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match) return undefined;
  const hex = match[1].toLowerCase();
  if (hex.length === 3) {
    const [r, g, b] = hex;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return `#${hex}`;
}

function sanitizeLabel(input: unknown, fallback: string, maxLen = 48): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input
    .replace(/[<>"'&]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function normalizeAi3dStylePreset(input: unknown): Ai3dStylePreset {
  if (
    typeof input === 'string' &&
    AI_3D_STYLE_PRESETS.includes(input as Ai3dStylePreset)
  ) {
    return input as Ai3dStylePreset;
  }
  return 'pro-glossy';
}

function getStyleDefaults(style: Ai3dStylePreset): {
  roughness: number;
  metalness: number;
  clearcoat: number;
  puffAmount: number;
} {
  switch (style) {
    case 'soft-clay':
      return { roughness: 0.68, metalness: 0.0, clearcoat: 0.08, puffAmount: 0.85 };
    case 'metallic':
      return { roughness: 0.22, metalness: 0.88, clearcoat: 0.45, puffAmount: 0.52 };
    case 'frosted-glass':
      return { roughness: 0.26, metalness: 0.08, clearcoat: 0.72, puffAmount: 0.72 };
    case 'pro-glossy':
    default:
      return { roughness: 0.28, metalness: 0.08, clearcoat: 0.62, puffAmount: 0.68 };
  }
}

export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildCombinedSvgFromLayers(
  layers: Ai3dLayerSpec[],
  viewBox = '0 0 512 512',
): string {
  const sorted = [...layers].sort((a, b) => a.zOffset - b.zOffset);
  const defs: string[] = [];
  const paths: string[] = [];

  sorted.forEach((layer, idx) => {
    const gradId = `ai-grad-${idx}`;
    let fillAttr = escapeXmlAttr(layer.fill);
    if (layer.gradientEnd && layer.gradientEnd !== layer.fill) {
      defs.push(
        `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${escapeXmlAttr(layer.fill)}"/><stop offset="100%" stop-color="${escapeXmlAttr(layer.gradientEnd)}"/></linearGradient>`,
      );
      fillAttr = `url(#${gradId})`;
    }
    paths.push(
      `<path id="layer-${idx}" data-name="${escapeXmlAttr(layer.name)}" d="${escapeXmlAttr(layer.svgPathD)}" fill="${fillAttr}" fill-rule="evenodd"/>`,
    );
  });

  const defsBlock = defs.length > 0 ? `<defs>${defs.join('')}</defs>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${escapeXmlAttr(viewBox)}" width="512" height="512">${defsBlock}${paths.join('')}</svg>`;
}

export function buildSingleLayerSvg(
  layer: Pick<Ai3dLayerSpec, 'svgPathD' | 'fill'>,
  viewBox = '0 0 512 512',
): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${escapeXmlAttr(viewBox)}" width="512" height="512"><path d="${escapeXmlAttr(layer.svgPathD)}" fill="${escapeXmlAttr(layer.fill)}" fill-rule="evenodd"/></svg>`;
}

/**
 * Validates and clamps a raw JSON payload produced by Gemini AI 3D reconstruction.
 * Rejects unsafe SVG path commands, non-hex colors, empty outputs, and out-of-range dimensions.
 */
export function sanitizeAi3dReconstructResponse(
  raw: unknown,
  stylePreset: Ai3dStylePreset = 'pro-glossy',
): SanitizedAi3dResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'AI returned an invalid 3D specification.' };
  }

  const candidate = raw as {
    title?: unknown;
    notes?: unknown;
    viewBox?: unknown;
    layers?: unknown;
  };

  if (!Array.isArray(candidate.layers) || candidate.layers.length === 0) {
    return {
      valid: false,
      error: 'AI response contained no 3D geometry layers.',
    };
  }

  const viewBox = '0 0 512 512';
  const styleDef = getStyleDefaults(stylePreset);
  const validLayers: Ai3dLayerSpec[] = [];

  for (let i = 0; i < Math.min(candidate.layers.length, 10); i++) {
    const rawLayer = candidate.layers[i];
    if (!rawLayer || typeof rawLayer !== 'object') continue;
    const item = rawLayer as Record<string, unknown>;

    const rawD = typeof item.svgPathD === 'string' ? item.svgPathD.trim() : '';
    if (
      !rawD ||
      rawD.length > 24000 ||
      !/[Mm]/.test(rawD) ||
      !SAFE_PATH_D_RE.test(rawD)
    ) {
      continue;
    }

    const fill = normalizeHex(item.fill, '#22d3ee');
    const gradientEnd = normalizeOptionalHex(item.gradientEnd);
    const wrappedCheck = sanitizeSvgSource(
      buildSingleLayerSvg({ svgPathD: rawD, fill }, viewBox),
    );
    if (!wrappedCheck.valid) continue;

    const rawRole = typeof item.role === 'string' ? item.role.trim() : 'body';
    const role: Ai3dLayerRole = AI_3D_LAYER_ROLES.includes(rawRole as Ai3dLayerRole)
      ? (rawRole as Ai3dLayerRole)
      : 'body';

    const depth = Number(clamp(item.depth, 0.8, 18, role === 'body' ? 8.5 : 3.2).toFixed(2));
    const maxBevel = Math.min(3.2, depth * 0.44);
    const bevelSize = Number(clamp(item.bevelSize, 0.15, Math.min(2.8, maxBevel + 0.4), 0.95).toFixed(2));
    const bevelThickness = Number(clamp(item.bevelThickness, 0.15, maxBevel, Math.min(1.1, maxBevel)).toFixed(2));

    validLayers.push({
      id: `ai-layer-${validLayers.length + 1}`,
      name: sanitizeLabel(item.name, `Part ${validLayers.length + 1}`),
      svgPathD: rawD,
      fill,
      gradientEnd: gradientEnd && gradientEnd !== fill ? gradientEnd : undefined,
      zOffset: Number(clamp(item.zOffset, -12, 20, validLayers.length * 1.4).toFixed(2)),
      depth,
      bevelSize,
      bevelThickness,
      puffAmount: Number(clamp(item.puffAmount, 0, 1, styleDef.puffAmount).toFixed(2)),
      roughness: Number(clamp(item.roughness, 0.06, 0.98, styleDef.roughness).toFixed(2)),
      metalness: Number(clamp(item.metalness, 0, 1, styleDef.metalness).toFixed(2)),
      clearcoat: Number(clamp(item.clearcoat, 0, 1, styleDef.clearcoat).toFixed(2)),
      role,
    });
  }

  if (validLayers.length === 0) {
    return {
      valid: false,
      error: 'AI returned no safe, valid SVG 3D layers.',
    };
  }

  const combinedSvg = buildCombinedSvgFromLayers(validLayers, viewBox);
  const verifiedCombined = sanitizeSvgSource(combinedSvg);
  if (!verifiedCombined.valid) {
    return {
      valid: false,
      error: verifiedCombined.error ?? 'Combined AI 3D SVG failed validation.',
    };
  }

  return {
    valid: true,
    spec: {
      title: sanitizeLabel(candidate.title, 'AI Pro 3D Icon', 64),
      notes: sanitizeLabel(
        candidate.notes,
        `Reconstructed ${validLayers.length} straightened multi-layer 3D part(s).`,
        240,
      ),
      viewBox,
      combinedSvg: verifiedCombined.sanitizedSvg,
      layers: validLayers,
    },
  };
}
