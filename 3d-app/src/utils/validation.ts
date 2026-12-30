import type {
  ExtrusionSettings,
  GeometryQuality,
  ShapeResolution,
  StudioProject,
} from '../types/studio';

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function normalizeHexColor(input: string, fallback = '#22d3ee'): string {
  const cleaned = input.trim();
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(cleaned);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const fullMatch = /^#([0-9a-fA-F]{6})$/.exec(cleaned);
  if (fullMatch) {
    return `#${fullMatch[1].toLowerCase()}`;
  }
  return fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = normalizeHexColor(hex, '#000000').slice(1);
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    clampNumber(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

export function sanitizeFileName(name: string, fallback = 'skill-itbt'): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || fallback;
}

export const QUALITY_PRESET_SEGMENTS: Record<
  GeometryQuality,
  { curveSegments: number; bevelSegments: number }
> = {
  fast: { curveSegments: 8, bevelSegments: 3 },
  balanced: { curveSegments: 20, bevelSegments: 8 },
  high: { curveSegments: 24, bevelSegments: 12 },
};

export const SHAPE_RESOLUTION_CURVE_SEGMENTS: Record<ShapeResolution, number> = {
  low: 10,
  medium: 20,
  high: 24,
};

/**
 * Ensures extrusion depth and bevel settings stay geometrically stable and within spec ranges.
 */
export function clampExtrusionSettings(
  input: ExtrusionSettings,
): ExtrusionSettings {
  const depth = clampNumber(input.depth, 0.1, 100);
  const maxSafeBevelThickness = Math.min(10, Math.max(0, depth * 0.48));
  const bevelThickness = clampNumber(
    input.bevelThickness,
    0,
    maxSafeBevelThickness,
  );
  const bevelSize = clampNumber(input.bevelSize, 0, 10);
  const bevelSegments = Math.round(clampNumber(input.bevelSegments, 0, 12));
  const curveSegments = Math.round(clampNumber(input.curveSegments, 1, 24));
  const cornerSmoothness = Math.round(
    clampNumber(input.cornerSmoothness ?? 55, 0, 100),
  );

  return {
    ...input,
    depth: Number(depth.toFixed(2)),
    bevelThickness: Number(bevelThickness.toFixed(2)),
    bevelSize: Number(bevelSize.toFixed(2)),
    bevelSegments,
    curveSegments,
    cornerSmoothness,
  };
}

export function validateSvgFileSize(
  byteLength: number,
  maxKb: number,
): { ok: boolean; warning?: string; error?: string } {
  if (byteLength <= 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }
  const kb = byteLength / 1024;
  if (kb > 25600) {
    return {
      ok: false,
      error: `Image file is too large (${kb.toFixed(0)} KB). Maximum supported size is 25 MB.`,
    };
  }
  if (kb > maxKb) {
    return {
      ok: true,
      warning: `Large image (${kb.toFixed(0)} KB exceeds ${maxKb} KB threshold). High-res textures are scaled smoothly.`,
    };
  }
  return { ok: true };
}

export function validateProjectImport(raw: unknown): raw is StudioProject {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<StudioProject>;
  return (
    typeof candidate.name === 'string' &&
    Array.isArray(candidate.objects) &&
    typeof candidate.lighting === 'object' &&
    candidate.lighting !== null &&
    typeof candidate.background === 'object' &&
    candidate.background !== null &&
    typeof candidate.camera === 'object' &&
    candidate.camera !== null
  );
}
