import * as THREE from 'three';
import { smoothShapeWithClipper2Api } from '../core/cornerSmoothingApi';

export interface CleanExtrudeShapeData {
  contour: THREE.Vector2[];
  holes: THREE.Vector2[][];
}

export interface SculptHeightField {
  width: number;
  height: number;
  data: number[] | Uint8Array;
}

export interface CleanExtrudeOptions {
  depth: number;
  bevelEnabled: boolean;
  bevelThickness: number;
  bevelSize: number;
  bevelSegments: number;
  flushContourBevel?: boolean;
  sculptHeightField?: SculptHeightField;
  sculptAmount?: number;
  sculptMode?: 'soft-dome' | 'sculpted';
  roundedSideProfile?: boolean;
  /** Optional: toggle bevel on the +Z front edge (default true). */
  frontBevelEnabled?: boolean;
  /** Optional: toggle bevel on the -Z back edge (default true). */
  backBevelEnabled?: boolean;
}

export interface PlanarUvBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * 2D segment intersection test between AB and CD.
 * When allowEndpointTouch is true (for non-adjacent edges), also catches loops kissing at a vertex.
 */
function intersectSegments2D(
  a: THREE.Vector2,
  b: THREE.Vector2,
  c: THREE.Vector2,
  d: THREE.Vector2,
  allowEndpointTouch = false,
): THREE.Vector2 | null {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return null;

  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;

  const eps = allowEndpointTouch ? -1e-4 : 1e-4;
  if (t > eps && t < 1 - eps && u > eps && u < 1 - eps) {
    const tc = Math.max(0, Math.min(1, t));
    return new THREE.Vector2(a.x + tc * rX, a.y + tc * rY);
  }
  return null;
}

/**
 * Removes self-intersecting figure-8 knots / Bezier handle overshoots in closed contours
 * using fast AABB bounding-box pre-filtering across all non-adjacent segment pairs.
 */
function removeSelfIntersectingLoops(pts: THREE.Vector2[]): THREE.Vector2[] {
  if (pts.length < 6) return pts;
  let curr = pts.slice();

  for (let pass = 0; pass < 64 && curr.length >= 6; pass++) {
    let found = false;
    const n = curr.length;
    const maxOffset = Math.floor(n / 2);

    for (let i = 0; i < n && !found; i++) {
      const a = curr[i];
      const b = curr[(i + 1) % n];
      const aMinX = Math.min(a.x, b.x) - 1e-3;
      const aMaxX = Math.max(a.x, b.x) + 1e-3;
      const aMinY = Math.min(a.y, b.y) - 1e-3;
      const aMaxY = Math.max(a.y, b.y) + 1e-3;

      for (let offset = 2; offset <= maxOffset; offset++) {
        const j = (i + offset) % n;
        const jNext = (j + 1) % n;
        if (jNext === i) continue;

        const c = curr[j];
        const d = curr[jNext];
        if (
          Math.max(c.x, d.x) < aMinX ||
          Math.min(c.x, d.x) > aMaxX ||
          Math.max(c.y, d.y) < aMinY ||
          Math.min(c.y, d.y) > aMaxY
        ) {
          continue;
        }

        const hit = intersectSegments2D(a, b, c, d, true);
        if (hit) {
          const forwardCount = offset;
          const backwardCount = n - offset;
          if (forwardCount <= backwardCount) {
            if (i < j) {
              curr = [...curr.slice(0, i + 1), hit, ...curr.slice(j + 1)];
            } else {
              curr = [hit, ...curr.slice(j + 1, i + 1)];
            }
          } else {
            if (j < i) {
              curr = [...curr.slice(0, j + 1), hit, ...curr.slice(i + 1)];
            } else {
              curr = [hit, ...curr.slice(i + 1, j + 1)];
            }
          }
          found = true;
          break;
        }
      }
    }
    if (!found) break;
  }
  return curr;
}

function polygonSignedArea2D(pts: THREE.Vector2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

/**
 * Removes multi-vertex protruding Bezier ears, hairline U-turn fins, anchor notches/bumps,
 * and longitudinal Z-folds/backtracks along continuous edges while preserving sharp star tips,
 * polygonal corners, gears, and macroscopic lobes.
 */
function pruneHairpinEarsAndFins(
  pts: THREE.Vector2[],
  shapeSpan: number,
): THREE.Vector2[] {
  if (pts.length < 8 || shapeSpan <= 0) return pts;
  let curr = pts.slice();
  const sharpTurnCos = Math.cos(THREE.MathUtils.degToRad(38));

  const getSmoothedTangentBefore = (arr: THREE.Vector2[], idx: number): [number, number] | null => {
    const n = arr.length;
    const p = arr[idx];
    let backIdx = (idx - 1 + n) % n;
    let dist = p.distanceTo(arr[backIdx]);
    let steps = 1;
    while (dist < 1.4 && steps < Math.min(12, Math.floor(n / 4))) {
      const nextBack = (backIdx - 1 + n) % n;
      dist += arr[backIdx].distanceTo(arr[nextBack]);
      backIdx = nextBack;
      steps++;
    }
    const dx = p.x - arr[backIdx].x;
    const dy = p.y - arr[backIdx].y;
    const len = Math.hypot(dx, dy);
    return len > 1e-5 ? [dx / len, dy / len] : null;
  };

  const getSmoothedTangentAfter = (arr: THREE.Vector2[], idx: number): [number, number] | null => {
    const n = arr.length;
    const p = arr[idx];
    let fwdIdx = (idx + 1) % n;
    let dist = p.distanceTo(arr[fwdIdx]);
    let steps = 1;
    while (dist < 1.4 && steps < Math.min(12, Math.floor(n / 4))) {
      const nextFwd = (fwdIdx + 1) % n;
      dist += arr[fwdIdx].distanceTo(arr[nextFwd]);
      fwdIdx = nextFwd;
      steps++;
    }
    const dx = arr[fwdIdx].x - p.x;
    const dy = arr[fwdIdx].y - p.y;
    const len = Math.hypot(dx, dy);
    return len > 1e-5 ? [dx / len, dy / len] : null;
  };

  for (let pass = 0; pass < 64 && curr.length >= 8; pass++) {
    const n = curr.length;
    const totalArea = Math.max(1e-3, Math.abs(polygonSignedArea2D(curr)));
    const maxOffset = Math.min(96, Math.floor(n / 2));
    const maxArcLimit = Math.min(shapeSpan * 0.3, 14.0);
    const maxZFoldChord = Math.min(shapeSpan * 0.2, 8.5);
    const maxNeckChord = Math.min(shapeSpan * 0.065, 2.8);
    const maxWallKnotChord = Math.min(shapeSpan * 0.16, 7.0);

    let removedSpan: { i: number; offset: number } | null = null;

    for (let i = 0; i < n && !removedSpan; i++) {
      const pi = curr[i];
      const tin = getSmoothedTangentBefore(curr, i);
      if (!tin) continue;
      const [tinX, tinY] = tin;

      let arcLen = curr[i].distanceTo(curr[(i + 1) % n]);

      for (let offset = 2; offset <= maxOffset; offset++) {
        const jPrev = (i + offset - 1) % n;
        const j = (i + offset) % n;
        arcLen += curr[jPrev].distanceTo(curr[j]);
        if (arcLen > maxArcLimit) break;

        const pj = curr[j];
        const tout = getSmoothedTangentAfter(curr, j);
        if (!tout) continue;
        const [toutX, toutY] = tout;

        const bx = pj.x - pi.x;
        const by = pj.y - pi.y;
        const chord = Math.hypot(bx, by);

        // Nearly closed loop pinched neck
        if (chord < 0.08 && arcLen > 0.2) {
          removedSpan = { i, offset };
          break;
        }
        if (chord < 1e-5) continue;

        const bUnitX = bx / chord;
        const bUnitY = by / chord;

        const inAlign = tinX * bUnitX + tinY * bUnitY;
        const outAlign = bUnitX * toutX + bUnitY * toutY;
        if (inAlign < -0.2 || outAlign < -0.2) continue;

        const wallAlign = tinX * toutX + tinY * toutY;

        let hasBackwardSeg = false;
        let hasSharpKink = false;
        let maxPerp = 0;
        let minSignedPerp = 0;
        let maxSignedPerp = 0;
        let subArea2 = 0;
        let sumAbsTurnRad = 0;

        for (let k = 0; k < offset; k++) {
          const idxA = (i + k) % n;
          const idxB = (i + k + 1) % n;
          const pa = curr[idxA];
          const pb = curr[idxB];
          subArea2 += pa.x * pb.y - pb.x * pa.y;

          if (k > 0) {
            // Signed perpendicular distance from pa to chord (pi -> pj)
            const signedPerp = (pa.x - pi.x) * bUnitY - (pa.y - pi.y) * bUnitX;
            if (signedPerp < minSignedPerp) minSignedPerp = signedPerp;
            if (signedPerp > maxSignedPerp) maxSignedPerp = signedPerp;
            const perp = Math.abs(signedPerp);
            if (perp > maxPerp) maxPerp = perp;
          }

          const sx = pb.x - pa.x;
          const sy = pb.y - pa.y;
          const sLen = Math.hypot(sx, sy);
          if (sLen > 1e-5) {
            const proj = (sx * bUnitX + sy * bUnitY) / sLen;
            if (proj < -0.15) {
              hasBackwardSeg = true;
            }
          }

          if (k > 0) {
            const pPrev = curr[(i + k - 1) % n];
            const ax = pa.x - pPrev.x;
            const ay = pa.y - pPrev.y;
            const al = Math.hypot(ax, ay);
            if (al > 1e-5 && sLen > 1e-5) {
              const turnDot = Math.max(-1, Math.min(1, (ax * sx + ay * sy) / (al * sLen)));
              sumAbsTurnRad += Math.acos(turnDot);
              if (turnDot < sharpTurnCos) {
                hasSharpKink = true;
              }
            }
          }
        }
        // Check entry and exit kinks against immediate edge too
        const firstSegX = curr[(i + 1) % n].x - pi.x;
        const firstSegY = curr[(i + 1) % n].y - pi.y;
        const firstSegLen = Math.hypot(firstSegX, firstSegY);
        if (firstSegLen > 1e-5) {
          const entryDot = Math.max(-1, Math.min(1, (tinX * firstSegX + tinY * firstSegY) / firstSegLen));
          sumAbsTurnRad += Math.acos(entryDot);
          if (entryDot < sharpTurnCos) {
            hasSharpKink = true;
          }
        }
        const lastSegX = pj.x - curr[jPrev].x;
        const lastSegY = pj.y - curr[jPrev].y;
        const lastSegLen = Math.hypot(lastSegX, lastSegY);
        if (lastSegLen > 1e-5) {
          const exitDot = Math.max(-1, Math.min(1, (lastSegX * toutX + lastSegY * toutY) / lastSegLen));
          sumAbsTurnRad += Math.acos(exitDot);
          if (exitDot < sharpTurnCos) {
            hasSharpKink = true;
          }
        }

        subArea2 += pj.x * pi.y - pi.x * pj.y;
        const loopArea = Math.abs(subArea2 * 0.5);
        if (loopArea >= totalArea * 0.035) continue;

        const peri = arcLen + chord;
        const isoperimetric = (4 * Math.PI * loopArea) / Math.max(1e-6, peri * peri);
        const hasChordCrossing = minSignedPerp < -0.09 && maxSignedPerp > 0.09;
        const perpRatio = maxPerp / Math.max(1e-5, chord);
        const netTurnRad = Math.acos(Math.max(-1, Math.min(1, wallAlign)));
        const excessTurnDeg = THREE.MathUtils.radToDeg(Math.max(0, sumAbsTurnRad - netTurnRad));

        const isNarrowFin =
          inAlign > 0.25 &&
          outAlign > 0.25 &&
          chord < maxNeckChord &&
          arcLen > chord * 1.5;
        const isZFoldOrReEntrantEar =
          chord < maxZFoldChord &&
          arcLen > chord * 1.28 &&
          hasBackwardSeg &&
          (hasSharpKink || isoperimetric < 0.44 || chord < 1.8);
        const isCornerAdjacentEar =
          loopArea < totalArea * 0.025 &&
          chord < 2.6 &&
          arcLen > chord * 1.45 &&
          (hasBackwardSeg || isoperimetric < 0.35) &&
          (inAlign > 0.1 || outAlign > 0.1);
        const isWallAnchorKnot =
          chord < maxWallKnotChord &&
          wallAlign > 0.78 &&
          inAlign > 0.72 &&
          outAlign > 0.72 &&
          maxPerp > 0.12 &&
          ((arcLen > chord * 1.1 && (hasSharpKink || hasBackwardSeg || chord < 2.8)) ||
            (perpRatio > 0.09 && (hasSharpKink || hasBackwardSeg || hasChordCrossing)) ||
            (arcLen > chord * 1.03 && hasSharpKink && maxPerp > 0.2));
        const isCurvedWallBumpOrNotch =
          chord < maxWallKnotChord &&
          loopArea < totalArea * 0.025 &&
          wallAlign > 0.48 &&
          inAlign > 0.44 &&
          outAlign > 0.44 &&
          maxPerp > 0.14 &&
          perpRatio > 0.135 &&
          (excessTurnDeg >= 45 || hasSharpKink || hasChordCrossing || hasBackwardSeg);

        if (
          isNarrowFin ||
          isZFoldOrReEntrantEar ||
          isCornerAdjacentEar ||
          isWallAnchorKnot ||
          isCurvedWallBumpOrNotch
        ) {
          removedSpan = { i, offset };
          break;
        }
      }
    }

    if (!removedSpan) break;

    const { i, offset } = removedSpan;
    const j = (i + offset) % n;
    if (i < j) {
      curr = [...curr.slice(0, i + 1), ...curr.slice(j)];
    } else {
      curr = curr.slice(j, i + 1);
    }
  }

  return curr.length >= 3 ? curr : pts;
}

/**
 * Removes sharp Bezier anchor cusps / micro-hooks (turn > 135 deg on short edges < 1.45)
 * and razor-thin needle fins (turn > 158 deg on edges < 4.0)
 * while preserving real macroscopic corners on stars, shields, and polygons.
 */
function pruneAnchorCuspsAndMicroHooks(pts: THREE.Vector2[]): THREE.Vector2[] {
  let curr = pts.slice();
  const cuspCos = Math.cos(THREE.MathUtils.degToRad(135));
  const needleCos = Math.cos(THREE.MathUtils.degToRad(158));

  for (let pass = 0; pass < 8 && curr.length > 4; pass++) {
    const nextPts: THREE.Vector2[] = [];
    const n = curr.length;
    let removedAny = false;

    for (let i = 0; i < n; i++) {
      const prev = curr[(i - 1 + n) % n];
      const p = curr[i];
      const next = curr[(i + 1) % n];

      const ax = p.x - prev.x;
      const ay = p.y - prev.y;
      const bx = next.x - p.x;
      const by = next.y - p.y;
      const lenA = Math.hypot(ax, ay);
      const lenB = Math.hypot(bx, by);

      if (lenA < 0.08 || lenB < 0.08) {
        removedAny = true;
        continue;
      }

      const dot = (ax * bx + ay * by) / (lenA * lenB);
      if (
        (dot < cuspCos && Math.min(lenA, lenB) < 1.45) ||
        (dot < needleCos && Math.min(lenA, lenB) < 4.0)
      ) {
        removedAny = true;
        continue;
      }
      // Also collapse nearly-collinear redundant nodes
      const cross = Math.abs(ax * by - ay * bx) / (lenA * lenB);
      if (cross < 5e-4 && dot > 0.9995) {
        removedAny = true;
        continue;
      }

      nextPts.push(p);
    }

    if (nextPts.length < 4) break;
    curr = nextPts;
    if (!removedAny) break;
  }
  return curr;
}

/**
 * Enforces minimum spacing along dense curve runs so anchor clusters don't create
 * bloated triangle counts or bevel pinch points.
 */
function enforceMinCurveSpacing(
  pts: THREE.Vector2[],
  minSpacing: number,
): THREE.Vector2[] {
  if (pts.length <= 8) return pts;
  const out: THREE.Vector2[] = [];
  const minSq = minSpacing * minSpacing;
  const cornerKeepCos = Math.cos(THREE.MathUtils.degToRad(26));

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (out.length === 0) {
      out.push(p);
      continue;
    }
    const prev = out[out.length - 1];
    if (prev.distanceToSquared(p) >= minSq) {
      out.push(p);
      continue;
    }
    // Keep if it is a crisp corner vertex
    const next = pts[(i + 1) % pts.length];
    const ax = p.x - prev.x;
    const ay = p.y - prev.y;
    const bx = next.x - p.x;
    const by = next.y - p.y;
    const lenA = Math.hypot(ax, ay);
    const lenB = Math.hypot(bx, by);
    if (lenA > 1e-4 && lenB > 1e-4) {
      const dot = (ax * bx + ay * by) / (lenA * lenB);
      if (dot < cornerKeepCos && Math.min(lenA, lenB) > 0.12) {
        out.push(p);
      }
    }
  }

  while (
    out.length > 4 &&
    out[0].distanceToSquared(out[out.length - 1]) < minSq
  ) {
    out.pop();
  }
  return out.length >= 4 ? out : pts;
}

