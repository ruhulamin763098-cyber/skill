import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import type { SvgDiagnostic, SvgMetadata, SvgShapeSummary } from '../types/studio';
import { sanitizeSvgSource } from '../utils/svgSanitizer';

export interface ParsedSvgShapeEntry {
  id: string;
  index: number;
  color: string;
  opacity: number;
  shapes: THREE.Shape[];
  isStrokeGeometry: boolean;
  strokeGeometries: THREE.BufferGeometry[];
  hasFill: boolean;
  hasStroke: boolean;
  isOpenPath: boolean;
  holeCount: number;
  subPathCount: number;
}

export interface ParsedSvgResult {
  valid: boolean;
  sanitizedSvg: string;
  metadata: SvgMetadata;
  entries: ParsedSvgShapeEntry[];
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
    centerX: number;
    centerY: number;
  };
  error?: string;
}

/**
 * Flips a Curve<Vector2> vertically around y=0 while preserving exact analytical Bezier/Ellipse curves.
 */
function flipCurveVertically(curve: THREE.Curve<THREE.Vector2>): THREE.Curve<THREE.Vector2> {
  if (curve instanceof THREE.LineCurve) {
    return new THREE.LineCurve(
      new THREE.Vector2(curve.v1.x, -curve.v1.y),
      new THREE.Vector2(curve.v2.x, -curve.v2.y),
    );
  }
  if (curve instanceof THREE.QuadraticBezierCurve) {
    return new THREE.QuadraticBezierCurve(
      new THREE.Vector2(curve.v0.x, -curve.v0.y),
      new THREE.Vector2(curve.v1.x, -curve.v1.y),
      new THREE.Vector2(curve.v2.x, -curve.v2.y),
    );
  }
  if (curve instanceof THREE.CubicBezierCurve) {
    return new THREE.CubicBezierCurve(
      new THREE.Vector2(curve.v0.x, -curve.v0.y),
      new THREE.Vector2(curve.v1.x, -curve.v1.y),
      new THREE.Vector2(curve.v2.x, -curve.v2.y),
      new THREE.Vector2(curve.v3.x, -curve.v3.y),
    );
  }
  if (curve instanceof THREE.EllipseCurve) {
    return new THREE.EllipseCurve(
      curve.aX,
      -curve.aY,
      curve.xRadius,
      curve.yRadius,
      -curve.aStartAngle,
      -curve.aEndAngle,
      !curve.aClockwise,
      -curve.aRotation,
    );
  }
  if (curve instanceof THREE.SplineCurve) {
    return new THREE.SplineCurve(
      curve.points.map((p) => new THREE.Vector2(p.x, -p.y)),
    );
  }
  // Fallback: sample unknown curve types cleanly
  const pts = curve.getPoints(24).map((p) => new THREE.Vector2(p.x, -p.y));
  return new THREE.SplineCurve(pts);
}

/**
 * Flips a Shape and its holes vertically around y=0 so SVG Y-down maps to 3D Y-up
 * without prematurely flattening smooth Bezier curves into low-res polylines.
 */
function flipShapeVertically(shape: THREE.Shape): THREE.Shape {
  const flipped = new THREE.Shape();
  if (shape.curves.length > 0) {
    for (const c of shape.curves) {
      flipped.curves.push(flipCurveVertically(c));
    }
    flipped.autoClose = shape.autoClose;
  } else {
    const pts = shape.getPoints(24).map((p) => new THREE.Vector2(p.x, -p.y));
    flipped.setFromPoints(pts);
  }

  for (const hole of shape.holes) {
    const flippedHole = new THREE.Path();
    if (hole.curves.length > 0) {
      for (const hc of hole.curves) {
        flippedHole.curves.push(flipCurveVertically(hc));
      }
      flippedHole.autoClose = hole.autoClose;
    } else {
      const holePts = hole
        .getPoints(24)
        .map((p) => new THREE.Vector2(p.x, -p.y));
      flippedHole.setFromPoints(holePts);
    }
    flipped.holes.push(flippedHole);
  }
  return flipped;
}

function colorToHex(color: THREE.Color | undefined, fallback = '#22d3ee'): string {
  if (!color) return fallback;
  return `#${color.getHexString()}`;
}

