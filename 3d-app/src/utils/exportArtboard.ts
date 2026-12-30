import type { ExportResolution } from '../types/studio';

export type ExportPngDpi = 72 | 300;

export type ExportArtboardPreset =
  | 'resolution'
  | 'match-source'
  | 'square-1080'
  | 'square-2000'
  | 'square-3000'
  | 'square-4000'
  | 'square-4500'
  | 'hd-1920x1080'
  | 'uhd-3840x2160'
  | 'uhd-7680x4320';

export const ILLUSTRATOR_ARTBOARD_PRESETS: {
  id: ExportArtboardPreset;
  label: string;
  width?: number;
  height?: number;
}[] = [
  { id: 'resolution', label: 'Use Resolution Preset' },
  { id: 'match-source', label: 'Match Original Artwork Ratio' },
  { id: 'square-1080', label: '1080 × 1080 px (Square 1:1)', width: 1080, height: 1080 },
  { id: 'square-2000', label: '2000 × 2000 px (Logo Square)', width: 2000, height: 2000 },
  { id: 'square-3000', label: '3000 × 3000 px (Print Square)', width: 3000, height: 3000 },
  { id: 'square-4000', label: '4000 × 4000 px (Ultra Square)', width: 4000, height: 4000 },
  { id: 'square-4500', label: '4500 × 4500 px (Stock 4500)', width: 4500, height: 4500 },
  { id: 'hd-1920x1080', label: '1920 × 1080 px (HD 16:9)', width: 1920, height: 1080 },
  { id: 'uhd-3840x2160', label: '3840 × 2160 px (4K 16:9)', width: 3840, height: 2160 },
  { id: 'uhd-7680x4320', label: '7680 × 4320 px (8K 16:9)', width: 7680, height: 4320 },
];

const RESOLUTION_DIMENSIONS: Record<
  ExportResolution,
  { width: number; height: number }
> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '2k': { width: 2560, height: 1440 },
  '4k': { width: 3840, height: 2160 },
  '6k': { width: 5760, height: 3240 },
  '8k': { width: 7680, height: 4320 },
};

/**
 * Resolve exact integer pixel dimensions for PNG export without any secret aspect distortion
 * or downscaling. When 'match-source' is active, keeps the original artwork's exact aspect ratio
 * scaled up cleanly to a crisp high-resolution long edge (min 2048px, max 4096px).
 */
export function resolveExportArtboardDimensions(options: {
  preset?: ExportArtboardPreset;
  resolution: ExportResolution;
  sourceWidth?: number;
  sourceHeight?: number;
}): { width: number; height: number } {
  const preset = options.preset ?? 'resolution';
  const fixed = ILLUSTRATOR_ARTBOARD_PRESETS.find((p) => p.id === preset);
  if (fixed && fixed.width && fixed.height) {
    return { width: fixed.width, height: fixed.height };
  }

  if (
    preset === 'match-source' &&
    options.sourceWidth &&
    options.sourceHeight &&
    options.sourceWidth > 0 &&
    options.sourceHeight > 0
  ) {
    const ratio = options.sourceWidth / options.sourceHeight;
    const baseRes = RESOLUTION_DIMENSIONS[options.resolution];
    const targetLongEdge = Math.max(
      2048,
      Math.min(4500, Math.max(baseRes.width, options.sourceWidth, options.sourceHeight)),
    );
    if (ratio >= 1) {
      const width = Math.round(targetLongEdge);
      const height = Math.max(64, Math.round(targetLongEdge / ratio));
      return { width, height };
    }
    const height = Math.round(targetLongEdge);
    const width = Math.max(64, Math.round(targetLongEdge * ratio));
    return { width, height };
  }

  return RESOLUTION_DIMENSIONS[options.resolution];
}

/**
 * Compute the exact artboard size Adobe Illustrator will display when opening a PNG
 * with the given pixel dimensions and pHYs DPI metadata.
 */
export function computeIllustratorArtboardPts(
  widthPx: number,
  heightPx: number,
  dpi: ExportPngDpi,
): { widthPt: number; heightPt: number } {
  const scale = 72 / dpi;
  return {
    widthPt: Number((widthPx * scale).toFixed(1)),
    heightPt: Number((heightPx * scale).toFixed(1)),
  };
}

/**
 * When exporting to a narrower aspect ratio (e.g. 1:1 square artboard from a wide viewport),
 * gently expand vertical perspective FOV so the 3D artwork never clips at the left/right edges.
 */
export function computeSafeExportFov(
  baseFovDeg: number,
  viewportAspect: number,
  exportAspect: number,
): number {
  if (
    !Number.isFinite(baseFovDeg) ||
    !Number.isFinite(viewportAspect) ||
    !Number.isFinite(exportAspect) ||
    exportAspect <= 0 ||
    viewportAspect <= 0 ||
    exportAspect >= viewportAspect
  ) {
    return baseFovDeg;
  }
  const baseRad = (baseFovDeg * Math.PI) / 180;
  const newHalfTan = Math.tan(baseRad * 0.5) * (viewportAspect / exportAspect);
  const newFovDeg = (2 * Math.atan(newHalfTan) * 180) / Math.PI;
  return Math.max(baseFovDeg, Math.min(72, Number(newFovDeg.toFixed(2))));
}