/**
 * Computes Three.js ExtrudeGeometry-compatible outward bevel vector at inPt
 * assuming CW outer contour (or CCW hole), strictly guarded against flipped miters.
 */
function computeBevelVector(
  inPt: THREE.Vector2,
  inPrev: THREE.Vector2,
  inNext: THREE.Vector2,
): THREE.Vector2 {
  const vPrevX = inPt.x - inPrev.x;
  const vPrevY = inPt.y - inPrev.y;
  const vNextX = inNext.x - inPt.x;
  const vNextY = inNext.y - inPt.y;
  const vPrevLen = Math.hypot(vPrevX, vPrevY) || 1;
  const vNextLen = Math.hypot(vNextX, vNextY) || 1;

  // Outward normals for each adjacent edge (90 deg CCW on CW contour)
  const n1x = -vPrevY / vPrevLen;
  const n1y = vPrevX / vPrevLen;
  const n2x = -vNextY / vNextLen;
  const n2y = vNextX / vNextLen;

  let avgNx = n1x + n2x;
  let avgNy = n1y + n2y;
  const avgLen = Math.hypot(avgNx, avgNy);
  if (avgLen > 1e-6) {
    avgNx /= avgLen;
    avgNy /= avgLen;
  } else {
    avgNx = n1x;
    avgNy = n1y;
  }

  const collinear0 = vPrevX * vNextY - vPrevY * vNextX;
  if (Math.abs(collinear0) > 1e-6 * vPrevLen * vNextLen) {
    const ptPrevShiftX = inPrev.x + n1x;
    const ptPrevShiftY = inPrev.y + n1y;
    const ptNextShiftX = inNext.x + n2x;
    const ptNextShiftY = inNext.y + n2y;

    const sf =
      ((ptNextShiftX - ptPrevShiftX) * vNextY -
        (ptNextShiftY - ptPrevShiftY) * vNextX) /
      collinear0;

    const tx = ptPrevShiftX + vPrevX * sf - inPt.x;
    const ty = ptPrevShiftY + vPrevY * sf - inPt.y;
    const len = Math.hypot(tx, ty);
    if (len > 1e-6) {
      // Never allow bevel vector to flip opposite to the outward edge-average normal
      const dirDot = (tx * avgNx + ty * avgNy) / len;
      if (dirDot > 0.25) {
        const clampedLen = Math.min(len, 1.15);
        const scale = clampedLen / len;
        return new THREE.Vector2(tx * scale, ty * scale);
      }
    }
  }

  return new THREE.Vector2(avgNx, avgNy);
}

/**
 * Perpendicular distance from point P to segment AB.
 */
function pointToSegmentDist(
  p: THREE.Vector2,
  a: THREE.Vector2,
  b: THREE.Vector2,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return p.distanceTo(a);
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq),
  );
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

function rdpOpenPath(
  pts: THREE.Vector2[],
  epsilon: number,
): THREE.Vector2[] {
  if (pts.length <= 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  let maxDist = 0;
  let splitIdx = 0;

  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpOpenPath(pts.slice(0, splitIdx + 1), epsilon);
    const right = rdpOpenPath(pts.slice(splitIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Closed-loop Ramer-Douglas-Peucker simplification that strips SVG staircase noise
 * and micro-jitter while preserving curve silhouettes.
 */
function simplifyClosedContourRDP(
  pts: THREE.Vector2[],
  epsilon: number,
): THREE.Vector2[] {
  if (pts.length <= 6 || epsilon <= 0) return pts;

  let idxA = 0;
  let maxDistFrom0 = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = pts[0].distanceToSquared(pts[i]);
    if (d > maxDistFrom0) {
      maxDistFrom0 = d;
      idxA = i;
    }
  }
  let idxB = 0;
  let maxDistFromA = -1;
  for (let i = 0; i < pts.length; i++) {
    const d = pts[idxA].distanceToSquared(pts[i]);
    if (d > maxDistFromA) {
      maxDistFromA = d;
      idxB = i;
    }
  }

  const start = Math.min(idxA, idxB);
  const end = Math.max(idxA, idxB);
  if (start === end) return pts;

  const arc1 = pts.slice(start, end + 1);
  const arc2 = [...pts.slice(end), ...pts.slice(0, start + 1)];

  const simp1 = rdpOpenPath(arc1, epsilon);
  const simp2 = rdpOpenPath(arc2, epsilon);

  const combined = [...simp1.slice(0, -1), ...simp2.slice(0, -1)];
  return combined.length >= 4 ? combined : pts;
}

/**
 * Zero-shrinkage, chord-weighted orthogonal Taubin smoothing applied selectively on curved
 * segments (turnAngle < maxDeg and edge length < maxEdgeLen) to eliminate waviness/staircasing
 * without distorting sharp corners, sliding uneven vertices, or shrinking smooth circles.
 */
function fairCurveVerticesTaubin(
  pts: THREE.Vector2[],
  passes = 4,
  maxDeg = 42,
  maxEdgeLen = 5.0,
  _multiScale = false,
): THREE.Vector2[] {
  if (pts.length < 6) return pts;
  let curr = pts.map((p) => p.clone());
  // Strictly damped Taubin pair (|mu| < lambda) avoids ringing & backward folds
  const lambda = 0.40;
  const mu = -0.36;
  const maxSmoothAngleCos = Math.cos(THREE.MathUtils.degToRad(maxDeg));

  const stepTaubin = (
    input: THREE.Vector2[],
    weight: number,
  ): THREE.Vector2[] => {
    const n = input.length;
    const out: THREE.Vector2[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = input[(i - 1 + n) % n];
      const p = input[i];
      const next = input[(i + 1) % n];

      const ax = p.x - prev.x;
      const ay = p.y - prev.y;
      const bx = next.x - p.x;
      const by = next.y - p.y;
      const lenA = Math.hypot(ax, ay);
      const lenB = Math.hypot(bx, by);
      const totalLen = lenA + lenB;

      if (
        lenA < 1e-5 ||
        lenB < 1e-5 ||
        totalLen < 1e-5 ||
        Math.max(lenA, lenB) > maxEdgeLen
      ) {
        out[i] = p.clone();
        continue;
      }

      const dot = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (lenA * lenB)));
      if (dot < maxSmoothAngleCos) {
        out[i] = p.clone();
        continue;
      }

      // Smoothly taper weight toward the corner threshold so neighbors never shear apart
      const taper = Math.min(
        1,
        (dot - maxSmoothAngleCos) / Math.max(0.05, 1 - maxSmoothAngleCos) * 2.5,
      );
      const wa = lenB / totalLen;
      const wb = lenA / totalLen;
      const targetX = prev.x * wa + next.x * wb;
      const targetY = prev.y * wa + next.y * wb;
      let dx = weight * taper * (targetX - p.x);
      let dy = weight * taper * (targetY - p.y);

      // Clamp displacement strictly below adjacent half-edge length so edges never invert
      const maxMove = Math.min(lenA, lenB) * 0.35;
      const moveLen = Math.hypot(dx, dy);
      if (moveLen > maxMove && moveLen > 1e-6) {
        const s = maxMove / moveLen;
        dx *= s;
        dy *= s;
      }
      out[i] = new THREE.Vector2(p.x + dx, p.y + dy);
    }
    return out;
  };

  for (let pass = 0; pass < passes; pass++) {
    curr = stepTaubin(curr, lambda);
    curr = stepTaubin(curr, mu);
  }
  return curr;
}

/**
 * Smooths all corners (>= 16 deg) using arc-walking multi-segment quadratic Bezier
 * fillets so even corners adjacent to dense curved paths round cleanly and evenly.
 */
function roundContourCorners(
  pts: THREE.Vector2[],
  cornerSmoothness: number,
  shapeSpan: number,
): THREE.Vector2[] {
  const n = pts.length;
  if (n < 4 || cornerSmoothness <= 0 || shapeSpan <= 0) return pts;

  const maxTargetRadius = Math.max(4.8, shapeSpan * 0.15);
  const rawRadius = (cornerSmoothness / 100) * maxTargetRadius;
  const effectiveRadius = Math.min(rawRadius, shapeSpan * 0.18);
  if (effectiveRadius < 0.05) return pts;

  // 1. Precompute cumulative perimeter distance around closed contour
  const cumDist = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cumDist[i + 1] = cumDist[i] + pts[i].distanceTo(pts[(i + 1) % n]);
  }
  const totalPeri = cumDist[n];
  if (totalPeri < 1e-3) return pts;

  const pointAtDist = (sInput: number): THREE.Vector2 => {
    let s = sInput % totalPeri;
    if (s < 0) s += totalPeri;
    // Binary search edge containing s
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumDist[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const segStart = cumDist[lo];
    const segLen = Math.max(1e-9, cumDist[lo + 1] - segStart);
    const t = Math.max(0, Math.min(1, (s - segStart) / segLen));
    const a = pts[lo];
    const b = pts[(lo + 1) % n];
    return new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  };

  // 2. Detect corners and merge chamfer / multi-vertex corner clusters cleanly
  const minTurnDeg = cornerSmoothness >= 30 ? 12 : 16;
  const cornerThresholdCos = Math.cos(THREE.MathUtils.degToRad(minTurnDeg));
  const spikeThresholdCos = Math.cos(THREE.MathUtils.degToRad(165));
  const candidates: { idx: number; dist: number; dot: number }[] = [];

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const ax = curr.x - prev.x;
    const ay = curr.y - prev.y;
    const bx = next.x - curr.x;
    const by = next.y - curr.y;
    const lenA = Math.hypot(ax, ay);
    const lenB = Math.hypot(bx, by);
    if (lenA < 1e-5 || lenB < 1e-5) continue;

    const dot = (ax * bx + ay * by) / (lenA * lenB);
    if (dot < cornerThresholdCos && dot > spikeThresholdCos) {
      candidates.push({ idx: i, dist: cumDist[i], dot });
    }
  }
  if (candidates.length === 0) return pts;

  const clusterMergeDist = Math.min(effectiveRadius * 0.75, 2.2);
  interface CornerCluster {
    firstIdx: number;
    lastIdx: number;
    dist: number;
    dot: number;
    ctrlPt: THREE.Vector2;
  }

  const computeClusterControlPoint = (
    firstIdx: number,
    lastIdx: number,
    fallbackIdx: number,
  ): THREE.Vector2 => {
    // Only use the intersection point for genuine tight 2-vertex chamfers;
    // multi-vertex clusters on dense curved arcs must never extrapolate outside the curve.
    if (firstIdx === lastIdx || lastIdx !== (firstIdx + 1) % n) {
      return pts[fallbackIdx].clone();
    }
    const a0 = pts[(firstIdx - 1 + n) % n];
    const a1 = pts[firstIdx];
    const b0 = pts[lastIdx];
    const b1 = pts[(lastIdx + 1) % n];
    const d1x = a1.x - a0.x;
    const d1y = a1.y - a0.y;
    const d2x = b1.x - b0.x;
    const d2y = b1.y - b0.y;
    const denom = d1x * d2y - d1y * d2x;
    const mid = new THREE.Vector2((a1.x + b0.x) * 0.5, (a1.y + b0.y) * 0.5);
    const maxOffset = Math.min(0.85, clusterMergeDist * 0.55);
    if (Math.abs(denom) > 1e-6) {
      const dx = b0.x - a0.x;
      const dy = b0.y - a0.y;
      const t = (dx * d2y - dy * d2x) / denom;
      const s = (dx * d1y - dy * d1x) / denom;
      // Only accept forward ray intersections (past a1 and before b0) so curves never fold backward
      if (t >= 0.9 && s <= 0.1) {
        const inter = new THREE.Vector2(a0.x + t * d1x, a0.y + t * d1y);
        if (inter.distanceTo(mid) <= maxOffset) {
          return inter;
        }
      }
    }
    return pts[fallbackIdx].clone();
  };

  const merged: CornerCluster[] = [];
  for (const c of candidates) {
    if (
      merged.length > 0 &&
      c.dist - merged[merged.length - 1].dist < clusterMergeDist
    ) {
      const prev = merged[merged.length - 1];
      prev.lastIdx = c.idx;
      const bestIdx = c.dot < prev.dot ? c.idx : prev.firstIdx;
      prev.dot = Math.min(prev.dot, c.dot);
      prev.dist = (prev.dist + c.dist) * 0.5;
      prev.ctrlPt = computeClusterControlPoint(prev.firstIdx, prev.lastIdx, bestIdx);
    } else {
      merged.push({
        firstIdx: c.idx,
        lastIdx: c.idx,
        dist: c.dist,
        dot: c.dot,
        ctrlPt: pts[c.idx].clone(),
      });
    }
  }
  if (
    merged.length > 1 &&
    totalPeri - merged[merged.length - 1].dist + merged[0].dist <
      clusterMergeDist
  ) {
    const last = merged.pop()!;
    const first = merged[0];
    const spanDist = (totalPeri - last.dist + first.dist) * 0.5;
    let newDist = last.dist + spanDist;
    if (newDist >= totalPeri) newDist -= totalPeri;
    const bestIdx = last.dot < first.dot ? last.firstIdx : first.lastIdx;
    first.firstIdx = last.firstIdx;
    first.dist = newDist;
    first.dot = Math.min(first.dot, last.dot);
    first.ctrlPt = computeClusterControlPoint(first.firstIdx, first.lastIdx, bestIdx);
    merged.sort((a, b) => a.dist - b.dist);
  }

  // 3. Allocate strictly disjoint symmetric fillet radii per corner
  const active: { dist: number; r: number; ctrlPt: THREE.Vector2 }[] = [];
  const mLen = merged.length;
  for (let m = 0; m < mLen; m++) {
    const curr = merged[m];
    const arcBefore =
      mLen === 1
        ? totalPeri * 0.5
        : m === 0
          ? totalPeri - merged[mLen - 1].dist + curr.dist
          : curr.dist - merged[m - 1].dist;
    const arcAfter =
      mLen === 1
        ? totalPeri * 0.5
        : m === mLen - 1
          ? totalPeri - curr.dist + merged[0].dist
          : merged[m + 1].dist - curr.dist;

    const r = Math.min(effectiveRadius, arcBefore * 0.42, arcAfter * 0.42);
    if (r >= 0.05) {
      active.push({ dist: curr.dist, r, ctrlPt: curr.ctrlPt });
    }
  }
  if (active.length === 0) return pts;

  // 4. Reconstruct closed contour monotonically along perimeter distance
  const out: THREE.Vector2[] = [];
  const aLen = active.length;
  let vCursor = 0;
  // Find first vertex index strictly after active[0].dist + active[0].r
  while (vCursor < n && cumDist[vCursor] <= active[0].dist + active[0].r + 1e-4) {
    vCursor++;
  }

  for (let m = 0; m < aLen; m++) {
    const c = active[m];
    const sStart = c.dist - c.r;
    const sEnd = c.dist + c.r;
    const pStart = pointAtDist(sStart);
    const pCtrl = c.ctrlPt;
    const pEnd = pointAtDist(sEnd);

    const arcSteps =
      c.r < 0.3 ? 4 : c.r < 0.9 ? 6 : c.r < 2.2 ? 9 : 12;

    for (let s = 0; s <= arcSteps; s++) {
      const t = s / arcSteps;
      const omt = 1 - t;
      out.push(
        new THREE.Vector2(
          omt * omt * pStart.x + 2 * omt * t * pCtrl.x + t * t * pEnd.x,
          omt * omt * pStart.y + 2 * omt * t * pCtrl.y + t * t * pEnd.y,
        ),
      );
    }

    const nextSStart =
      m + 1 < aLen
        ? active[m + 1].dist - active[m + 1].r
        : active[0].dist - active[0].r + totalPeri;

    // Advance vertex cursor from sEnd to nextSStart (handling wrap past n)
    let safety = 0;
    while (safety < n * 2) {
      safety++;
      const wrapCount = Math.floor(vCursor / n);
      const rawIdx = vCursor % n;
      const uDist = cumDist[rawIdx] + wrapCount * totalPeri;
      if (uDist <= sEnd + 1e-4) {
        vCursor++;
        continue;
      }
      if (uDist >= nextSStart - 1e-4) {
        break;
      }
      out.push(pts[rawIdx].clone());
      vCursor++;
    }
  }

  return out.length >= 3 ? out : pts;
}

