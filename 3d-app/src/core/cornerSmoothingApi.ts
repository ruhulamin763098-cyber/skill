import * as THREE from 'three';
import {
  Clipper,
  Clipper64,
  ClipType,
  FillRule,
  Path64,
  Paths64,
  Point64,
  PointInPolygonResult,
} from 'clipper2-js';

export interface SmoothedContourPolygon {
  contour: THREE.Vector2[];
  holes: THREE.Vector2[][];
}

export interface CornerSmoothingApiOptions {
  cornerSmoothness: number;
  bevelSize: number;
  shapeSpan: number;
  minSpacing?: number;
  preserveConcaveGaps?: boolean;
}

const CLIPPER_SCALE = 1000;

function toPath64(pts: THREE.Vector2[], wantPositiveArea: boolean): Path64 {
  const path = new Path64();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    path.push(
      new Point64(
        Math.round(p.x * CLIPPER_SCALE),
        Math.round(p.y * CLIPPER_SCALE),
      ),
    );
  }
  const stripped = Clipper.stripDuplicates(path, true);
  if (stripped.length < 3) return new Path64();
  const isPos = Clipper.isPositive(stripped);
  if (wantPositiveArea !== isPos) {
    return Clipper.reversePath(stripped);
  }
  return stripped;
}

function fromPath64(path: Path64, minSpacing = 0.04): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  const minSq = minSpacing * minSpacing;
  for (let i = 0; i < path.length; i++) {
    const v = new THREE.Vector2(
      path[i].x / CLIPPER_SCALE,
      path[i].y / CLIPPER_SCALE,
    );
    if (out.length === 0 || out[out.length - 1].distanceToSquared(v) >= minSq) {
      out.push(v);
    }
  }
  while (
    out.length > 3 &&
    out[0].distanceToSquared(out[out.length - 1]) < minSq
  ) {
    out.pop();
  }
  return out;
}

function getEdgeOutwardNormal(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
): { x: number; y: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  return len === 0 ? { x: 0, y: 0 } : { x: dy / len, y: -dx / len };
}

function stripShortEdges64(path: Path64, minLen = 25): Path64 {
  const out = new Path64();
  const minSq = minLen * minLen;
  for (let i = 0; i < path.length; i++) {
    const pt = path[i];
    if (out.length === 0) {
      out.push(pt);
    } else {
      const prev = out[out.length - 1];
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      if (dx * dx + dy * dy >= minSq) {
        out.push(pt);
      }
    }
  }
  while (out.length > 3) {
    const dx = out[0].x - out[out.length - 1].x;
    const dy = out[0].y - out[out.length - 1].y;
    if (dx * dx + dy * dy < minSq) out.pop();
    else break;
  }
  return out;
}