export function parseSvgToVectorEntries(rawSvg: string): ParsedSvgResult {
  const sanitized = sanitizeSvgSource(rawSvg);
  if (!sanitized.valid) {
    return {
      valid: false,
      sanitizedSvg: '',
      metadata: {
        width: 0,
        height: 0,
        viewBox: null,
        pathCount: 0,
        shapeCount: 0,
        holeCount: 0,
        strokeOnlyCount: 0,
        openPathCount: 0,
        diagnostics: sanitized.diagnostics,
        shapes: [],
      },
      entries: [],
      bounds: {
        minX: 0,
        minY: 0,
        maxX: 0,
        maxY: 0,
        width: 0,
        height: 0,
        centerX: 0,
        centerY: 0,
      },
      error: sanitized.error ?? 'Failed to parse SVG.',
    };
  }

  const loader = new SVGLoader();
  let svgData: ReturnType<SVGLoader['parse']>;
  try {
    svgData = loader.parse(sanitized.sanitizedSvg);
  } catch (err) {
    return {
      valid: false,
      sanitizedSvg: sanitized.sanitizedSvg,
      metadata: {
        width: sanitized.width,
        height: sanitized.height,
        viewBox: sanitized.viewBox,
        pathCount: 0,
        shapeCount: 0,
        holeCount: 0,
        strokeOnlyCount: 0,
        openPathCount: 0,
        diagnostics: sanitized.diagnostics,
        shapes: [],
      },
      entries: [],
      bounds: {
        minX: 0,
        minY: 0,
        maxX: 0,
        maxY: 0,
        width: 0,
        height: 0,
        centerX: 0,
        centerY: 0,
      },
      error: err instanceof Error ? err.message : 'SVGLoader failed to parse paths.',
    };
  }

  const diagnostics: SvgDiagnostic[] = [...sanitized.diagnostics];
  const entries: ParsedSvgShapeEntry[] = [];
  const shapeSummaries: SvgShapeSummary[] = [];

  let totalShapeCount = 0;
  let totalHoleCount = 0;
  let strokeOnlyCount = 0;
  let openPathCount = 0;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const trackPoints = (pts: THREE.Vector2[]) => {
    for (const pt of pts) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  };

  svgData.paths.forEach((path, pathIdx) => {
    const style = (path.userData?.style ?? {}) as {
      fill?: string;
      stroke?: string;
      fillOpacity?: number;
      strokeOpacity?: number;
      strokeWidth?: number;
      strokeLineJoin?: string;
      strokeLineCap?: string;
      strokeMiterLimit?: number;
    };
    const fill = style.fill;
    const stroke = style.stroke;
    const fillOpacity =
      typeof style.fillOpacity === 'number' ? style.fillOpacity : 1;
    const strokeOpacity =
      typeof style.strokeOpacity === 'number' ? style.strokeOpacity : 1;

    const hasFill = fill !== undefined && fill !== 'none' && fillOpacity > 0;
    const hasStroke =
      stroke !== undefined && stroke !== 'none' && strokeOpacity > 0;

    // Detect open subpaths
    let pathIsOpen = false;
    for (const sp of path.subPaths) {
      const pts = sp.getPoints();
      if (pts.length >= 2) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first.distanceTo(last) > 0.5) {
          pathIsOpen = true;
        }
      }
    }
    if (pathIsOpen) {
      openPathCount += 1;
    }

    // 1. Filled Shapes (closed paths extruded in 3D)
    if (hasFill) {
      const createdShapes = path.toShapes();
      const flippedShapes = createdShapes
        .filter((s) => s.getPoints(4).length >= 3)
        .map((s) => {
          const f = flipShapeVertically(s);
          trackPoints(f.getPoints(16));
          return f;
        });

      if (flippedShapes.length > 0) {
        const holeCount = flippedShapes.reduce(
          (acc, s) => acc + s.holes.length,
          0,
        );
        totalShapeCount += flippedShapes.length;
        totalHoleCount += holeCount;

        const hex = colorToHex(path.color, '#22d3ee');
        const id = `shape-${pathIdx}`;
        entries.push({
          id,
          index: pathIdx,
          color: hex,
          opacity: fillOpacity,
          shapes: flippedShapes,
          isStrokeGeometry: false,
          strokeGeometries: [],
          hasFill: true,
          hasStroke,
          isOpenPath: pathIsOpen,
          holeCount,
          subPathCount: path.subPaths.length,
        });

        shapeSummaries.push({
          id,
          index: pathIdx,
          color: hex,
          hasFill: true,
          hasStroke,
          isOpenPath: pathIsOpen,
          convertedFromStroke: false,
          holeCount,
          subPathCount: path.subPaths.length,
        });
      }
    }

    // 2. Stroke-only paths (converted to ribbon/extrudable thickness via pointsToStroke)
    if (!hasFill && hasStroke) {
      strokeOnlyCount += 1;
      const strokeWidth = Math.max(
        1,
        typeof style.strokeWidth === 'number' ? style.strokeWidth : 2,
      );
      const strokeStyle = SVGLoader.getStrokeStyle(
        strokeWidth,
        typeof stroke === 'string' ? stroke : '#22d3ee',
        style.strokeLineJoin ?? 'round',
        style.strokeLineCap ?? 'round',
        typeof style.strokeMiterLimit === 'number'
          ? style.strokeMiterLimit
          : 4,
      );

      const strokeShapes: THREE.Shape[] = [];
      const fallbackGeos: THREE.BufferGeometry[] = [];

      for (const subPath of path.subPaths) {
        const pts = subPath.getPoints(48);
        if (pts.length < 2) continue;
        // Flip Y for 3D space before generating stroke
        const flippedPts = pts.map((p) => new THREE.Vector2(p.x, -p.y));
        trackPoints(flippedPts);

        // Build clean offset ribbon polygons or fallback to SVGLoader.pointsToStroke
        const geo = SVGLoader.pointsToStroke(flippedPts, strokeStyle);
        if (geo && geo.getAttribute('position')?.count > 0) {
          fallbackGeos.push(geo);
        }
      }

      if (fallbackGeos.length > 0 || strokeShapes.length > 0) {
        totalShapeCount += Math.max(1, fallbackGeos.length);
        const strokeColor =
          typeof stroke === 'string' && stroke.startsWith('#')
            ? stroke.toLowerCase()
            : '#22d3ee';
        const id = `stroke-${pathIdx}`;
        entries.push({
          id,
          index: pathIdx,
          color: strokeColor,
          opacity: strokeOpacity,
          shapes: strokeShapes,
          isStrokeGeometry: true,
          strokeGeometries: fallbackGeos,
          hasFill: false,
          hasStroke: true,
          isOpenPath: pathIsOpen,
          holeCount: 0,
          subPathCount: path.subPaths.length,
        });

        shapeSummaries.push({
          id,
          index: pathIdx,
          color: strokeColor,
          hasFill: false,
          hasStroke: true,
          isOpenPath: pathIsOpen,
          convertedFromStroke: true,
          holeCount: 0,
          subPathCount: path.subPaths.length,
        });
      }
    }
  });

  if (strokeOnlyCount > 0) {
    diagnostics.push({
      severity: 'info',
      code: 'STROKE_ONLY_CONVERTED',
      message: `${strokeOnlyCount} stroke-only path(s) converted to 3D ribbon geometry. For beveled solid extrusions, convert strokes to outlines ("Expand / Stroke to Path") in your vector editor.`,
    });
  }

  if (openPathCount > 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'OPEN_PATHS_DETECTED',
      message: `${openPathCount} open path(s) detected. Filled open paths are auto-closed across endpoints during extrusion.`,
    });
  }

  if (entries.length === 0) {
    diagnostics.push({
      severity: 'error',
      code: 'NO_EXTRUDABLE_PATHS',
      message:
        'No convertible vector paths were found in this SVG. Ensure the file contains <path>, <rect>, <circle>, <polygon>, or <polyline> geometry.',
    });
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = sanitized.width;
    minY = -sanitized.height;
    maxY = 0;
  }

  const width = Math.max(1e-3, maxX - minX);
  const height = Math.max(1e-3, maxY - minY);

  return {
    valid: entries.length > 0,
    sanitizedSvg: sanitized.sanitizedSvg,
    metadata: {
      width: sanitized.width,
      height: sanitized.height,
      viewBox: sanitized.viewBox,
      pathCount: svgData.paths.length,
      shapeCount: totalShapeCount,
      holeCount: totalHoleCount,
      strokeOnlyCount,
      openPathCount,
      diagnostics,
      shapes: shapeSummaries,
    },
    entries,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width,
      height,
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
    },
    error:
      entries.length === 0
        ? 'No extrudable vector shapes found in SVG.'
        : undefined,
  };
}