/**
 * Cleans duplicate/micro-close points, prunes Bezier anchor hooks & self-intersecting loops,
 * simplifies SVG noise, fairs curves, rounds corners, and eliminates micro-segment bevel folds.
 */
export function cleanContourPointsForExtrusion(
  rawPoints: THREE.Vector2[],
  isHole: boolean,
  bevelSize: number,
  minPointSpacing = 0.06,
  cornerSmoothness = 55,
  preserveConcaveNotches = false,
): THREE.Vector2[] {
  if (rawPoints.length < 3) return [];

  // 1. Copy & remove consecutive duplicates / micro-segments
  const deduped: THREE.Vector2[] = [];
  const minDistSq = minPointSpacing * minPointSpacing;
  for (let i = 0; i < rawPoints.length; i++) {
    const pt = rawPoints[i];
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    if (deduped.length === 0) {
      deduped.push(pt.clone());
    } else {
      const prev = deduped[deduped.length - 1];
      if (prev.distanceToSquared(pt) >= minDistSq) {
        deduped.push(pt.clone());
      }
    }
  }
  while (
    deduped.length > 2 &&
    deduped[0].distanceToSquared(deduped[deduped.length - 1]) < minDistSq
  ) {
    deduped.pop();
  }
  if (deduped.length < 3) return [];

  // Compute bounding span so very small shapes aren't over-decimated
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of deduped) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const shapeSpan = Math.max(maxX - minX, maxY - minY);
  const adaptiveSpacing =
    shapeSpan > 20 && deduped.length > 240
      ? 0.18
      : shapeSpan > 6
        ? 0.14
        : Math.max(0.03, shapeSpan * 0.02);

  // 2. Excise self-intersecting Bezier knots, hairpin ears/Z-folds, & anchor cusp hooks BEFORE smoothing
  let pts = removeSelfIntersectingLoops(deduped);
  if (!preserveConcaveNotches) {
    pts = pruneAnchorCuspsAndMicroHooks(pts);
    pts = pruneHairpinEarsAndFins(pts, shapeSpan);
  }
  pts = simplifyClosedContourRDP(pts, shapeSpan > 6 ? 0.025 : 0.012);
  pts = enforceMinCurveSpacing(pts, adaptiveSpacing);
  if (!preserveConcaveNotches) {
    pts = pruneAnchorCuspsAndMicroHooks(pts);
    pts = pruneHairpinEarsAndFins(pts, shapeSpan);
  }
  pts = fairCurveVerticesTaubin(
    pts,
    preserveConcaveNotches ? 8 : 5,
    42,
    5.0,
    preserveConcaveNotches,
  );
  pts = roundContourCorners(pts, cornerSmoothness, shapeSpan);
  if (cornerSmoothness > 0) {
    pts = fairCurveVerticesTaubin(pts, 2, 34, 4.0);
  }

  // Re-dedupe & guarantee zero self-intersections after corner arc insertion
  const postDeduped: THREE.Vector2[] = [];
  const postMinSq = 0.04 * 0.04;
  for (let i = 0; i < pts.length; i++) {
    if (
      postDeduped.length === 0 ||
      postDeduped[postDeduped.length - 1].distanceToSquared(pts[i]) >= postMinSq
    ) {
      postDeduped.push(pts[i]);
    }
  }
  while (
    postDeduped.length > 2 &&
    postDeduped[0].distanceToSquared(postDeduped[postDeduped.length - 1]) <
      postMinSq
  ) {
    postDeduped.pop();
  }
  if (postDeduped.length < 3) return [];
  pts = removeSelfIntersectingLoops(postDeduped);
  if (!preserveConcaveNotches) {
    pts = pruneAnchorCuspsAndMicroHooks(pts);
    pts = pruneHairpinEarsAndFins(pts, shapeSpan);
  }

  // 3. Enforce canonical winding: CW for outer, CCW for holes
  const currentlyCw = THREE.ShapeUtils.isClockWise(pts);
  if ((!isHole && !currentlyCw) || (isHole && currentlyCw)) {
    pts.reverse();
  }

  // 4. Exhaustive micro-fold collapse (preserve gentle rounded concave corner arcs)
  if (bevelSize > 1e-4 && pts.length > 4) {
    const maxEdgeCollapse = Math.max(bevelSize * 2.4, 0.45);
    const tinyFoldLen = Math.min(0.24, bevelSize * 0.32);
    const sharpFoldCos = Math.cos(THREE.MathUtils.degToRad(58));
    const maxIters = pts.length;
    for (let iter = 0; iter < maxIters && pts.length > 4; iter++) {
      const n = pts.length;
      const offsets: THREE.Vector2[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const prev = pts[(i - 1 + n) % n];
        const curr = pts[i];
        const next = pts[(i + 1) % n];
        const bv = computeBevelVector(curr, prev, next);
        offsets[i] = curr.clone().addScaledVector(bv, bevelSize);
      }

      let badIndex = -1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const dx = pts[j].x - pts[i].x;
        const dy = pts[j].y - pts[i].y;
        const edgeLen = Math.hypot(dx, dy);

        const odx = offsets[j].x - offsets[i].x;
        const ody = offsets[j].y - offsets[i].y;

        if (dx * odx + dy * ody <= 0 && edgeLen <= maxEdgeCollapse) {
          const prevI = pts[(i - 1 + n) % n];
          const nextJ = pts[(j + 1) % n];
          const aiLen = Math.max(1e-5, prevI.distanceTo(pts[i]));
          const bjLen = Math.max(1e-5, pts[j].distanceTo(nextJ));
          const elSafe = Math.max(1e-5, edgeLen);
          const dotI =
            ((pts[i].x - prevI.x) * dx + (pts[i].y - prevI.y) * dy) /
            (aiLen * elSafe);
          const dotJ =
            (dx * (nextJ.x - pts[j].x) + dy * (nextJ.y - pts[j].y)) /
            (elSafe * bjLen);
          const isSharpOrTiny =
            edgeLen <= tinyFoldLen ||
            dotI < sharpFoldCos ||
            dotJ < sharpFoldCos;
          if (!isSharpOrTiny) continue;

          const spanI = aiLen + edgeLen;
          const spanJ = edgeLen + bjLen;
          badIndex = spanI <= spanJ ? i : j;
          break;
        }
      }

      if (badIndex === -1) break;
      pts.splice(badIndex, 1);
    }
  }

  // 5. Final convex Chaikin corner polish (2 passes) on any residual sharp bends (> 18 deg)
  if (cornerSmoothness > 0 && pts.length >= 4) {
    const turnCos = Math.cos(THREE.MathUtils.degToRad(18));
    for (let polishPass = 0; polishPass < 2; polishPass++) {
      const polished: THREE.Vector2[] = [];
      const pn = pts.length;
      for (let i = 0; i < pn; i++) {
        const prev = pts[(i - 1 + pn) % pn];
        const curr = pts[i];
        const next = pts[(i + 1) % pn];
        const ax = curr.x - prev.x;
        const ay = curr.y - prev.y;
        const bx = next.x - curr.x;
        const by = next.y - curr.y;
        const lenA = Math.hypot(ax, ay);
        const lenB = Math.hypot(bx, by);
        if (lenA >= 0.14 && lenB >= 0.14) {
          const dot = (ax * bx + ay * by) / (lenA * lenB);
          if (dot < turnCos) {
            const cutA = Math.min(0.28, 0.55 / lenA);
            const cutB = Math.min(0.28, 0.55 / lenB);
            polished.push(
              new THREE.Vector2(
                curr.x - ax * cutA,
                curr.y - ay * cutA,
              ),
              new THREE.Vector2(
                curr.x + bx * cutB,
                curr.y + by * cutB,
              ),
            );
            continue;
          }
        }
        polished.push(curr);
      }
      if (polished.length >= 4) {
        pts = polished;
      }
    }
    pts = fairCurveVerticesTaubin(pts, 2, 34, 4.0);
    pts = removeSelfIntersectingLoops(pts);
  }

  // Restore standard Shape winding (CCW outer, CW holes)
  const finalCw = THREE.ShapeUtils.isClockWise(pts);
  if ((!isHole && finalCw) || (isHole && !finalCw)) {
    pts.reverse();
  }

  return pts;
}

function smoothResidualBendsChaikin(
  pts: THREE.Vector2[],
  cornerSmoothness: number,
  passes: number,
): THREE.Vector2[] {
  if (pts.length < 4 || cornerSmoothness <= 0 || passes <= 0) return pts;
  const smoothNorm = Math.max(0, Math.min(100, cornerSmoothness)) / 100;
  // Slightly lower angle threshold for high smoothness so curved rims stay silky smooth
  const minTurnDeg = cornerSmoothness >= 50 ? 12 : cornerSmoothness >= 25 ? 18 : 26;
  const turnCos = Math.cos(THREE.MathUtils.degToRad(minTurnDeg));
  const cutFrac = 0.24 + smoothNorm * 0.14; // strictly in [0.24, 0.38] -> guaranteed variation-diminishing
  let curr = pts;

  for (let pass = 0; pass < passes; pass++) {
    const n = curr.length;
    if (n < 4) break;
    const nextPts: THREE.Vector2[] = [];
    let modified = false;

    for (let i = 0; i < n; i++) {
      const prev = curr[(i - 1 + n) % n];
      const p = curr[i];
      const next = curr[(i + 1) % n];
      const ax = p.x - prev.x;
      const ay = p.y - prev.y;
      const bx = next.x - p.x;
      const by = next.y - p.y;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      if (la >= 0.08 && lb >= 0.08) {
        const dot = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
        if (dot < turnCos) {
          // Keep cut length strictly balanced on uneven adjacent edges
          const maxLeg = Math.min(la, lb) * cutFrac;
          const tA = Math.min(cutFrac, maxLeg / la);
          const tB = Math.min(cutFrac, maxLeg / lb);
          nextPts.push(
            new THREE.Vector2(p.x - ax * tA, p.y - ay * tA),
            new THREE.Vector2(p.x + bx * tB, p.y + by * tB),
          );
          modified = true;
          continue;
        }
      }
      nextPts.push(p);
    }

    if (!modified) break;
    curr = nextPts;
    if (curr.length > 900) break;
  }

  return curr;
}

/**
 * Post-processes a contour produced by Clipper2: rounds any residual sharp bends
 * using strictly variation-diminishing corner cuts (never extrapolated Bezier spikes),
 * gently blends arc-to-straight tangents, removes micro-folds, and restores Three.js winding.
 */