function offsetPathRoundRaw(
  rawPath: Path64,
  deltaScaled: number,
  arcTol: number,
): Path64 | null {
  const path = stripShortEdges64(rawPath, 25);
  const n = path.length;
  if (n < 3) return null;

  const area = Clipper.area(path);
  const absDelta = Math.abs(deltaScaled);
  // Early discard when shrinking an outer/hole deeper than half its bounding box
  if ((area < 0) !== (deltaScaled < 0)) {
    const rect = Clipper.getBounds(path);
    const minDim = absDelta * 2;
    if (minDim > rect.width || minDim > rect.height) {
      return null;
    }
  }

  const normals = new Array<{ x: number; y: number }>(n);
  for (let i = 0; i < n; i++) {
    normals[i] = getEdgeOutwardNormal(path[i], path[(i + 1) % n]);
  }

  const tol = Math.max(4, Math.min(arcTol, absDelta * 0.25));
  const cosStep = Math.max(-0.99, Math.min(0.9999, 1 - tol / absDelta));
  const stepsPer360 = Math.PI / Math.acos(cosStep);
  const stepsPerRad = stepsPer360 / (2 * Math.PI);

  const out = new Path64();
  for (let j = 0; j < n; j++) {
    const k = (j - 1 + n) % n;
    const nj = normals[j];
    const nk = normals[k];
    if ((nk.x === 0 && nk.y === 0) || (nj.x === 0 && nj.y === 0)) continue;

    const sinA = nj.y * nk.x - nk.y * nj.x;
    const cosA = Math.max(-1, Math.min(1, nj.x * nk.x + nj.y * nk.y));
    const pt = path[j];

    if (cosA > -0.99 && sinA * deltaScaled < 0) {
      // Concave turn for this offset sign: Clipper winding-reversal anchor wedge
      out.push(
        new Point64(
          Math.round(pt.x + nk.x * deltaScaled),
          Math.round(pt.y + nk.y * deltaScaled),
        ),
      );
      out.push(new Point64(pt.x, pt.y));
      out.push(
        new Point64(
          Math.round(pt.x + nj.x * deltaScaled),
          Math.round(pt.y + nj.y * deltaScaled),
        ),
      );
    } else if (cosA > 0.999) {
      const q = deltaScaled / (cosA + 1);
      out.push(
        new Point64(
          Math.round(pt.x + (nk.x + nj.x) * q),
          Math.round(pt.y + (nk.y + nj.y) * q),
        ),
      );
    } else {
      // Convex turn for this offset sign: exact circular arc around vertex
      const a0 = Math.atan2(nk.y * deltaScaled, nk.x * deltaScaled);
      const signedAngle = Math.atan2(nk.x * nj.y - nk.y * nj.x, cosA);
      const steps = Math.max(2, Math.ceil(stepsPerRad * Math.abs(signedAngle)));
      for (let s = 0; s <= steps; s++) {
        const a = a0 + (signedAngle * s) / steps;
        out.push(
          new Point64(
            Math.round(pt.x + Math.cos(a) * absDelta),
            Math.round(pt.y + Math.sin(a) * absDelta),
          ),
        );
      }
    }
  }
  return out.length >= 3 ? out : null;
}

function inflatePathsRound(paths: Paths64, deltaScaled: number): Paths64 {
  if (paths.length === 0 || Math.abs(deltaScaled) < 1) return paths;
  const absDelta = Math.abs(deltaScaled);
  // Target ~12-16 segments per 90-deg circular arc (< 11 deg step)
  const arcTol = Math.max(4, absDelta * 0.0045);
  const rawPaths = new Paths64();
  for (const p of paths) {
    const raw = offsetPathRoundRaw(p, deltaScaled, arcTol);
    if (raw) rawPaths.push(raw);
  }
  if (rawPaths.length === 0) return new Paths64();
  const c = new Clipper64();
  c.addSubjectPaths(rawPaths);
  const solution = new Paths64();
  c.execute(ClipType.Union, FillRule.Positive, solution);
  return Clipper.simplifyPaths(solution, 12, true);
}

function splitOutersAndHoles(paths: Paths64): {
  outers: Path64[];
  holes: Path64[];
} {
  const outers: Path64[] = [];
  const holes: Path64[] = [];
  for (const p of paths) {
    if (p.length < 3) continue;
    if (Clipper.isPositive(p)) outers.push(p);
    else holes.push(p);
  }
  return { outers, holes };
}

/**
 * Dedicated local geometry corner-smoothing & manifold-cleaning API powered by Clipper2.
 * Performs:
 * 1. NonZero Union to eliminate self-intersections and overlapping Bezier loops.
 * 2. Adaptive Morphological Closing (+rC -> -rC, JoinType.Round) to replace concave
 *    notches, canyons, and inward corners with smooth circular-arc fillets >= bevelSize.
 * 3. Adaptive Morphological Opening (-rV -> +rV, JoinType.Round) to replace convex
 *    corners, chamfers, and outward spikes/bumps with true circular-arc fillets.
 * 4. Hole-to-outer containment pairing and canonical Three.js winding restoration.
 */
