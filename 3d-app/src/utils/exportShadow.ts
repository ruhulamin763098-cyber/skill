export type ExportShadowMode = 'floor' | 'drop' | 'both';

export interface ExportShadowOptions {
  includeShadow: boolean;
  shadowIntensity: number; // 0..1
  shadowMode: ExportShadowMode;
}

export const DEFAULT_EXPORT_SHADOW_OPTIONS: ExportShadowOptions = {
  includeShadow: false,
  shadowIntensity: 0.35,
  shadowMode: 'floor',
};

/**
 * Clamp and normalize user shadow export parameters.
 */
export function normalizeExportShadowOptions(
  input?: Partial<ExportShadowOptions>,
): ExportShadowOptions {
  const rawIntensity =
    typeof input?.shadowIntensity === 'number' &&
    Number.isFinite(input.shadowIntensity)
      ? input.shadowIntensity
      : DEFAULT_EXPORT_SHADOW_OPTIONS.shadowIntensity;
  const shadowMode: ExportShadowMode =
    input?.shadowMode === 'drop' || input?.shadowMode === 'both'
      ? input.shadowMode
      : 'floor';
  return {
    includeShadow:
      input?.includeShadow ?? DEFAULT_EXPORT_SHADOW_OPTIONS.includeShadow,
    shadowIntensity: Math.max(0, Math.min(1, rawIntensity)),
    shadowMode,
  };
}

/**
 * Derive a subtle directional drop-shadow offset and blur radius proportional
 * to the exported image dimensions and the active 3D key light position.
 */
export function computeDropShadowParams(
  width: number,
  height: number,
  keyLightPos: readonly [number, number, number],
  shadowIntensity: number,
): { offsetX: number; offsetY: number; blurPx: number; alpha: number } {
  const safeW = Math.max(64, width);
  const safeH = Math.max(64, height);
  const ref = Math.min(safeW, safeH);
  const intensity = Math.max(0, Math.min(1, shadowIntensity));

  // Push shadow slightly opposite to the key light's horizontal angle
  const lx = keyLightPos[0];
  const ly = Math.max(12, keyLightPos[1]);
  const dirX = Math.max(-1, Math.min(1, -lx / Math.max(25, Math.abs(lx) + ly * 0.6)));
  const offsetX = dirX * ref * 0.015;
  const offsetY = ref * 0.018;
  const blurPx = Math.max(10, Math.round(ref * (0.042 + intensity * 0.032)));
  const alpha = Math.min(0.28, 0.03 + intensity * 0.17);

  return {
    offsetX: Number(offsetX.toFixed(2)),
    offsetY: Number(offsetY.toFixed(2)),
    blurPx,
    alpha: Number(alpha.toFixed(3)),
  };
}

/**
 * Compute world-space position and footprint scale for the grounded contact
 * shadow plane underneath an exported 3D object or scene bounding box.
 */
export function computeGroundShadowPlacement(
  minY: number,
  centerX: number,
  centerZ: number,
  sizeX: number,
  sizeZ: number,
  keyLightPos: readonly [number, number, number],
  floorGap = 0.08,
): {
  position: [number, number, number];
  scaleX: number;
  scaleZ: number;
} {
  const safeSizeX = Math.max(12, sizeX);
  const safeSizeZ = Math.max(12, sizeZ);
  const lx = keyLightPos[0];
  const lz = keyLightPos[2];
  const ly = Math.max(18, keyLightPos[1]);

  // Subtle shift away from the directional key light for natural grounding
  const shiftFactor = Math.min(0.18, 2.2 / ly);
  const offsetX = Math.max(-safeSizeX * 0.2, Math.min(safeSizeX * 0.2, -lx * shiftFactor));
  const offsetZ = Math.max(-safeSizeZ * 0.2, Math.min(safeSizeZ * 0.2, -lz * shiftFactor));

  return {
    position: [
      centerX + offsetX,
      minY - Math.max(0.02, floorGap),
      centerZ + offsetZ,
    ],
    scaleX: safeSizeX * 1.65,
    scaleZ: safeSizeZ * 1.65,
  };
}