function finalizeClipperContourForExtrusion(
  contourPts: THREE.Vector2[],
  isHole: boolean,
  bevelSize: number,
  cornerSmoothness: number,
  _shapeSpan: number,
  preserveConcaveNotches = false,
): THREE.Vector2[] {
  if (contourPts.length < 3) return [];
  let pts = contourPts.map((p) => p.clone());

  if (cornerSmoothness > 0 && pts.length >= 4) {
    if (preserveConcaveNotches) {
      // Gentle selective Chaikin + strictly damped Taubin fairing turns bell-to-rim bends
      // and rim waviness into smooth curves (< 28 deg) without chopping thin legs or handles.
      pts = fairCurveVerticesTaubin(pts, 3, 30, 3.6, false);
      pts = smoothResidualBendsChaikin(pts, Math.min(cornerSmoothness, 62), 3);
      pts = fairCurveVerticesTaubin(pts, 2, 26, 3.4, false);
    } else {
      // Variation-diminishing selective Chaikin cuts eliminate residual staircase/concave
      // corners left after Clipper2 without ever producing backward-folding Bezier hooks.
      const chaikinPasses = cornerSmoothness >= 30 ? 3 : 2;
      pts = smoothResidualBendsChaikin(pts, cornerSmoothness, chaikinPasses);

      // Strictly damped chord-weighted Taubin fairing smooths subtle waviness without ringing
      pts = fairCurveVerticesTaubin(pts, 4, 34, 3.8, false);
    }
  }

  const deduped: THREE.Vector2[] = [];
  const minSq = 0.04 * 0.04;
  for (let i = 0; i < pts.length; i++) {
    if (
      deduped.length === 0 ||
      deduped[deduped.length - 1].distanceToSquared(pts[i]) >= minSq
    ) {
      deduped.push(pts[i]);
    }
  }
  while (
    deduped.length > 2 &&
    deduped[0].distanceToSquared(deduped[deduped.length - 1]) < minSq
  ) {
    deduped.pop();
  }
  if (deduped.length < 3) return [];

  pts = removeSelfIntersectingLoops(deduped);
  if (!preserveConcaveNotches) {
    pts = pruneAnchorCuspsAndMicroHooks(pts);
  }

  // Enforce CW outer / CCW hole for bevel fold check
  const currentlyCw = THREE.ShapeUtils.isClockWise(pts);
  if ((!isHole && !currentlyCw) || (isHole && currentlyCw)) {
    pts.reverse();
  }

  if (bevelSize > 1e-4 && pts.length > 4) {
    const maxEdgeCollapse = Math.max(bevelSize * 2.4, 0.45);
    const tinyFoldLen = Math.min(0.06, bevelSize * 0.12);
    const sharpFoldCos = Math.cos(THREE.MathUtils.degToRad(58));
    const maxIters = pts.length;
    for (let iter = 0; iter < maxIters && pts.length > 4; iter++) {
      const n = pts.length;
      const offsets: THREE.Vector2[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const prev = pts[(i - 1 + n) % n];
        const curr = pts[i];
        const next = pts[(i + 1) % n];
        const bv = computeBevelVector(curr, prev, next);
        offsets[i] = curr.clone().addScaledVector(bv, bevelSize);
      }

      let badIndex = -1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const dx = pts[j].x - pts[i].x;
        const dy = pts[j].y - pts[i].y;
        const edgeLen = Math.hypot(dx, dy);
        const odx = offsets[j].x - offsets[i].x;
        const ody = offsets[j].y - offsets[i].y;

        if (dx * odx + dy * ody <= 0 && edgeLen <= maxEdgeCollapse) {
          const prevI = pts[(i - 1 + n) % n];
          const nextJ = pts[(j + 1) % n];
          const aiLen = Math.max(1e-5, prevI.distanceTo(pts[i]));
          const bjLen = Math.max(1e-5, pts[j].distanceTo(nextJ));
          const elSafe = Math.max(1e-5, edgeLen);
          const dotI =
            ((pts[i].x - prevI.x) * dx + (pts[i].y - prevI.y) * dy) /
            (aiLen * elSafe);
          const dotJ =
            (dx * (nextJ.x - pts[j].x) + dy * (nextJ.y - pts[j].y)) /
            (elSafe * bjLen);
          const isSharpOrTiny =
            edgeLen <= tinyFoldLen ||
            dotI < sharpFoldCos ||
            dotJ < sharpFoldCos;
          if (!isSharpOrTiny) continue;

          badIndex = aiLen + edgeLen <= edgeLen + bjLen ? i : j;
          break;
        }
      }
      if (badIndex === -1) break;
      pts.splice(badIndex, 1);
    }
  }

  // Restore standard Shape winding (CCW outer, CW holes)
  const finalCw = THREE.ShapeUtils.isClockWise(pts);
  if ((!isHole && finalCw) || (isHole && !finalCw)) {
    pts.reverse();
  }

  return pts;
}

/**
 * Extracts, normalizes to studio scale, pre-cleans SVG artifacts, runs the Clipper2
 * Smooth-Corner API (morphological closing + opening + Union manifold repair),
 * and returns one or more clean extrude-ready shape contours with paired holes.
 */
export function prepareCleanScaledContourShapes(
  shape: THREE.Shape,
  curveSegments: number,
  scaleFactor: number,
  bevelSizeStudio: number,
  cornerSmoothness = 55,
  preserveConcaveNotches = false,
): CleanExtrudeShapeData[] {
  const extracted = shape.extractPoints(curveSegments);
  const scaledOuter = extracted.shape.map(
    (p) => new THREE.Vector2(p.x * scaleFactor, p.y * scaleFactor),
  );
  // Stage 1: pre-clean loops, cusps, fins, and Bezier handle knots before Clipper2
  const preOuter = cleanContourPointsForExtrusion(
    scaledOuter,
    false,
    0,
    0.06,
    0,
    preserveConcaveNotches,
  );
  if (preOuter.length < 3) return [];

  const preHoles: THREE.Vector2[][] = [];
  for (const holePts of extracted.holes) {
    const scaledHole = holePts.map(
      (p) => new THREE.Vector2(p.x * scaleFactor, p.y * scaleFactor),
    );
    const cleanHole = cleanContourPointsForExtrusion(
      scaledHole,
      true,
      0,
      0.06,
      0,
      preserveConcaveNotches,
    );
    if (cleanHole.length >= 3) {
      preHoles.push(cleanHole);
    }
  }

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of preOuter) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const shapeSpan = Math.max(maxX - minX, maxY - minY);

  // Stage 2: Clipper2 NonZero Union + adaptive morphological Closing/Opening circular fillets
  const smoothedPolygons = smoothShapeWithClipper2Api(preOuter, preHoles, {
    cornerSmoothness,
    bevelSize: bevelSizeStudio,
    shapeSpan,
    minSpacing: 0.12,
    preserveConcaveGaps: preserveConcaveNotches,
  });

  // Stage 3: Post-Clipper polish & bevel-fold safety
  const results: CleanExtrudeShapeData[] = [];
  for (const poly of smoothedPolygons) {
    const finalOuter = finalizeClipperContourForExtrusion(
      poly.contour,
      false,
      bevelSizeStudio,
      cornerSmoothness,
      shapeSpan,
      preserveConcaveNotches,
    );
    if (finalOuter.length < 3) continue;

    const finalHoles: THREE.Vector2[][] = [];
    for (const h of poly.holes) {
      const fh = finalizeClipperContourForExtrusion(
        h,
        true,
        bevelSizeStudio,
        cornerSmoothness,
        shapeSpan,
        preserveConcaveNotches,
      );
      if (fh.length >= 3) {
        finalHoles.push(fh);
      }
    }
    results.push({ contour: finalOuter, holes: finalHoles });
  }

  return results;
}

/**
 * Extracts, normalizes to studio scale, cleans, and rounds corners of a Shape + its holes.
 */
export function prepareCleanScaledContours(
  shape: THREE.Shape,
  curveSegments: number,
  scaleFactor: number,
  bevelSizeStudio: number,
  cornerSmoothness = 55,
  preserveConcaveNotches = false,
): CleanExtrudeShapeData | null {
  const shapes = prepareCleanScaledContourShapes(
    shape,
    curveSegments,
    scaleFactor,
    bevelSizeStudio,
    cornerSmoothness,
    preserveConcaveNotches,
  );
  return shapes[0] ?? null;
}

/**
 * Computes per-vertex fold-clamped bevel vectors for a closed loop (CW outer or CCW hole)
 * with BOTH 1-hop convergence clamping AND multi-hop offset crossing prevention
 * so expanding bevels can NEVER invert or self-intersect across nearby edges.
 */
function hasLoopSelfIntersection(pts: THREE.Vector2[]): boolean {
  const n = pts.length;
  if (n < 4) return false;
  const segs: {
    idx: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    a: THREE.Vector2;
    b: THREE.Vector2;
  }[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    segs[i] = {
      idx: i,
      minX: a.x < b.x ? a.x : b.x,
      maxX: a.x > b.x ? a.x : b.x,
      minY: a.y < b.y ? a.y : b.y,
      maxY: a.y > b.y ? a.y : b.y,
      a,
      b,
    };
  }
  segs.sort((u, v) => u.minX - v.minX);
  for (let i = 0; i < n; i++) {
    const s1 = segs[i];
    for (let j = i + 1; j < n; j++) {
      const s2 = segs[j];
      if (s2.minX > s1.maxX) break;
      if (s2.maxY < s1.minY || s2.minY > s1.maxY) continue;
      const diff = Math.abs(s1.idx - s2.idx);
      if (diff <= 1 || diff === n - 1) continue;
      if (intersectSegments2D(s1.a, s1.b, s2.a, s2.b)) return true;
    }
  }
  return false;
}

function hasCrossLoopIntersection(loops: THREE.Vector2[][]): boolean {
  const segs: {
    loopIdx: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    a: THREE.Vector2;
    b: THREE.Vector2;
  }[] = [];
  for (let l = 0; l < loops.length; l++) {
    const p = loops[l];
    const len = p.length;
    if (len < 3) continue;
    for (let i = 0; i < len; i++) {
      const a = p[i];
      const b = p[(i + 1) % len];
      segs.push({
        loopIdx: l,
        minX: a.x < b.x ? a.x : b.x,
        maxX: a.x > b.x ? a.x : b.x,
        minY: a.y < b.y ? a.y : b.y,
        maxY: a.y > b.y ? a.y : b.y,
        a,
        b,
      });
    }
  }
  segs.sort((u, v) => u.minX - v.minX);
  const total = segs.length;
  for (let i = 0; i < total; i++) {
    const s1 = segs[i];
    for (let j = i + 1; j < total; j++) {
      const s2 = segs[j];
      if (s2.minX > s1.maxX) break;
      if (s1.loopIdx === s2.loopIdx) continue;
      if (s2.maxY < s1.minY || s2.minY > s1.maxY) continue;
      if (intersectSegments2D(s1.a, s1.b, s2.a, s2.b)) return true;
    }
  }
  return false;
}

function computeSafeBevelOffsets(
  loopPts: THREE.Vector2[],
  bevelSize: number,
  direction: 1 | -1 = 1,
): { vectors: THREE.Vector2[]; scales: Float32Array } {
  const n = loopPts.length;
  const vectors: THREE.Vector2[] = new Array(n);
  const scales = new Float32Array(n);
  scales.fill(bevelSize);

  for (let i = 0; i < n; i++) {
    const prev = loopPts[(i - 1 + n) % n];
    const curr = loopPts[i];
    const next = loopPts[(i + 1) % n];
    vectors[i] = computeBevelVector(curr, prev, next).multiplyScalar(direction);
  }

  if (bevelSize <= 1e-5) {
    return { vectors, scales };
  }

  // 1. 1-hop edge convergence clamp: (Q[j] - Q[i]) · (P[j] - P[i]) >= 0.25 * |P[j]-P[i]|^2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dpx = loopPts[j].x - loopPts[i].x;
    const dpy = loopPts[j].y - loopPts[i].y;
    const dpLenSq = dpx * dpx + dpy * dpy;
    if (dpLenSq < 1e-8) continue;

    const dvx = vectors[j].x - vectors[i].x;
    const dvy = vectors[j].y - vectors[i].y;
    const dotDpDv = dpx * dvx + dpy * dvy;

    if (dotDpDv < -1e-8) {
      const sLimit = Math.max(0, (dpLenSq * 0.75) / -dotDpDv);
      if (sLimit < scales[i]) scales[i] = sLimit;
      if (sLimit < scales[j]) scales[j] = sLimit;
    }
  }

  // 2. Multi-hop local offset self-intersection guard (prevents bevel loops across thin necks/legs)
  if (n >= 6) {
    const hopCap = direction < 0 ? 48 : 32;
    const maxHop = Math.min(hopCap, Math.floor(n / 2));
    const q = new Array<THREE.Vector2>(n);
    for (let i = 0; i < n; i++) {
      q[i] = loopPts[i].clone().addScaledVector(vectors[i], scales[i]);
    }

    for (let pass = 0; pass < 8; pass++) {
      let hadCrossing = false;
      for (let i = 0; i < n; i++) {
        const iNext = (i + 1) % n;
        for (let hop = 2; hop <= maxHop; hop++) {
          const j = (i + hop) % n;
          const jNext = (j + 1) % n;
          if (jNext === i) continue;

          if (intersectSegments2D(q[i], q[iNext], q[j], q[jNext])) {
            hadCrossing = true;
            for (let step = 0; step <= hop + 1; step++) {
              const idx = (i + step) % n;
              scales[idx] *= 0.55;
              q[idx]
                .copy(loopPts[idx])
                .addScaledVector(vectors[idx], scales[idx]);
            }
          }
        }
      }
      if (!hadCrossing) break;
    }
  }

  // 3. Geodesic Lipschitz taper + downward-only smoothing so clamped corners ramp smoothly without wall trenches
  const edgeLens = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    edgeLens[i] = loopPts[i].distanceTo(loopPts[(i + 1) % n]);
  }
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      scales[next] = Math.min(scales[next], scales[i] + edgeLens[i] * 0.25);
    }
    for (let i = n - 1; i >= 0; i--) {
      const next = (i + 1) % n;
      scales[i] = Math.min(scales[i], scales[next] + edgeLens[i] * 0.25);
    }
  }
  for (let pass = 0; pass < 4 && n >= 4; pass++) {
    const smoothed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n;
      const next = (i + 1) % n;
      smoothed[i] = Math.min(
        scales[i],
        0.25 * scales[prev] + 0.5 * scales[i] + 0.25 * scales[next],
      );
    }
    scales.set(smoothed);
  }

  return { vectors, scales };
}

function subdivideClosedLoop(
  pts: THREE.Vector2[],
  maxSegLen: number,
  maxVerts = 480,
): THREE.Vector2[] {
  const n = pts.length;
  if (n < 3 || maxSegLen <= 1e-4) return pts;

  let totalExtra = 0;
  const subCounts = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const len = pts[i].distanceTo(pts[(i + 1) % n]);
    const steps = Math.max(1, Math.min(24, Math.ceil(len / maxSegLen)));
    subCounts[i] = steps;
    totalExtra += steps - 1;
  }

  if (n + totalExtra > maxVerts && totalExtra > 0) {
    const scaleDown = Math.max(0.2, (maxVerts - n) / totalExtra);
    for (let i = 0; i < n; i++) {
      subCounts[i] = Math.max(1, 1 + Math.floor((subCounts[i] - 1) * scaleDown));
    }
  }

  const out: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const steps = subCounts[i];
    out.push(a.clone());
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push(new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    }
  }
  return out;
}