export function smoothShapeWithClipper2Api(
  contour: THREE.Vector2[],
  holes: THREE.Vector2[][],
  options: CornerSmoothingApiOptions,
): SmoothedContourPolygon[] {
  const fallback: SmoothedContourPolygon[] = [{ contour, holes }];
  if (contour.length < 3 || options.shapeSpan <= 1e-4) return fallback;

  const subject = new Paths64();
  const outer64 = toPath64(contour, true);
  if (outer64.length < 3) return fallback;
  subject.push(outer64);

  for (const h of holes) {
    if (h.length < 3) continue;
    const h64 = toPath64(h, false);
    if (h64.length >= 3) {
      subject.push(h64);
    }
  }

  // 1. Resolve any self-intersections or overlapping handles via Clipper2 Union
  let current: Paths64;
  try {
    current = Clipper.Union(subject, undefined, FillRule.NonZero);
  } catch {
    return fallback;
  }
  if (current.length === 0) return fallback;

  const smoothNorm = Math.max(0, Math.min(100, options.cornerSmoothness)) / 100;
  if (smoothNorm > 0 && !options.preserveConcaveGaps) {
    // Compute smooth circular fillet radii scaled smoothly to object size
    const maxConvexR =
      options.cornerSmoothness <= 25
        ? Math.min(options.shapeSpan * (0.008 + smoothNorm * 0.02), 0.58)
        : Math.min(options.shapeSpan * 0.12, smoothNorm * 5.2);

    const minConcaveForBevel =
      options.bevelSize > 0
        ? Math.min(
            options.shapeSpan * 0.12,
            options.bevelSize * (options.cornerSmoothness >= 30 ? 1.15 : 0.65),
          )
        : 0;
    const targetConcaveR = Math.max(maxConvexR, minConcaveForBevel);

    // 2. Adaptive Morphological Closing (+rC -> -rC):
    //    Fills concave notches/dents and turns concave corners into smooth circular arcs.
    const closingTargetR = targetConcaveR;
    if (closingTargetR >= 0.06) {
      const baseSplit = splitOutersAndHoles(current);
      const baseArea = Math.abs(Clipper.areaPaths(current));
      const factors = [1.0, 0.72, 0.48, 0.3, 0.16];
      const maxAreaGrowth = 1.16;

      for (const f of factors) {
        const rTry = closingTargetR * f;
        if (rTry < 0.05) break;
        const delta = Math.round(rTry * CLIPPER_SCALE);
        const dilated = inflatePathsRound(current, delta);
        if (dilated.length === 0) continue;
        const closed = inflatePathsRound(dilated, -delta);
        if (closed.length === 0) continue;

        const nextSplit = splitOutersAndHoles(closed);
        const nextArea = Math.abs(Clipper.areaPaths(closed));
        if (
          nextSplit.outers.length === baseSplit.outers.length &&
          nextSplit.holes.length === baseSplit.holes.length &&
          nextArea <= baseArea * maxAreaGrowth &&
          nextArea >= baseArea * 0.84
        ) {
          current = closed;
          break;
        }
      }
    }

    // 3. Adaptive Morphological Opening (-rV -> +rV):
    //    Strips protruding anchor spikes/bumps and turns all convex corners into true circular arcs.
    if (maxConvexR >= 0.08) {
      const baseSplit = splitOutersAndHoles(current);
      const baseArea = Math.abs(Clipper.areaPaths(current));
      const factors = [1.0, 0.72, 0.48, 0.3, 0.18];

      for (const f of factors) {
        const rTry = maxConvexR * f;
        if (rTry < 0.06) break;
        const delta = Math.round(rTry * CLIPPER_SCALE);
        const eroded = inflatePathsRound(current, -delta);
        if (eroded.length === 0) continue;
        const opened = inflatePathsRound(eroded, delta);
        if (opened.length === 0) continue;

        const nextSplit = splitOutersAndHoles(opened);
        const nextArea = Math.abs(Clipper.areaPaths(opened));
        if (
          nextSplit.outers.length === baseSplit.outers.length &&
          nextSplit.holes.length === baseSplit.holes.length &&
          nextArea >= baseArea * 0.78 &&
          nextArea <= baseArea * 1.12
        ) {
          current = opened;
          break;
        }
      }
    }
  } else if (smoothNorm > 0 && options.preserveConcaveGaps) {
    // Raster PNG/JPG icons have delicate thin features (clock legs, bell sticks, curved handles
    // ~1.0-1.5u wide) that large opening (0.95u+) would erase. Use a strictly capped micro-closing
    // and micro-opening (r <= 0.26u) with tight area + exact topology guards so sharp polygon
    // corners round smoothly into arcs (< 28 deg) while thin appendages & hollow arches stay intact.
    const microCloseR = Math.min(options.shapeSpan * 0.008, smoothNorm * 0.28, 0.24);
    if (microCloseR >= 0.06) {
      const baseSplit = splitOutersAndHoles(current);
      const baseArea = Math.abs(Clipper.areaPaths(current));
      for (const f of [1.0, 0.55]) {
        const rTry = microCloseR * f;
        if (rTry < 0.05) break;
        const delta = Math.round(rTry * CLIPPER_SCALE);
        const dilated = inflatePathsRound(current, delta);
        if (dilated.length === 0) continue;
        const closed = inflatePathsRound(dilated, -delta);
        if (closed.length === 0) continue;
        const nextSplit = splitOutersAndHoles(closed);
        const nextArea = Math.abs(Clipper.areaPaths(closed));
        if (
          nextSplit.outers.length === baseSplit.outers.length &&
          nextSplit.holes.length === baseSplit.holes.length &&
          nextArea <= baseArea * 1.02 &&
          nextArea >= baseArea * 0.975
        ) {
          current = closed;
          break;
        }
      }
    }

    const microOpenR = Math.min(options.shapeSpan * 0.012, smoothNorm * 0.55, 0.26);
    if (microOpenR >= 0.07) {
      const baseSplit = splitOutersAndHoles(current);
      const baseArea = Math.abs(Clipper.areaPaths(current));
      for (const f of [1.0, 0.65, 0.4]) {
        const rTry = microOpenR * f;
        if (rTry < 0.06) break;
        const delta = Math.round(rTry * CLIPPER_SCALE);
        const eroded = inflatePathsRound(current, -delta);
        if (eroded.length === 0) continue;
        const opened = inflatePathsRound(eroded, delta);
        if (opened.length === 0) continue;
        const nextSplit = splitOutersAndHoles(opened);
        const nextArea = Math.abs(Clipper.areaPaths(opened));
        if (
          nextSplit.outers.length === baseSplit.outers.length &&
          nextSplit.holes.length === baseSplit.holes.length &&
          nextArea >= baseArea * 0.965 &&
          nextArea <= baseArea * 1.02
        ) {
          current = opened;
          break;
        }
      }
    }
  }

  // 4. Pair holes with their enclosing outer polygons & convert back to Three.js contours
  const { outers, holes: holes64 } = splitOutersAndHoles(current);
  if (outers.length === 0) return fallback;

  // Sort outers ascending by area so each hole matches the tightest enclosing outer boundary
  const outerEntries = outers
    .map((o) => ({ path64: o, area: Math.abs(Clipper.area(o)) }))
    .sort((a, b) => a.area - b.area);

  const groupedHoles: Path64[][] = outerEntries.map(() => []);
  for (const h of holes64) {
    const testPt = new Point64(h[0].x, h[0].y);
    let assignedIdx = 0;
    for (let oi = 0; oi < outerEntries.length; oi++) {
      const res = Clipper.pointInPolygon(testPt, outerEntries[oi].path64);
      if (res !== PointInPolygonResult.IsOutside) {
        assignedIdx = oi;
        break;
      }
    }
    groupedHoles[assignedIdx].push(h);
  }

  const minSpacing = options.minSpacing ?? 0.04;
  const results: SmoothedContourPolygon[] = [];
  for (let i = 0; i < outerEntries.length; i++) {
    const outerPts = fromPath64(outerEntries[i].path64, minSpacing);
    if (outerPts.length < 3) continue;
    // Canonical Three.js outer winding: CCW
    if (THREE.ShapeUtils.isClockWise(outerPts)) {
      outerPts.reverse();
    }

    const holePtsList: THREE.Vector2[][] = [];
    for (const h64 of groupedHoles[i]) {
      const hPts = fromPath64(h64, minSpacing);
      if (hPts.length >= 3) {
        // Canonical Three.js hole winding: CW
        if (!THREE.ShapeUtils.isClockWise(hPts)) {
          hPts.reverse();
        }
        holePtsList.push(hPts);
      }
    }

    results.push({ contour: outerPts, holes: holePtsList });
  }

  // Sort largest outer contour first so single-contour callers get the primary polygon
  results.sort((a, b) => {
    const aa = Math.abs(THREE.ShapeUtils.area(a.contour));
    const ab = Math.abs(THREE.ShapeUtils.area(b.contour));
    return ab - aa;
  });

  return results.length > 0 ? results : fallback;
}
