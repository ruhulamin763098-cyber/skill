export type CutoutIconStyle =
  | 'soft-3d'
  | 'flat-blend'
  | 'sculpted'
  | 'segmented-3d';

export const DEFAULT_EDGE_ROUNDNESS = 65;

export interface ImageExtrusionProfile {
  depth: number;
  bevelSize: number;
  bevelThickness: number;
  bevelSegments: number;
  curveSegments: number;
  cornerSmoothness: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Shared bevel & smoothing profile for PNG/JPG -> 3D conversion so the modal
 * turntable preview and final viewport mesh always match identically.
 * Balances visibly rounded, smooth 3D edges across all styles without ballooning.
 */
export function computeImageExtrusionProfile(options: {
  iconStyle: CutoutIconStyle;
  solidDepth?: number;
  contourSmoothness: number;
  edgeRoundness?: number;
}): ImageExtrusionProfile {
  const { iconStyle, contourSmoothness } = options;
  const roundNorm = clamp(options.edgeRoundness ?? DEFAULT_EDGE_ROUNDNESS, 0, 100) / 100;
  const baseSmooth = clamp(contourSmoothness, 0, 100);

  const isFlatBlend = iconStyle === 'flat-blend';
  const isSoft3d = iconStyle === 'soft-3d';
  const isSegmented = iconStyle === 'segmented-3d';

  const fallbackDepth = isFlatBlend
    ? 14.0
    : isSoft3d
      ? 11.0
      : isSegmented
        ? 13.0
        : 12.5;
  const rawDepth =
    options.solidDepth !== undefined
      ? isFlatBlend
        ? options.solidDepth
        : isSegmented
          ? Math.max(9.0, options.solidDepth - 0.5)
          : isSoft3d
            ? Math.max(9.5, options.solidDepth - 1.5)
            : Math.max(10.5, options.solidDepth - 1.0)
      : fallbackDepth;
  const depth = clamp(rawDepth, 6, 24);

  const rawBevelSize = isFlatBlend
    ? lerp(0.45, 2.8, roundNorm)
    : isSegmented
      ? lerp(0.55, 2.4, roundNorm)
      : isSoft3d
        ? lerp(0.6, 3.1, roundNorm)
        : lerp(0.5, 2.9, roundNorm);

  const rawBevelThickness = isFlatBlend
    ? lerp(0.7, 3.6, roundNorm)
    : isSegmented
      ? lerp(0.9, 3.3, roundNorm)
      : isSoft3d
        ? lerp(1.15, 4.4, roundNorm)
        : lerp(0.8, 3.8, roundNorm);

  // Keep bevel thickness strictly below half of body depth so rings never collide
  const maxSafeThickness = depth * (isSoft3d ? 0.48 : 0.44);
  const bevelThickness = Number(clamp(rawBevelThickness, 0.25, maxSafeThickness).toFixed(2));
  const bevelSize = Number(clamp(rawBevelSize, 0.25, 4.2).toFixed(2));
  const bevelSegments = isSegmented || roundNorm >= 0.35 ? 12 : 10;

  // Slightly lift minimum contour smoothness as edge roundness rises so corners stay clean
  const minSmoothFloor = Math.round(lerp(42, 76, roundNorm));
  const cornerSmoothness = Math.round(
    isFlatBlend || isSoft3d || isSegmented
      ? Math.max(baseSmooth, minSmoothFloor)
      : Math.max(baseSmooth, Math.round(minSmoothFloor * 0.95)),
  );

  return {
    depth: Number(depth.toFixed(2)),
    bevelSize,
    bevelThickness,
    bevelSegments,
    curveSegments: 24,
    cornerSmoothness: clamp(cornerSmoothness, 0, 100),
  };
}