function sampleSculptHeight(
  x: number,
  y: number,
  bounds: PlanarUvBounds,
  hf: SculptHeightField,
): number {
  const sizeX = Math.max(1e-4, bounds.maxX - bounds.minX);
  const sizeY = Math.max(1e-4, bounds.maxY - bounds.minY);
  const u = Math.max(0, Math.min(1, (x - bounds.minX) / sizeX));
  const v = Math.max(0, Math.min(1, (y - bounds.minY) / sizeY));

  const fx = u * Math.max(0, hf.width - 1);
  const fy = (1 - v) * Math.max(0, hf.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(hf.width - 1, x0 + 1);
  const y1 = Math.min(hf.height - 1, y0 + 1);
  const wx = fx - x0;
  const wy = fy - y0;

  const d = hf.data;
  const h00 = d[y0 * hf.width + x0] ?? 128;
  const h10 = d[y0 * hf.width + x1] ?? 128;
  const h01 = d[y1 * hf.width + x0] ?? 128;
  const h11 = d[y1 * hf.width + x1] ?? 128;

  const hByte =
    (h00 * (1 - wx) + h10 * wx) * (1 - wy) +
    (h01 * (1 - wx) + h11 * wx) * wy;
  return hByte / 255;
}

function distToSegment2DSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) {
    const ox = px - ax;
    const oy = py - ay;
    return ox * ox + oy * oy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ox = px - cx;
  const oy = py - cy;
  return ox * ox + oy * oy;
}

/**
 * Refines Earcut cap triangulation via Red-Green midpoint subdivision (zero T-junctions),
 * Delaunay edge flipping, boundary-pinned Laplacian smoothing, C1 boundary-tapered heightfield
 * displacement, and Z-Laplacian + slope clamping so both front/back caps sculpt into
 * porcelain-smooth, watertight 3D domes & cavities with zero rim sawtooth or folded tears.
 */
function buildAndEmitSculptedCaps(
  capContour: THREE.Vector2[],
  capHoles: THREE.Vector2[][],
  faces: number[][],
  targetEdge: number,
  uvBounds: PlanarUvBounds,
  heightField: SculptHeightField | undefined,
  sculptAmount: number,
  overallSpan: number,
  depth: number,
  frontZ: number,
  backZ: number,
  bevelSize: number,
  sculptMode: 'soft-dome' | 'sculpted',
  pushTri: (
    groupIdx: 0 | 1 | 2 | 3,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ) => void,
  pushCapNormals?: (
    groupIdx: 0 | 1,
    nax: number, nay: number, naz: number,
    nbx: number, nby: number, nbz: number,
    ncx: number, ncy: number, ncz: number,
  ) => void,
): void {
  interface MeshVert {
    x: number;
    y: number;
    boundary: boolean;
  }

  interface BoundarySeg {
    ax: number;
    ay: number;
    bx: number;
    by: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }

  const verts: MeshVert[] = [];
  const boundaryEdgeSet = new Set<string>();
  const boundarySegs: BoundarySeg[] = [];
  const edgeKey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const loops = [capContour, ...capHoles];
  for (const loop of loops) {
    const baseIdx = verts.length;
    const len = loop.length;
    for (let i = 0; i < len; i++) {
      const p = loop[i];
      const q = loop[(i + 1) % len];
      verts.push({ x: p.x, y: p.y, boundary: true });
      boundaryEdgeSet.add(edgeKey(baseIdx + i, baseIdx + ((i + 1) % len)));
      boundarySegs.push({
        ax: p.x,
        ay: p.y,
        bx: q.x,
        by: q.y,
        minX: Math.min(p.x, q.x),
        maxX: Math.max(p.x, q.x),
        minY: Math.min(p.y, q.y),
        maxY: Math.max(p.y, q.y),
      });
    }
  }

  let tris: [number, number, number][] = [];
  for (let f = 0; f < faces.length; f++) {
    const [i0, i1, i2] = faces[f];
    const p0 = verts[i0];
    const p1 = verts[i1];
    const p2 = verts[i2];
    if (!p0 || !p1 || !p2) continue;
    const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (cross >= 0) tris.push([i0, i1, i2]);
    else tris.push([i0, i2, i1]);
  }
  if (tris.length === 0) return;

  // 1. Watertight Red-Green interior edge-midpoint refinement
  const edgeThreshSq = (targetEdge * 1.24) ** 2;
  const maxVertBudget = 4400;
  for (let round = 0; round < 5 && verts.length < maxVertBudget; round++) {
    const midpoints = new Map<string, number>();
    const splitIfLong = (u: number, v: number): number => {
      const k = edgeKey(u, v);
      const existing = midpoints.get(k);
      if (existing !== undefined) return existing;
      if (boundaryEdgeSet.has(k)) return -1;
      const dx = verts[u].x - verts[v].x;
      const dy = verts[u].y - verts[v].y;
      if (dx * dx + dy * dy <= edgeThreshSq) return -1;
      const midIdx = verts.length;
      verts.push({
        x: (verts[u].x + verts[v].x) * 0.5,
        y: (verts[u].y + verts[v].y) * 0.5,
        boundary: false,
      });
      midpoints.set(k, midIdx);
      return midIdx;
    };

    const nextTris: [number, number, number][] = [];
    let anySplit = false;

    for (let t = 0; t < tris.length; t++) {
      const [a, b, c] = tris[t];
      const mab = verts.length < maxVertBudget ? splitIfLong(a, b) : -1;
      const mbc = verts.length < maxVertBudget ? splitIfLong(b, c) : -1;
      const mca = verts.length < maxVertBudget ? splitIfLong(c, a) : -1;
      const mask = (mab >= 0 ? 1 : 0) | (mbc >= 0 ? 2 : 0) | (mca >= 0 ? 4 : 0);
      if (mask === 0) {
        nextTris.push([a, b, c]);
        continue;
      }
      anySplit = true;
      if (mask === 7) {
        nextTris.push([a, mab, mca], [mab, b, mbc], [mca, mbc, c], [mab, mbc, mca]);
      } else if (mask === 1) {
        nextTris.push([a, mab, c], [mab, b, c]);
      } else if (mask === 2) {
        nextTris.push([a, b, mbc], [a, mbc, c]);
      } else if (mask === 4) {
        nextTris.push([a, b, mca], [mca, b, c]);
      } else if (mask === 3) {
        const d1 = (verts[a].x - verts[mbc].x) ** 2 + (verts[a].y - verts[mbc].y) ** 2;
        const d2 = (verts[c].x - verts[mab].x) ** 2 + (verts[c].y - verts[mab].y) ** 2;
        nextTris.push([mab, b, mbc]);
        if (d1 <= d2) nextTris.push([a, mab, mbc], [a, mbc, c]);
        else nextTris.push([a, mab, c], [mab, mbc, c]);
      } else if (mask === 5) {
        const d1 = (verts[b].x - verts[mca].x) ** 2 + (verts[b].y - verts[mca].y) ** 2;
        const d2 = (verts[c].x - verts[mab].x) ** 2 + (verts[c].y - verts[mab].y) ** 2;
        nextTris.push([a, mab, mca]);
        if (d1 <= d2) nextTris.push([mab, b, mca], [b, c, mca]);
        else nextTris.push([mab, b, c], [mab, c, mca]);
      } else {
        const d1 = (verts[a].x - verts[mbc].x) ** 2 + (verts[a].y - verts[mbc].y) ** 2;
        const d2 = (verts[b].x - verts[mca].x) ** 2 + (verts[b].y - verts[mca].y) ** 2;
        nextTris.push([mca, mbc, c]);
        if (d1 <= d2) nextTris.push([a, b, mbc], [a, mbc, mca]);
        else nextTris.push([a, b, mca], [b, mbc, mca]);
      }
    }

    tris = nextTris;
    if (!anySplit) break;
  }

  // 2. Interior Lawson Delaunay edge flips to eliminate skinny Earcut sliver triangles
  const triCross = (a: number, b: number, c: number) =>
    (verts[b].x - verts[a].x) * (verts[c].y - verts[a].y) -
    (verts[b].y - verts[a].y) * (verts[c].x - verts[a].x);

  const inCircumcircle = (a: number, b: number, c: number, d: number): boolean => {
    const ax = verts[a].x - verts[d].x;
    const ay = verts[a].y - verts[d].y;
    const bx = verts[b].x - verts[d].x;
    const by = verts[b].y - verts[d].y;
    const cx = verts[c].x - verts[d].x;
    const cy = verts[c].y - verts[d].y;
    const det =
      (ax * ax + ay * ay) * (bx * cy - cx * by) -
      (bx * bx + by * by) * (ax * cy - cx * ay) +
      (cx * cx + cy * cy) * (ax * by - bx * ay);
    return det > 1e-6;
  };

  for (let pass = 0; pass < 10; pass++) {
    const allEdges = new Set<string>();
    const adj = new Map<string, { t: number; opp: number; u: number; v: number }[]>();
    for (let t = 0; t < tris.length; t++) {
      const [i0, i1, i2] = tris[t];
      const edges: [number, number, number][] = [
        [i0, i1, i2],
        [i1, i2, i0],
        [i2, i0, i1],
      ];
      for (const [u, v, opp] of edges) {
        const k = edgeKey(u, v);
        allEdges.add(k);
        if (boundaryEdgeSet.has(k)) continue;
        let list = adj.get(k);
        if (!list) {
          list = [];
          adj.set(k, list);
        }
        list.push({ t, opp, u, v });
      }
    }

    const touched = new Uint8Array(tris.length);
    let flipped = 0;
    adj.forEach((pair) => {
      if (pair.length !== 2) return;
      const e1 = pair[0];
      const e2 = pair[1];
      if (touched[e1.t] || touched[e2.t]) return;
      if (e1.opp === e2.opp) return;
      const newKey = edgeKey(e1.opp, e2.opp);
      if (allEdges.has(newKey)) return;
      if (triCross(e1.opp, e1.u, e1.v) <= 1e-6) return;
      if (!inCircumcircle(e1.opp, e1.u, e1.v, e2.opp)) return;
      if (
        triCross(e1.opp, e1.u, e2.opp) > 1e-5 &&
        triCross(e1.opp, e2.opp, e1.v) > 1e-5
      ) {
        tris[e1.t] = [e1.opp, e1.u, e2.opp];
        tris[e2.t] = [e1.opp, e2.opp, e1.v];
        allEdges.add(newKey);
        touched[e1.t] = 1;
        touched[e2.t] = 1;
        flipped++;
      }
    });
    if (flipped === 0) break;
  }

  // 3. Boundary-pinned Laplacian XY relaxation (with fold-safety check)
  const vCount = verts.length;
  const incidentTris: number[][] = Array.from({ length: vCount }, () => []);
  const neighborLists: number[][] = Array.from({ length: vCount }, () => []);
  const neighborSets: Set<number>[] = Array.from({ length: vCount }, () => new Set<number>());
  for (let t = 0; t < tris.length; t++) {
    const [a, b, c] = tris[t];
    incidentTris[a].push(t);
    incidentTris[b].push(t);
    incidentTris[c].push(t);
    neighborSets[a].add(b); neighborSets[a].add(c);
    neighborSets[b].add(a); neighborSets[b].add(c);
    neighborSets[c].add(a); neighborSets[c].add(b);
  }
  for (let vi = 0; vi < vCount; vi++) {
    neighborLists[vi] = Array.from(neighborSets[vi]);
  }

  const xySmoothPasses = sculptMode === 'soft-dome' || !heightField ? 8 : 4;
  for (let pass = 0; pass < xySmoothPasses; pass++) {
    for (let vi = 0; vi < vCount; vi++) {
      const v = verts[vi];
      if (v.boundary) continue;
      const nbrs = neighborLists[vi];
      if (nbrs.length < 3) continue;
      let sx = 0, sy = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const nv = verts[nbrs[k]];
        sx += nv.x;
        sy += nv.y;
      }
      const candX = v.x * 0.5 + (sx / nbrs.length) * 0.5;
      const candY = v.y * 0.5 + (sy / nbrs.length) * 0.5;
      const oldX = v.x;
      const oldY = v.y;
      v.x = candX;
      v.y = candY;
      let valid = true;
      const inc = incidentTris[vi];
      for (let k = 0; k < inc.length; k++) {
        const [a, b, c] = tris[inc[k]];
        if (triCross(a, b, c) <= 1e-6) {
          valid = false;
          break;
        }
      }
      if (!valid) {
        v.x = oldX;
        v.y = oldY;
      }
    }
  }

  // 4. Compute exact distance to nearest cap/hole boundary segment for C1 smooth rim tapering
  const isSoftDome = sculptMode === 'soft-dome' || !heightField;
  const rimRamp = isSoftDome
    ? Math.max(bevelSize * 2.8, overallSpan * 0.28, 6.0)
    : Math.max(bevelSize * 2.4, overallSpan * 0.08, 2.4);
  const rimRampSq = rimRamp * rimRamp;
  const boundaryDist = new Float32Array(vCount);
  let maxBoundaryDist = 0;
  for (let i = 0; i < vCount; i++) {
    const v = verts[i];
    if (v.boundary) {
      boundaryDist[i] = 0;
      continue;
    }
    let bestSq = rimRampSq;
    for (let s = 0; s < boundarySegs.length; s++) {
      const seg = boundarySegs[s];
      // Fast AABB lower-bound reject
      const dxBox = v.x < seg.minX ? seg.minX - v.x : v.x > seg.maxX ? v.x - seg.maxX : 0;
      const dyBox = v.y < seg.minY ? seg.minY - v.y : v.y > seg.maxY ? v.y - seg.maxY : 0;
      if (dxBox * dxBox + dyBox * dyBox >= bestSq) continue;
      const dSq = distToSegment2DSq(v.x, v.y, seg.ax, seg.ay, seg.bx, seg.by);
      if (dSq < bestSq) bestSq = dSq;
    }
    const d = Math.sqrt(bestSq);
    boundaryDist[i] = d;
    if (d > maxBoundaryDist) maxBoundaryDist = d;
  }

  // 5. Compute smooth 3D cap elevation:
  //    - 'soft-dome': C-infinity smooth elliptic Poisson membrane (∇²u = -1, u=0 on boundary)
  //      so large round dials, bells & thin handles puff like glass cushions with ZERO medial-axis diagonal creases!
  //    - 'sculpted': volumetric heightfield with C1 smoothstep rim envelope
  const hasSubjectRelief =
    isSoftDome &&
    Boolean(
      heightField &&
        heightField.width > 0 &&
        heightField.height > 0 &&
        heightField.data.length > 0,
    );
  const sculptScale = Math.max(0, Math.min(1, sculptAmount));
  const effectiveDomeRamp = isSoftDome
    ? Math.min(rimRamp, Math.max(2.6, maxBoundaryDist * 0.98))
    : rimRamp;
  const frontPuffMax = isSoftDome
    ? hasSubjectRelief
      ? Math.min(
          depth * 0.72,
          overallSpan * 0.14,
          Math.max(effectiveDomeRamp * 0.44, depth * 0.48),
        ) * sculptScale
      : Math.min(depth * 0.52, overallSpan * 0.088, effectiveDomeRamp * 0.28) * sculptScale
    : Math.min(depth * 0.68, overallSpan * 0.125) * sculptScale;
  const cavityRecessMax = hasSubjectRelief
    ? Math.min(depth * 0.48, overallSpan * 0.09) * sculptScale
    : Math.min(depth * 0.42, overallSpan * 0.072) * sculptScale;
  const minClearanceZ = Math.max(0.8, depth * 0.2);

  let samplePoissonDome: ((x: number, y: number) => number) | null = null;
  let poissonEps = 0.5;
  if (isSoftDome && tris.length > 0 && frontPuffMax > 1e-4) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < vCount; i++) {
      const v = verts[i];
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
    const spanX = Math.max(1e-3, maxX - minX);
    const spanY = Math.max(1e-3, maxY - minY);
    const maxSpan = Math.max(spanX, spanY);
    const gridMax = 72;
    const gw = Math.max(20, Math.min(gridMax, Math.round((spanX / maxSpan) * (gridMax - 4)) + 4));
    const gh = Math.max(20, Math.min(gridMax, Math.round((spanY / maxSpan) * (gridMax - 4)) + 4));
    const padX = (maxSpan / (gridMax - 4)) * 2;
    const padY = padX;
    const gMinX = minX - padX;
    const gMinY = minY - padY;
    const cellW = (spanX + padX * 2) / (gw - 1);
    const cellH = (spanY + padY * 2) / (gh - 1);
    poissonEps = Math.max(cellW, cellH) * 1.15;
    const inside = new Uint8Array(gw * gh);

    // Rasterize cap triangles onto grid (1 = strictly inside cap, 0 = outside or hole)
    for (let t = 0; t < tris.length; t++) {
      const p0 = verts[tris[t][0]];
      const p1 = verts[tris[t][1]];
      const p2 = verts[tris[t][2]];
      const x0 = Math.max(1, Math.floor((Math.min(p0.x, p1.x, p2.x) - gMinX) / cellW));
      const x1 = Math.min(gw - 2, Math.ceil((Math.max(p0.x, p1.x, p2.x) - gMinX) / cellW));
      const y0 = Math.max(1, Math.floor((Math.min(p0.y, p1.y, p2.y) - gMinY) / cellH));
      const y1 = Math.min(gh - 2, Math.ceil((Math.max(p0.y, p1.y, p2.y) - gMinY) / cellH));
      const denom = (p1.y - p2.y) * (p0.x - p2.x) + (p2.x - p1.x) * (p0.y - p2.y);
      if (Math.abs(denom) < 1e-9) continue;
      for (let gy = y0; gy <= y1; gy++) {
        const py = gMinY + gy * cellH;
        const rowOff = gy * gw;
        for (let gx = x0; gx <= x1; gx++) {
          if (inside[rowOff + gx]) continue;
          const px = gMinX + gx * cellW;
          const a = ((p1.y - p2.y) * (px - p2.x) + (p2.x - p1.x) * (py - p2.y)) / denom;
          if (a < -1e-4) continue;
          const b = ((p2.y - p0.y) * (px - p2.x) + (p0.x - p2.x) * (py - p2.y)) / denom;
          if (b < -1e-4 || a + b > 1.0001) continue;
          inside[rowOff + gx] = 1;
        }
      }
    }

    // Solve Δu = -1 inside with u = 0 outside using fast Gauss-Seidel SOR
    const u = new Float32Array(gw * gh);
    const omega = 1.72;
    for (let iter = 0; iter < 52; iter++) {
      for (let gy = 1; gy < gh - 1; gy++) {
        const row = gy * gw;
        for (let gx = 1; gx < gw - 1; gx++) {
          const p = row + gx;
          if (!inside[p]) continue;
          const target = 0.25 * (u[p - 1] + u[p + 1] + u[p - gw] + u[p + gw] + 1);
          u[p] += omega * (target - u[p]);
        }
      }
    }

    // 4 separable [1,2,1]/4 binomial smoothing passes erase diagonal raster staircasing & rim kinks
    const tmp = new Float32Array(gw * gh);
    for (let pass = 0; pass < 4; pass++) {
      for (let gy = 1; gy < gh - 1; gy++) {
        const row = gy * gw;
        for (let gx = 1; gx < gw - 1; gx++) {
          const p = row + gx;
          tmp[p] = inside[p] ? 0.25 * u[p - 1] + 0.5 * u[p] + 0.25 * u[p + 1] : 0;
        }
      }
      for (let gy = 1; gy < gh - 1; gy++) {
        const row = gy * gw;
        for (let gx = 1; gx < gw - 1; gx++) {
          const p = row + gx;
          u[p] = inside[p] ? 0.25 * tmp[p - gw] + 0.5 * tmp[p] + 0.25 * tmp[p + gw] : 0;
        }
      }
    }

    let maxU = 1e-6;
    for (let i = 0; i < u.length; i++) {
      if (u[i] > maxU) maxU = u[i];
    }
    const invMaxU = 1 / maxU;
    samplePoissonDome = (x: number, y: number): number => {
      const fx = Math.max(0, Math.min(gw - 1.001, (x - gMinX) / cellW));
      const fy = Math.max(0, Math.min(gh - 1.001, (y - gMinY) / cellH));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const wx = fx - x0;
      const wy = fy - y0;
      const r0 = y0 * gw;
      const r1 = (y0 + 1) * gw;
      const v00 = u[r0 + x0];
      const v10 = u[r0 + x0 + 1];
      const v01 = u[r1 + x0];
      const v11 = u[r1 + x0 + 1];
      const raw = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
      const h = Math.max(0, Math.min(1, raw * invMaxU));
      // C1 smoothstep cushion profile: exact 0 slope at boundary seam AND exact 0 slope at crown
      return h * h * (3 - 2 * h);
    };
  }

  const zFront = new Float32Array(vCount);
  const zBack = new Float32Array(vCount);

  for (let i = 0; i < vCount; i++) {
    const v = verts[i];
    if (v.boundary) {
      zFront[i] = frontZ;
      zBack[i] = backZ;
      continue;
    }
    if (isSoftDome) {
      const dome = samplePoissonDome
        ? samplePoissonDome(v.x, v.y)
        : (() => {
            const t = Math.min(1, boundaryDist[i] / effectiveDomeRamp);
            return t * t * (3 - 2 * t);
          })();
      if (hasSubjectRelief && heightField) {
        // Hybrid volumetric 3D: plump Poisson pillow dome combined with smooth subject relief
        // (raised rims/bezels/bells, recessed interior clock dial cavity, raised details).
        const u = Math.min(1, boundaryDist[i] / Math.max(1.2, rimRamp * 0.72));
        const rimEnv = u * u * (3 - 2 * u);
        const h = sampleSculptHeight(v.x, v.y, uvBounds, heightField);
        const delta = (h - 0.5) * 2 * rimEnv;
        const reliefDz =
          delta >= 0 ? delta * frontPuffMax * 0.92 : delta * cavityRecessMax;
        const dzFront = dome * frontPuffMax * 0.58 + reliefDz;
        const dzBack = dome * frontPuffMax * 0.74;
        const zb = backZ - dzBack;
        const zf = Math.max(zb + minClearanceZ, frontZ + dzFront);
        zFront[i] = zf;
        zBack[i] = zb;
        continue;
      }
      const dzFront = dome * frontPuffMax;
      const dzBack = dzFront * 0.72;
      const zb = backZ - dzBack;
      const zf = Math.max(zb + minClearanceZ, frontZ + dzFront);
      zFront[i] = zf;
      zBack[i] = zb;
      continue;
    }
    const u = Math.min(1, boundaryDist[i] / rimRamp);
    const rimEnv = u * u * (3 - 2 * u); // C1 smoothstep: 0 value and 0 slope right at bevel seam

    const h = sampleSculptHeight(v.x, v.y, uvBounds, heightField);
    const delta = (h - 0.5) * 2 * rimEnv;
    const dzFront = delta >= 0 ? delta * frontPuffMax : delta * cavityRecessMax;
    const dzBack = Math.max(0, delta) * frontPuffMax * 0.62;

    const zb = backZ - dzBack;
    const zf = Math.max(zb + minClearanceZ, frontZ + dzFront);
    zFront[i] = zf;
    zBack[i] = zb;
  }

  if (!isSoftDome || hasSubjectRelief) {
    // 6. Boundary-pinned Z-Laplacian smoothing for porcelain-smooth subject relief
    const smoothPasses = hasSubjectRelief ? 8 : 4;
    const lapSelf = hasSubjectRelief ? 0.36 : 0.42;
    const lapNbr = 1 - lapSelf;
    const zFrontTmp = new Float32Array(vCount);
    const zBackTmp = new Float32Array(vCount);
    for (let pass = 0; pass < smoothPasses; pass++) {
      const sf = pass % 2 === 0 ? zFront : zFrontTmp;
      const df = pass % 2 === 0 ? zFrontTmp : zFront;
      const sb = pass % 2 === 0 ? zBack : zBackTmp;
      const db = pass % 2 === 0 ? zBackTmp : zBack;
      for (let i = 0; i < vCount; i++) {
        if (verts[i].boundary) {
          df[i] = frontZ;
          db[i] = backZ;
          continue;
        }
        const nbrs = neighborLists[i];
        if (nbrs.length === 0) {
          df[i] = sf[i];
          db[i] = sb[i];
          continue;
        }
        let sumF = 0;
        let sumB = 0;
        for (let k = 0; k < nbrs.length; k++) {
          const ni = nbrs[k];
          sumF += sf[ni];
          sumB += sb[ni];
        }
        df[i] = sf[i] * lapSelf + (sumF / nbrs.length) * lapNbr;
        db[i] = sb[i] * lapSelf + (sumB / nbrs.length) * lapNbr;
      }
    }

    // 7. Edge slope clamping so no steep relief cliff or folded sliver can form
    const maxSlope = hasSubjectRelief ? 0.85 : 0.68;
    const edgePairs: [number, number, number][] = [];
    const seenEdge = new Set<string>();
    for (let t = 0; t < tris.length; t++) {
      const [a, b, c] = tris[t];
      const triEdges: [number, number][] = [[a, b], [b, c], [c, a]];
      for (const [u, v] of triEdges) {
        const k = edgeKey(u, v);
        if (seenEdge.has(k)) continue;
        seenEdge.add(k);
        const len2d = Math.hypot(verts[u].x - verts[v].x, verts[u].y - verts[v].y);
        if (len2d > 1e-4) edgePairs.push([u, v, len2d * maxSlope]);
      }
    }

    const minFrontZ = frontZ - Math.max(0, depth - minClearanceZ);
    for (let i = 0; i < vCount; i++) {
      if (zFront[i] < minFrontZ) zFront[i] = minFrontZ;
      if (zBack[i] > backZ) zBack[i] = backZ;
    }

    for (let i = 0; i < vCount; i++) {
      if (verts[i].boundary) continue;
      const maxRimDz = boundaryDist[i] * maxSlope;
      if (zFront[i] > frontZ + maxRimDz) zFront[i] = frontZ + maxRimDz;
      if (zFront[i] < frontZ - maxRimDz) zFront[i] = frontZ - maxRimDz;
      if (zBack[i] < backZ - maxRimDz) zBack[i] = backZ - maxRimDz;
    }

    const clampArraySlope = (arr: Float32Array, pinVal: number) => {
      for (let pass = 0; pass < 32; pass++) {
        let anyChanged = false;
        const forward = pass % 2 === 0;
        const start = forward ? 0 : edgePairs.length - 1;
        const end = forward ? edgePairs.length : -1;
        const step = forward ? 1 : -1;
        for (let e = start; e !== end; e += step) {
          const [u, v, maxDz] = edgePairs[e];
          const diff = arr[v] - arr[u];
          if (Math.abs(diff) <= maxDz + 1e-7) continue;
          const uPin = verts[u].boundary;
          const vPin = verts[v].boundary;
          if (uPin && vPin) continue;
          anyChanged = true;
          const sgn = diff > 0 ? 1 : -1;
          if (uPin) {
            arr[v] = arr[u] + sgn * maxDz;
          } else if (vPin) {
            arr[u] = arr[v] - sgn * maxDz;
          } else if (Math.abs(arr[v] - pinVal) >= Math.abs(arr[u] - pinVal)) {
            arr[v] = arr[u] + sgn * maxDz;
          } else {
            arr[u] = arr[v] - sgn * maxDz;
          }
        }
        if (!anyChanged) break;
      }
    };
    clampArraySlope(zFront, frontZ);
    clampArraySlope(zBack, backZ);
  }

  for (let i = 0; i < vCount; i++) {
    if (zFront[i] < zBack[i] + minClearanceZ) {
      zFront[i] = zBack[i] + minClearanceZ;
    }
  }

  // Analytical C2-smooth vertex normals from the Poisson dome gradient (zero triangle-edge creases)
  let fnxArr: Float32Array | null = null;
  let fnyArr: Float32Array | null = null;
  let fnzArr: Float32Array | null = null;
  let bnxArr: Float32Array | null = null;
  let bnyArr: Float32Array | null = null;
  let bnzArr: Float32Array | null = null;
  if (isSoftDome && pushCapNormals) {
    fnxArr = new Float32Array(vCount);
    fnyArr = new Float32Array(vCount);
    fnzArr = new Float32Array(vCount);
    bnxArr = new Float32Array(vCount);
    bnyArr = new Float32Array(vCount);
    bnzArr = new Float32Array(vCount);
    const sampleEps = poissonEps * 1.65;
    const inv2Eps = 1 / Math.max(1e-4, 2 * sampleEps);
    const fadeDist = Math.max(bevelSize * 2.4, sampleEps * 4.2, overallSpan * 0.085);
    for (let i = 0; i < vCount; i++) {
      const v = verts[i];
      if (v.boundary || !samplePoissonDome) {
        fnxArr[i] = 0; fnyArr[i] = 0; fnzArr[i] = 1;
        bnxArr[i] = 0; bnyArr[i] = 0; bnzArr[i] = -1;
        continue;
      }
      const dzdx = (samplePoissonDome(v.x + sampleEps, v.y) - samplePoissonDome(v.x - sampleEps, v.y)) * inv2Eps * frontPuffMax;
      const dzdy = (samplePoissonDome(v.x, v.y + sampleEps) - samplePoissonDome(v.x, v.y - sampleEps)) * inv2Eps * frontPuffMax;
      const fadeRaw = Math.max(0, Math.min(1, boundaryDist[i] / fadeDist));
      const fade = fadeRaw * fadeRaw * (3 - 2 * fadeRaw);
      const gx = -dzdx * fade;
      const gy = -dzdy * fade;
      const fLen = Math.hypot(gx, gy, 1) || 1;
      fnxArr[i] = gx / fLen;
      fnyArr[i] = gy / fLen;
      fnzArr[i] = 1 / fLen;
      const bgx = gx * 0.72;
      const bgy = gy * 0.72;
      const bLen = Math.hypot(bgx, bgy, 1) || 1;
      bnxArr[i] = bgx / bLen;
      bnyArr[i] = bgy / bLen;
      bnzArr[i] = -1 / bLen;
    }
  }

  // 8. Emit sculpted front (Group 0) and back (Group 1) cap triangles
  for (let t = 0; t < tris.length; t++) {
    const [i0, i1, i2] = tris[t];
    const p0 = verts[i0], p1 = verts[i1], p2 = verts[i2];
    pushTri(0, p0.x, p0.y, zFront[i0], p1.x, p1.y, zFront[i1], p2.x, p2.y, zFront[i2]);
    pushTri(1, p2.x, p2.y, zBack[i2], p1.x, p1.y, zBack[i1], p0.x, p0.y, zBack[i0]);
    if (pushCapNormals && fnxArr && fnyArr && fnzArr && bnxArr && bnyArr && bnzArr) {
      pushCapNormals(
        0,
        fnxArr[i0], fnyArr[i0], fnzArr[i0],
        fnxArr[i1], fnyArr[i1], fnzArr[i1],
        fnxArr[i2], fnyArr[i2], fnzArr[i2],
      );
      pushCapNormals(
        1,
        bnxArr[i2], bnyArr[i2], bnzArr[i2],
        bnxArr[i1], bnyArr[i1], bnzArr[i1],
        bnxArr[i0], bnyArr[i0], bnzArr[i0],
      );
    }
  }
}

/**
 * Self-intersection-free 3D extrusion builder with direct 4-zone material grouping:
 * 0 = Front cap, 1 = Back cap, 2 = Side walls, 3 = Bevel chamfers.
 * Eliminates Three.js ExtrudeGeometry bevel flips and applies smooth creased normals.
 */
export function createCleanExtrudeGeometry(
  shapes: CleanExtrudeShapeData[],
  options: CleanExtrudeOptions,
  uvProjectionBounds?: PlanarUvBounds,
): THREE.BufferGeometry {
  const depth = Math.max(0.1, options.depth);
  const bevelActive =
    options.bevelEnabled &&
    options.bevelThickness > 0 &&
    options.bevelSize > 0 &&
    options.bevelSegments > 0;
  const bevelThickness = bevelActive ? options.bevelThickness : 0;
  const bevelSize = bevelActive ? options.bevelSize : 0;
  const bevelSegs = bevelActive ? Math.max(1, Math.round(options.bevelSegments)) : 0;
  const frontBevelActive = bevelActive && options.frontBevelEnabled !== false;
  const backBevelActive = bevelActive && options.backBevelEnabled !== false;

  const sculptHeightField = options.sculptHeightField;
  const sculptAmount = Math.max(0, Math.min(1, options.sculptAmount ?? 0.65));
  const sculptMode: 'soft-dome' | 'sculpted' =
    options.sculptMode === 'soft-dome' ? 'soft-dome' : 'sculpted';
  const hasHeightField = Boolean(
    sculptHeightField &&
      sculptHeightField.width > 0 &&
      sculptHeightField.height > 0 &&
      sculptHeightField.data.length > 0,
  );
  const sculptActive =
    sculptAmount > 0.01 && (sculptMode === 'soft-dome' || hasHeightField);

  // Fallback XY bounds for heightfield lookup if caller didn't pass explicit uvProjectionBounds
  let activeUvBounds = uvProjectionBounds;
  if (sculptActive && !activeUvBounds) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of shapes) {
      for (const p of s.contour) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
    activeUvBounds =
      Number.isFinite(minX) && maxX > minX && maxY > minY
        ? { minX, maxX, minY, maxY }
        : { minX: -22, maxX: 22, minY: -22, maxY: 22 };
  }
  const overallUvSpan = activeUvBounds
    ? Math.max(activeUvBounds.maxX - activeUvBounds.minX, activeUvBounds.maxY - activeUvBounds.minY, 1)
    : 44;

  // Group vertex buffers: [front, back, side, bevel]
  const groupPos: [number[], number[], number[], number[]] = [[], [], [], []];
  const useAnalyticalCapNormals =
    sculptActive && sculptMode === 'soft-dome' && !hasHeightField;
  const groupCapNorm: [number[], number[]] = [[], []];

  const pushTri = (
    groupIdx: 0 | 1 | 2 | 3,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ) => {
    groupPos[groupIdx].push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  const pushCapNormals = (
    groupIdx: 0 | 1,
    nax: number, nay: number, naz: number,
    nbx: number, nby: number, nbz: number,
    ncx: number, ncy: number, ncz: number,
  ) => {
    groupCapNorm[groupIdx].push(nax, nay, naz, nbx, nby, nbz, ncx, ncy, ncz);
  };

  const flushInset = Boolean(options.flushContourBevel && bevelActive);

  for (const shapeData of shapes) {
    let contour = shapeData.contour.map((p) => p.clone());
    if (contour.length < 3) continue;

    // Ensure CW outer contour and CCW holes
    if (!THREE.ShapeUtils.isClockWise(contour)) {
      contour.reverse();
    }
    let holes = shapeData.holes
      .filter((h) => h.length >= 3)
      .map((h) => {
        const copy = h.map((p) => p.clone());
        if (THREE.ShapeUtils.isClockWise(copy)) copy.reverse();
        return copy;
      });

    let targetCapEdge = 1.4;
    if (sculptActive) {
      let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity;
      for (const p of contour) {
        if (p.x < sMinX) sMinX = p.x;
        if (p.x > sMaxX) sMaxX = p.x;
        if (p.y < sMinY) sMinY = p.y;
        if (p.y > sMaxY) sMaxY = p.y;
      }
      const localSpan = Math.max(sMaxX - sMinX, sMaxY - sMinY, 0.5);
      const absArea = Math.abs(THREE.ShapeUtils.area(contour));
      const areaEdge = Math.sqrt(Math.max(1, absArea) / 620);
      targetCapEdge = Math.max(
        0.48,
        Math.min(1.55, Math.max(areaEdge, Math.min(overallUvSpan / 30, localSpan / 9))),
      );
      const boundaryMaxSeg = Math.max(0.8, targetCapEdge * 1.32);
      contour = subdivideClosedLoop(contour, boundaryMaxSeg, 420);
      holes = holes.map((h) => subdivideClosedLoop(h, boundaryMaxSeg, 240));
    }

    const allLoops = [contour, ...holes];
    const offsetDir: 1 | -1 = flushInset ? -1 : 1;
    const loopOffsets = allLoops.map((loopPts) =>
      computeSafeBevelOffsets(loopPts, bevelSize, offsetDir),
    );

    let capContour = contour;
    let capHoles = holes;
    if (flushInset) {
      const buildInsetLoop = (
        loopPts: THREE.Vector2[],
        vectors: THREE.Vector2[],
        scales: Float32Array,
        factor: number,
      ) =>
        loopPts.map((pt, i) =>
          pt.clone().addScaledVector(vectors[i], scales[i] * factor),
        );
      let accepted = false;
      for (const factor of [1.0, 0.6, 0.32, 0.18]) {
        const candidateOuter = buildInsetLoop(
          contour,
          loopOffsets[0].vectors,
          loopOffsets[0].scales,
          factor,
        );
        const candidateHoles = holes.map((h, hIdx) =>
          buildInsetLoop(
            h,
            loopOffsets[hIdx + 1].vectors,
            loopOffsets[hIdx + 1].scales,
            factor,
          ),
        );
        if (hasLoopSelfIntersection(candidateOuter)) continue;
        if (candidateHoles.some((ch) => hasLoopSelfIntersection(ch))) continue;
        if (
          candidateHoles.length > 0 &&
          hasCrossLoopIntersection([candidateOuter, ...candidateHoles])
        ) {
          continue;
        }
        const testFaces = THREE.ShapeUtils.triangulateShape(
          candidateOuter,
          candidateHoles,
        );
        if (testFaces.length > 0) {
          if (factor < 1.0) {
            for (const lo of loopOffsets) {
              for (let k = 0; k < lo.scales.length; k++) lo.scales[k] *= factor;
            }
          }
          capContour = candidateOuter;
          capHoles = candidateHoles;
          accepted = true;
          break;
        }
      }
      if (!accepted) {
        // Sliver fallback: zero out inset so cap & walls remain watertight
        for (const lo of loopOffsets) {
          lo.scales.fill(0);
        }
      }
    }

    const faces = THREE.ShapeUtils.triangulateShape(capContour, capHoles);
    if (faces.length === 0) continue;

    // 1. Front & Back caps (Group 0 & Group 1)
    const frontZ = depth + (frontBevelActive ? bevelThickness : 0);
    const backZ = backBevelActive ? -bevelThickness : 0;
    const frontCapContour = flushInset && !frontBevelActive ? contour : capContour;
    const frontCapHoles = flushInset && !frontBevelActive ? holes : capHoles;
    const backCapContour = flushInset && !backBevelActive ? contour : capContour;
    const backCapHoles = flushInset && !backBevelActive ? holes : capHoles;

    if (sculptActive && activeUvBounds) {
      buildAndEmitSculptedCaps(
        capContour,
        capHoles,
        faces,
        targetCapEdge,
        activeUvBounds,
        hasHeightField ? sculptHeightField : undefined,
        sculptAmount,
        overallUvSpan,
        depth,
        frontZ,
        backZ,
        bevelSize,
        sculptMode,
        pushTri,
        useAnalyticalCapNormals ? pushCapNormals : undefined,
      );
    } else if (
      frontCapContour === backCapContour &&
      frontCapHoles === backCapHoles
    ) {
      const flatCapPoints = [capContour, ...capHoles].flat();
      for (let f = 0; f < faces.length; f++) {
        const [i0, i1, i2] = faces[f];
        const p0 = flatCapPoints[i0];
        const p1 = flatCapPoints[i1];
        const p2 = flatCapPoints[i2];
        if (!p0 || !p1 || !p2) continue;

        const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
        if (cross >= 0) {
          pushTri(0, p0.x, p0.y, frontZ, p1.x, p1.y, frontZ, p2.x, p2.y, frontZ);
          pushTri(1, p2.x, p2.y, backZ, p1.x, p1.y, backZ, p0.x, p0.y, backZ);
        } else {
          pushTri(0, p0.x, p0.y, frontZ, p2.x, p2.y, frontZ, p1.x, p1.y, frontZ);
          pushTri(1, p1.x, p1.y, backZ, p2.x, p2.y, backZ, p0.x, p0.y, backZ);
        }
      }
    } else {
      const frontFaces = THREE.ShapeUtils.triangulateShape(frontCapContour, frontCapHoles);
      const frontPts = [frontCapContour, ...frontCapHoles].flat();
      for (let f = 0; f < frontFaces.length; f++) {
        const [i0, i1, i2] = frontFaces[f];
        const p0 = frontPts[i0];
        const p1 = frontPts[i1];
        const p2 = frontPts[i2];
        if (!p0 || !p1 || !p2) continue;
        const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
        if (cross >= 0) {
          pushTri(0, p0.x, p0.y, frontZ, p1.x, p1.y, frontZ, p2.x, p2.y, frontZ);
        } else {
          pushTri(0, p0.x, p0.y, frontZ, p2.x, p2.y, frontZ, p1.x, p1.y, frontZ);
        }
      }

      const backFaces = THREE.ShapeUtils.triangulateShape(backCapContour, backCapHoles);
      const backPts = [backCapContour, ...backCapHoles].flat();
      for (let f = 0; f < backFaces.length; f++) {
        const [i0, i1, i2] = backFaces[f];
        const p0 = backPts[i0];
        const p1 = backPts[i1];
        const p2 = backPts[i2];
        if (!p0 || !p1 || !p2) continue;
        const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
        if (cross >= 0) {
          pushTri(1, p2.x, p2.y, backZ, p1.x, p1.y, backZ, p0.x, p0.y, backZ);
        } else {
          pushTri(1, p1.x, p1.y, backZ, p2.x, p2.y, backZ, p0.x, p0.y, backZ);
        }
      }
    }

    // 2. Build ring profile (z, normalizedBevelWeight)
    const ringDefs: { z: number; weight: number }[] = [];
    const useRoundedBarrel =
      Boolean(options.roundedSideProfile) && bevelActive && flushInset;
    let sideBandStart = bevelActive ? bevelSegs : 0;
    let sideBandEnd = sideBandStart;
    if (bevelActive) {
      if (useRoundedBarrel) {
        // Continuous smooth superellipse/capsule cross-section from back crown to front crown:
        // zero flat vertical wall, exact crisp silhouette at equator (weight=0), zero self-intersection!
        const halfSegs = Math.max(8, bevelSegs);
        const midZ = depth * 0.5;
        const halfSpanZ = depth * 0.5 + bevelThickness;
        const totalSegs = halfSegs * 2;
        for (let s = 0; s <= totalSegs; s++) {
          const theta = (s / totalSegs) * Math.PI; // 0 = back crown, PI/2 = equator, PI = front crown
          const c = Math.cos(theta);
          const sn = Math.sin(theta);
          const z = midZ - c * halfSpanZ;
          // Smooth convex elliptical shoulder from equator to crown
          const w = Math.pow(Math.max(0, 1 - sn), 1.0);
          ringDefs.push({ z, weight: w });
        }
        sideBandStart = Math.max(1, Math.floor(totalSegs * 0.3));
        sideBandEnd = Math.min(totalSegs - 1, Math.ceil(totalSegs * 0.7));
      } else if (flushInset) {
        // Flush contour bevel: cap sits inset (weight=1), side walls sit flush on silhouette (weight=0)
        if (backBevelActive) {
          ringDefs.push({ z: -bevelThickness, weight: 1 });
          for (let b = 1; b < bevelSegs; b++) {
            const theta = (b / bevelSegs) * (Math.PI / 2);
            ringDefs.push({
              z: -bevelThickness * Math.cos(theta),
              weight: 1 - Math.sin(theta),
            });
          }
        }
        sideBandStart = ringDefs.length;
        ringDefs.push({ z: 0, weight: 0 });
        ringDefs.push({ z: depth, weight: 0 });
        sideBandEnd = sideBandStart;
        if (frontBevelActive) {
          for (let b = bevelSegs - 1; b >= 1; b--) {
            const theta = (b / bevelSegs) * (Math.PI / 2);
            ringDefs.push({
              z: depth + bevelThickness * Math.cos(theta),
              weight: 1 - Math.sin(theta),
            });
          }
          ringDefs.push({ z: depth + bevelThickness, weight: 1 });
        }
      } else {
        // Standard outward bevel: cap at contour (weight=0), side walls at +bevelSize (weight=1)
        ringDefs.push({ z: -bevelThickness, weight: 0 });
        for (let b = 1; b < bevelSegs; b++) {
          const t = b / bevelSegs;
          ringDefs.push({
            z: -bevelThickness * Math.cos((t * Math.PI) / 2),
            weight: Math.sin((t * Math.PI) / 2),
          });
        }
        ringDefs.push({ z: 0, weight: 1 });
        ringDefs.push({ z: depth, weight: 1 });
        for (let b = bevelSegs - 1; b >= 1; b--) {
          const t = b / bevelSegs;
          ringDefs.push({
            z: depth + bevelThickness * Math.cos((t * Math.PI) / 2),
            weight: Math.sin((t * Math.PI) / 2),
          });
        }
        ringDefs.push({ z: depth + bevelThickness, weight: 0 });
      }
    } else {
      ringDefs.push({ z: 0, weight: 0 });
      ringDefs.push({ z: depth, weight: 0 });
    }

    // 3. Emit fold-clamped bevel & side wall quads per loop
    for (let lIdx = 0; lIdx < allLoops.length; lIdx++) {
      const loopPts = allLoops[lIdx];
      const n = loopPts.length;
      const { vectors, scales } = loopOffsets[lIdx];

      // Precompute XY coordinates for each ring
      const ringXY: Float32Array[] = ringDefs.map((rd) => {
        const arr = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) {
          const offset = scales[i] * rd.weight;
          arr[i * 2] = loopPts[i].x + vectors[i].x * offset;
          arr[i * 2 + 1] = loopPts[i].y + vectors[i].y * offset;
        }
        return arr;
      });

      for (let r = 0; r < ringDefs.length - 1; r++) {
        const targetGroup: 2 | 3 =
          r >= sideBandStart && r <= sideBandEnd ? 2 : 3;
        const z1 = ringDefs[r].z;
        const z2 = ringDefs[r + 1].z;
        const xy1 = ringXY[r];
        const xy2 = ringXY[r + 1];

        for (let i = n - 1; i >= 0; i--) {
          const j = i;
          const k = (i - 1 + n) % n;

          const ax = xy1[j * 2], ay = xy1[j * 2 + 1];
          const bx = xy1[k * 2], by = xy1[k * 2 + 1];
          const cx = xy2[k * 2], cy = xy2[k * 2 + 1];
          const dx = xy2[j * 2], dy = xy2[j * 2 + 1];

          pushTri(targetGroup, ax, ay, z1, bx, by, z1, dx, dy, z2);
          pushTri(targetGroup, bx, by, z1, cx, cy, z2, dx, dy, z2);
        }
      }
    }
  }

  // Assemble contiguous position, normal, uv buffers + material groups
  const totalFloats =
    groupPos[0].length +
    groupPos[1].length +
    groupPos[2].length +
    groupPos[3].length;
  const totalVerts = Math.floor(totalFloats / 3);

  const positions = new Float32Array(totalFloats);
  const normals = new Float32Array(totalFloats);
  const uvs = new Float32Array(totalVerts * 2);

  const geometry = new THREE.BufferGeometry();
  let floatOffset = 0;

  for (let g = 0; g < 4; g++) {
    const arr = groupPos[g];
    if (arr.length === 0) continue;
    const startVert = Math.floor(floatOffset / 3);
    const vertCount = Math.floor(arr.length / 3);
    positions.set(arr, floatOffset);
    geometry.addGroup(startVert, vertCount, g);
    floatOffset += arr.length;
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  normalizeExtrudePlanarUVs(geometry, uvProjectionBounds);
  applySmoothCreasedNormals(
    geometry,
    sculptActive ? 72 : 68,
    sculptActive && !useAnalyticalCapNormals,
  );
  if (
    useAnalyticalCapNormals &&
    groupCapNorm[0].length === groupPos[0].length &&
    groupCapNorm[1].length === groupPos[1].length
  ) {
    const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
    const normArr = normAttr.array as Float32Array;
    normArr.set(groupCapNorm[0], 0);
    normArr.set(groupCapNorm[1], groupPos[0].length);
    normAttr.needsUpdate = true;
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Partitions a non-indexed ExtrudeGeometry into 4 contiguous material groups:
 * 0: Front cap (+Z face)
 * 1: Back cap (-Z face)
 * 2: Side walls (extruded perimeter perpendicular to Z)
 * 3: Bevel chamfers (angled faces connecting caps to side walls)
 */
export function partitionExtrudeGeometryGroups(
  geometry: THREE.BufferGeometry,
  bevelActive: boolean,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return geometry;

  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }

  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = nonIndexed.getAttribute('position');
  const n = nonIndexed.getAttribute('normal');
  const u = nonIndexed.getAttribute('uv');

  const triCount = Math.floor(p.count / 3);
  if (triCount === 0) return nonIndexed;

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const zSpan = Math.max(1e-5, maxZ - minZ);
  const capTol = zSpan * 0.02;

  const buckets: [number[], number[], number[], number[]] = [[], [], [], []];

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const i1 = i0 + 1;
    const i2 = i0 + 2;

    const x0 = p.getX(i0), y0 = p.getY(i0), z0 = p.getZ(i0);
    const x1 = p.getX(i1), y1 = p.getY(i1), z1 = p.getZ(i1);
    const x2 = p.getX(i2), y2 = p.getY(i2), z2 = p.getZ(i2);

    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const fx = uy * vz - uz * vy;
    const fy = uz * vx - ux * vz;
    const fz = ux * vy - uy * vx;
    const fLen = Math.hypot(fx, fy, fz);
    const nz =
      fLen > 1e-8
        ? fz / fLen
        : (n.getZ(i0) + n.getZ(i1) + n.getZ(i2)) / 3;

    const cz = (z0 + z1 + z2) / 3;

    let groupIdx = 2;
    if (nz > 0.92 && Math.abs(cz - maxZ) <= capTol) {
      groupIdx = 0;
    } else if (nz < -0.92 && Math.abs(cz - minZ) <= capTol) {
      groupIdx = 1;
    } else if (bevelActive && Math.abs(nz) > 0.14 && Math.abs(nz) <= 0.92) {
      groupIdx = 3;
    } else if (nz > 0.92) {
      groupIdx = 0;
    } else if (nz < -0.92) {
      groupIdx = 1;
    }

    buckets[groupIdx].push(t);
  }

  const totalVerts = triCount * 3;
  const newPos = new Float32Array(totalVerts * 3);
  const newNorm = new Float32Array(totalVerts * 3);
  const newUv = u ? new Float32Array(totalVerts * 2) : null;

  nonIndexed.clearGroups();
  let writeVert = 0;

  for (let g = 0; g < 4; g++) {
    const tris = buckets[g];
    if (tris.length === 0) continue;
    const startVert = writeVert;

    for (let k = 0; k < tris.length; k++) {
      const srcBase = tris[k] * 3;
      for (let v = 0; v < 3; v++) {
        const si = srcBase + v;
        const di = writeVert + v;

        newPos[di * 3] = p.getX(si);
        newPos[di * 3 + 1] = p.getY(si);
        newPos[di * 3 + 2] = p.getZ(si);

        newNorm[di * 3] = n.getX(si);
        newNorm[di * 3 + 1] = n.getY(si);
        newNorm[di * 3 + 2] = n.getZ(si);

        if (newUv && u) {
          newUv[di * 2] = u.getX(si);
          newUv[di * 2 + 1] = u.getY(si);
        }
      }
      writeVert += 3;
    }

    nonIndexed.addGroup(startVert, tris.length * 3, g);
  }

  nonIndexed.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  nonIndexed.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
  if (newUv) {
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
  }

  nonIndexed.computeBoundingBox();
  nonIndexed.computeBoundingSphere();

  if (nonIndexed !== geometry) {
    geometry.dispose();
  }
  return nonIndexed;
}

/**
 * Applies smooth creased vertex normals across curved bevels (group 3), side walls (group 2),
 * and optionally sculpted 3D front/back caps (groups 0/1).
 * When smoothCaps is false, front/back flat caps remain strictly planar so no pillow-shading streaks appear.
 */
export function applySmoothCreasedNormals(
  geometry: THREE.BufferGeometry,
  creaseAngleDeg = 52,
  smoothCaps = false,
): void {
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  if (!posAttr || !normAttr || posAttr.count < 3) return;

  const vertCount = posAttr.count;
  const triCount = Math.floor(vertCount / 3);
  const creaseDot = Math.cos(THREE.MathUtils.degToRad(creaseAngleDeg));

  const triGroup = new Uint8Array(triCount);
  triGroup.fill(2);
  for (const grp of geometry.groups) {
    const startTri = Math.floor(grp.start / 3);
    const endTri = Math.min(triCount, Math.floor((grp.start + grp.count) / 3));
    for (let t = startTri; t < endTri; t++) {
      triGroup[t] = grp.materialIndex ?? 2;
    }
  }

  const faceNormals = new Float32Array(triCount * 3);
  const cornerAngles = new Float32Array(vertCount);
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const x0 = posAttr.getX(i0), y0 = posAttr.getY(i0), z0 = posAttr.getZ(i0);
    const x1 = posAttr.getX(i0 + 1), y1 = posAttr.getY(i0 + 1), z1 = posAttr.getZ(i0 + 1);
    const x2 = posAttr.getX(i0 + 2), y2 = posAttr.getY(i0 + 2), z2 = posAttr.getZ(i0 + 2);

    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const wx = x2 - x1, wy = y2 - y1, wz = z2 - z1;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    faceNormals[t * 3] = nx / len;
    faceNormals[t * 3 + 1] = ny / len;
    faceNormals[t * 3 + 2] = nz / len;

    const lU = Math.hypot(ux, uy, uz) || 1;
    const lV = Math.hypot(vx, vy, vz) || 1;
    const lW = Math.hypot(wx, wy, wz) || 1;
    cornerAngles[i0] = Math.acos(
      Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lU * lV))),
    );
    cornerAngles[i0 + 1] = Math.acos(
      Math.max(-1, Math.min(1, (-ux * wx - uy * wy - uz * wz) / (lU * lW))),
    );
    cornerAngles[i0 + 2] = Math.acos(
      Math.max(-1, Math.min(1, (vx * wx + vy * wy + vz * wz) / (lV * lW))),
    );
  }

  const posMap = new Map<string, number[]>();
  const vertKeys = new Array<string>(vertCount);
  const qScale = 1000;

  for (let t = 0; t < triCount; t++) {
    const g = triGroup[t];
    if (!smoothCaps && g !== 2 && g !== 3) continue;
    for (let v = 0; v < 3; v++) {
      const vi = t * 3 + v;
      const kx = Math.round(posAttr.getX(vi) * qScale);
      const ky = Math.round(posAttr.getY(vi) * qScale);
      const kz = Math.round(posAttr.getZ(vi) * qScale);
      const key = `${kx},${ky},${kz}`;
      vertKeys[vi] = key;
      let list = posMap.get(key);
      if (!list) {
        list = [];
        posMap.set(key, list);
      }
      list.push(vi);
    }
  }

  const outNormals = new Float32Array(vertCount * 3);
  for (let t = 0; t < triCount; t++) {
    const g = triGroup[t];
    if (!smoothCaps && g === 0) {
      for (let v = 0; v < 3; v++) {
        const vi = t * 3 + v;
        outNormals[vi * 3] = 0;
        outNormals[vi * 3 + 1] = 0;
        outNormals[vi * 3 + 2] = 1;
      }
      continue;
    }
    if (!smoothCaps && g === 1) {
      for (let v = 0; v < 3; v++) {
        const vi = t * 3 + v;
        outNormals[vi * 3] = 0;
        outNormals[vi * 3 + 1] = 0;
        outNormals[vi * 3 + 2] = -1;
      }
      continue;
    }

    const fnx = faceNormals[t * 3];
    const fny = faceNormals[t * 3 + 1];
    const fnz = faceNormals[t * 3 + 2];

    for (let v = 0; v < 3; v++) {
      const vi = t * 3 + v;
      const neighbors = posMap.get(vertKeys[vi]);
      let sx = 0;
      let sy = 0;
      let sz = 0;
      if (neighbors) {
        for (let k = 0; k < neighbors.length; k++) {
          const ovi = neighbors[k];
          const ot = Math.floor(ovi / 3);
          const ox = faceNormals[ot * 3];
          const oy = faceNormals[ot * 3 + 1];
          const oz = faceNormals[ot * 3 + 2];
          if (fnx * ox + fny * oy + fnz * oz >= creaseDot) {
            const w = Math.max(1e-4, cornerAngles[ovi]);
            sx += ox * w;
            sy += oy * w;
            sz += oz * w;
          }
        }
      }
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-6) {
        outNormals[vi * 3] = sx / len;
        outNormals[vi * 3 + 1] = sy / len;
        outNormals[vi * 3 + 2] = sz / len;
      } else {
        outNormals[vi * 3] = fnx;
        outNormals[vi * 3 + 1] = fny;
        outNormals[vi * 3 + 2] = fnz;
      }
    }
  }

  geometry.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
}

/**
 * Normalizes UV coordinates on an extruded geometry to [0..1] across either explicit projection bounds
 * (for pixel-locked PNG/JPG texture mapping) or the geometry X/Y bounding box.
 */
export function normalizeExtrudePlanarUVs(
  geometry: THREE.BufferGeometry,
  projectionBounds?: PlanarUvBounds,
): void {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  if (!box || !pos || !uv) return;

  const minX = projectionBounds ? projectionBounds.minX : box.min.x;
  const maxX = projectionBounds ? projectionBounds.maxX : box.max.x;
  const minY = projectionBounds ? projectionBounds.minY : box.min.y;
  const maxY = projectionBounds ? projectionBounds.maxY : box.max.y;

  const sizeX = Math.max(1e-4, maxX - minX);
  const sizeY = Math.max(1e-4, maxY - minY);

  for (let i = 0; i < pos.count; i++) {
    const u = Math.max(0, Math.min(1, (pos.getX(i) - minX) / sizeX));
    const v = Math.max(0, Math.min(1, (pos.getY(i) - minY) / sizeY));
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}
