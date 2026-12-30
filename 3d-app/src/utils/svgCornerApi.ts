import * as THREE from 'three';
import { cleanContourPointsForExtrusion } from './geometryUtils.ts';
import { sanitizeSvgSource } from './svgSanitizer.ts';

export interface SmoothSvgApiStats {
  pathsProcessed: number;
  subpathsSmoothed: number;
  originalVertices: number;
  smoothedVertices: number;
  smoothness: number;
}

export interface SmoothSvgApiResult {
  smoothedSvg: string;
  stats: SmoothSvgApiStats;
}

interface ParsedSubpath {
  points: THREE.Vector2[];
  closed: boolean;
}

function signedArea2D(pts: THREE.Vector2[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

/**
 * Parses SVG arc endpoint parameterization (rx, ry, xAxisRotation, largeArc, sweep, x, y)
 * into a sampled polyline using Three.js Path.absarc / EllipseCurve conventions.
 */
function sampleSvgArc(
  x0: number,
  y0: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x1: number,
  y1: number,
  segments = 20,
): THREE.Vector2[] {
  if (Math.hypot(x1 - x0, y1 - y0) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) {
    return [new THREE.Vector2(x1, y1)];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x0 - x1) / 2;
  const dy2 = (y0 - y1) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  let rxSq = rx * rx;
  let rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
    rxSq = rx * rx;
    rySq = ry * ry;
  }

  const sign = largeArcFlag === sweepFlag ? -1 : 1;
  const num = Math.max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq);
  const den = rxSq * y1pSq + rySq * x1pSq;
  const coef = den > 1e-9 ? sign * Math.sqrt(num / den) : 0;
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x0 + x1) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y0 + y1) / 2;

  const angleVec = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len > 1e-9 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const ang = Math.acos(ratio);
    return ux * vy - uy * vx < 0 ? -ang : ang;
  };

  const theta1 = angleVec(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = angleVec(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry,
  );
  if (sweepFlag === 0 && dTheta > 0) dTheta -= 2 * Math.PI;
  if (sweepFlag === 1 && dTheta < 0) dTheta += 2 * Math.PI;

  const out: THREE.Vector2[] = [];
  for (let i = 1; i <= segments; i++) {
    const t = theta1 + (dTheta * i) / segments;
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    const px = cosPhi * (rx * cosT) - sinPhi * (ry * sinT) + cx;
    const py = sinPhi * (rx * cosT) + cosPhi * (ry * sinT) + cy;
    out.push(new THREE.Vector2(px, py));
  }
  return out;
}

/**
 * Tokenizes an SVG path `d` string including packed arc flags and numeric literals.
 */
function tokenizePathData(d: string): { cmd: string; nums: number[] }[] {
  const result: { cmd: string; nums: number[] }[] = [];
  const cmdRegex = /([a-zA-Z])([^a-zA-Z]*)/g;
  let match: RegExpExecArray | null;

  while ((match = cmdRegex.exec(d)) !== null) {
    const cmd = match[1];
    const body = match[2].trim();
    const nums: number[] = [];

    if (body) {
      if (cmd === 'a' || cmd === 'A') {
        // Arc args: rx ry xAxisRot largeArc(0|1) sweep(0|1) x y (flags may have no space!)
        let idx = 0;
        let argPos = 0;
        const numPattern = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
        while (idx < body.length) {
          while (idx < body.length && /[\s,]/.test(body[idx])) idx++;
          if (idx >= body.length) break;
          if (argPos === 3 || argPos === 4) {
            const ch = body[idx];
            if (ch === '0' || ch === '1') {
              nums.push(ch === '1' ? 1 : 0);
              idx++;
              argPos = (argPos + 1) % 7;
              continue;
            }
          }
          numPattern.lastIndex = idx;
          const m = numPattern.exec(body);
          if (!m) break;
          nums.push(parseFloat(m[0]));
          idx = numPattern.lastIndex;
          argPos = (argPos + 1) % 7;
        }
      } else {
        const numMatches = body.match(
          /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g,
        );
        if (numMatches) {
          for (const token of numMatches) {
            const val = parseFloat(token);
            if (Number.isFinite(val)) nums.push(val);
          }
        }
      }
    }

    result.push({ cmd, nums });
  }
  return result;
}

/**
 * Parses an SVG `d` attribute into sampled closed/open Vector2 subpaths (Y-down SVG coordinates).
 */
export function parseSvgPathToSubpaths(
  d: string,
  curveSegments = 20,
): ParsedSubpath[] {
  const tokens = tokenizePathData(d);
  const subpaths: ParsedSubpath[] = [];

  let currX = 0;
  let currY = 0;
  let startX = 0;
  let startY = 0;
  let lastCubicCtrlX = 0;
  let lastCubicCtrlY = 0;
  let lastQuadCtrlX = 0;
  let lastQuadCtrlY = 0;
  let prevCmd = '';

  let activePts: THREE.Vector2[] = [];

  const flushSubpath = (closed: boolean) => {
    if (activePts.length >= 2) {
      subpaths.push({ points: activePts, closed });
    }
    activePts = [];
  };

  for (const { cmd, nums } of tokens) {
    const upper = cmd.toUpperCase();
    const isRel = cmd !== upper;

    if (upper === 'Z') {
      if (activePts.length > 0) {
        flushSubpath(true);
      }
      currX = startX;
      currY = startY;
      prevCmd = upper;
      continue;
    }

    let i = 0;
    const stepCount = () => {
      switch (upper) {
        case 'M':
        case 'L':
        case 'T':
          return 2;
        case 'H':
        case 'V':
          return 1;
        case 'Q':
        case 'S':
          return 4;
        case 'C':
          return 6;
        case 'A':
          return 7;
        default:
          return nums.length || 1;
      }
    };
    const step = stepCount();

    if (nums.length < step) {
      prevCmd = upper;
      continue;
    }

    let subCmd = upper;
    while (i + step <= nums.length) {
      switch (subCmd) {
        case 'M': {
          if (activePts.length > 0) flushSubpath(false);
          const nx = (isRel ? currX : 0) + nums[i];
          const ny = (isRel ? currY : 0) + nums[i + 1];
          currX = nx;
          currY = ny;
          startX = nx;
          startY = ny;
          activePts = [new THREE.Vector2(nx, ny)];
          // Subsequent pairs in M act as implicit L
          subCmd = 'L';
          break;
        }
        case 'L': {
          const nx = (isRel ? currX : 0) + nums[i];
          const ny = (isRel ? currY : 0) + nums[i + 1];
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          activePts.push(new THREE.Vector2(nx, ny));
          currX = nx;
          currY = ny;
          break;
        }
        case 'H': {
          const nx = (isRel ? currX : 0) + nums[i];
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          activePts.push(new THREE.Vector2(nx, currY));
          currX = nx;
          break;
        }
        case 'V': {
          const ny = (isRel ? currY : 0) + nums[i];
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          activePts.push(new THREE.Vector2(currX, ny));
          currY = ny;
          break;
        }
        case 'C': {
          const x1 = (isRel ? currX : 0) + nums[i];
          const y1 = (isRel ? currY : 0) + nums[i + 1];
          const x2 = (isRel ? currX : 0) + nums[i + 2];
          const y2 = (isRel ? currY : 0) + nums[i + 3];
          const x = (isRel ? currX : 0) + nums[i + 4];
          const y = (isRel ? currY : 0) + nums[i + 5];
          const curve = new THREE.CubicBezierCurve(
            new THREE.Vector2(currX, currY),
            new THREE.Vector2(x1, y1),
            new THREE.Vector2(x2, y2),
            new THREE.Vector2(x, y),
          );
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          const sampled = curve.getPoints(curveSegments);
          for (let s = 1; s < sampled.length; s++) activePts.push(sampled[s]);
          lastCubicCtrlX = x2;
          lastCubicCtrlY = y2;
          currX = x;
          currY = y;
          break;
        }
        case 'S': {
          const hasPrevC = prevCmd === 'C' || prevCmd === 'S';
          const x1 = hasPrevC ? 2 * currX - lastCubicCtrlX : currX;
          const y1 = hasPrevC ? 2 * currY - lastCubicCtrlY : currY;
          const x2 = (isRel ? currX : 0) + nums[i];
          const y2 = (isRel ? currY : 0) + nums[i + 1];
          const x = (isRel ? currX : 0) + nums[i + 2];
          const y = (isRel ? currY : 0) + nums[i + 3];
          const curve = new THREE.CubicBezierCurve(
            new THREE.Vector2(currX, currY),
            new THREE.Vector2(x1, y1),
            new THREE.Vector2(x2, y2),
            new THREE.Vector2(x, y),
          );
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          const sampled = curve.getPoints(curveSegments);
          for (let s = 1; s < sampled.length; s++) activePts.push(sampled[s]);
          lastCubicCtrlX = x2;
          lastCubicCtrlY = y2;
          currX = x;
          currY = y;
          prevCmd = 'S';
          break;
        }
        case 'Q': {
          const x1 = (isRel ? currX : 0) + nums[i];
          const y1 = (isRel ? currY : 0) + nums[i + 1];
          const x = (isRel ? currX : 0) + nums[i + 2];
          const y = (isRel ? currY : 0) + nums[i + 3];
          const curve = new THREE.QuadraticBezierCurve(
            new THREE.Vector2(currX, currY),
            new THREE.Vector2(x1, y1),
            new THREE.Vector2(x, y),
          );
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          const sampled = curve.getPoints(curveSegments);
          for (let s = 1; s < sampled.length; s++) activePts.push(sampled[s]);
          lastQuadCtrlX = x1;
          lastQuadCtrlY = y1;
          currX = x;
          currY = y;
          break;
        }
        case 'T': {
          const hasPrevQ = prevCmd === 'Q' || prevCmd === 'T';
          const x1 = hasPrevQ ? 2 * currX - lastQuadCtrlX : currX;
          const y1 = hasPrevQ ? 2 * currY - lastQuadCtrlY : currY;
          const x = (isRel ? currX : 0) + nums[i];
          const y = (isRel ? currY : 0) + nums[i + 1];
          const curve = new THREE.QuadraticBezierCurve(
            new THREE.Vector2(currX, currY),
            new THREE.Vector2(x1, y1),
            new THREE.Vector2(x, y),
          );
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          const sampled = curve.getPoints(curveSegments);
          for (let s = 1; s < sampled.length; s++) activePts.push(sampled[s]);
          lastQuadCtrlX = x1;
          lastQuadCtrlY = y1;
          currX = x;
          currY = y;
          prevCmd = 'T';
          break;
        }
        case 'A': {
          const rx = nums[i];
          const ry = nums[i + 1];
          const rot = nums[i + 2];
          const largeArc = nums[i + 3];
          const sweep = nums[i + 4];
          const x = (isRel ? currX : 0) + nums[i + 5];
          const y = (isRel ? currY : 0) + nums[i + 6];
          if (activePts.length === 0) {
            activePts.push(new THREE.Vector2(currX, currY));
          }
          const sampled = sampleSvgArc(
            currX,
            currY,
            rx,
            ry,
            rot,
            largeArc,
            sweep,
            x,
            y,
            curveSegments,
          );
          for (const p of sampled) activePts.push(p);
          currX = x;
          currY = y;
          break;
        }
      }

      if (subCmd !== 'S' && subCmd !== 'T') {
        prevCmd = subCmd;
      }
      i += step;
    }
  }

  if (activePts.length >= 2) {
    const closed =
      activePts.length >= 3 &&
      activePts[0].distanceTo(activePts[activePts.length - 1]) < 0.75;
    flushSubpath(closed);
  }

  return subpaths;
}

/**
 * Serializes a cleaned closed polygon contour back into tangent-continuous SVG cubic Bezier `C` / `L` path commands.
 */
function contourToSmoothSvgPathD(
  pts: THREE.Vector2[],
  closed: boolean,
): string {
  const n = pts.length;
  if (n < 2) return '';

  const fmt = (v: number) => Number(v.toFixed(3)).toString();
  const segs: string[] = [`M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`];

  if (!closed) {
    for (let i = 1; i < n; i++) {
      segs.push(`L ${fmt(pts[i].x)} ${fmt(pts[i].y)}`);
    }
    return segs.join(' ');
  }

  // Compute edge lengths & vertex turns to keep straight runs crisp `L` and curves smooth Catmull-Rom `C`
  const collinearDot = Math.cos(THREE.MathUtils.degToRad(3.5));

  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];

    const dx12 = p2.x - p1.x;
    const dy12 = p2.y - p1.y;
    const len12 = Math.hypot(dx12, dy12);
    if (len12 < 1e-5) continue;

    const dx01 = p1.x - p0.x;
    const dy01 = p1.y - p0.y;
    const len01 = Math.hypot(dx01, dy01);
    const dx23 = p3.x - p2.x;
    const dy23 = p3.y - p2.y;
    const len23 = Math.hypot(dx23, dy23);

    const dot1 =
      len01 > 1e-5 ? (dx01 * dx12 + dy01 * dy12) / (len01 * len12) : 1;
    const dot2 =
      len23 > 1e-5 ? (dx12 * dx23 + dy12 * dy23) / (len12 * len23) : 1;

    // Straight flat segment if both endpoints are collinear
    if (dot1 > collinearDot && dot2 > collinearDot) {
      segs.push(`L ${fmt(p2.x)} ${fmt(p2.y)}`);
      continue;
    }

    // Unit G1 smooth tangents scaled proportionally to segment chord length (prevents overshoot loops)
    const u01x = len01 > 1e-5 ? dx01 / len01 : dx12 / len12;
    const u01y = len01 > 1e-5 ? dy01 / len01 : dy12 / len12;
    const u12x = dx12 / len12;
    const u12y = dy12 / len12;
    const u23x = len23 > 1e-5 ? dx23 / len23 : dx12 / len12;
    const u23y = len23 > 1e-5 ? dy23 / len23 : dy12 / len12;

    let t1x = dot1 > collinearDot ? u12x : u01x + u12x;
    let t1y = dot1 > collinearDot ? u12y : u01y + u12y;
    const t1Len = Math.hypot(t1x, t1y) || 1;
    t1x /= t1Len;
    t1y /= t1Len;

    let t2x = dot2 > collinearDot ? u12x : u12x + u23x;
    let t2y = dot2 > collinearDot ? u12y : u12y + u23y;
    const t2Len = Math.hypot(t2x, t2y) || 1;
    t2x /= t2Len;
    t2y /= t2Len;

    const h1 = len12 * 0.34;
    const h2 = len12 * 0.34;

    const cp1x = p1.x + t1x * h1;
    const cp1y = p1.y + t1y * h1;
    const cp2x = p2.x - t2x * h2;
    const cp2y = p2.y - t2y * h2;

    segs.push(
      `C ${fmt(cp1x)} ${fmt(cp1y)}, ${fmt(cp2x)} ${fmt(cp2y)}, ${fmt(p2.x)} ${fmt(p2.y)}`,
    );
  }

  segs.push('Z');
  return segs.join(' ');
}

function parsePointsAttr(raw: string): THREE.Vector2[] {
  const nums = (
    raw.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []
  ).map(Number);
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    if (Number.isFinite(nums[i]) && Number.isFinite(nums[i + 1])) {
      pts.push(new THREE.Vector2(nums[i], nums[i + 1]));
    }
  }
  return pts;
}

function getAttrValue(attrText: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(attrText);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function replaceOrSetAttr(
  attrText: string,
  name: string,
  newValue: string,
): string {
  const re = new RegExp(`(\\b${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`, 'i');
  if (re.test(attrText)) {
    return attrText.replace(re, `$1"${newValue}"`);
  }
  return `${attrText} ${name}="${newValue}"`;
}

/**
 * Deterministic SVG Corner Smoothing API engine.
 * Converts noisy/polygonal `<path>`, `<polygon>`, `<polyline>`, and `<rect>` elements into
 * knot-free, smooth cubic-Bezier rounded SVG paths while preserving holes, styles, and viewBox.
 */
export function smoothSvgCornersVector(
  rawSvg: string,
  smoothness = 65,
): SmoothSvgApiResult {
  const sanitized = sanitizeSvgSource(rawSvg);
  if (!sanitized.valid) {
    throw new Error(sanitized.error ?? 'Invalid SVG vector source.');
  }

  const clampedSmoothness = Math.max(
    0,
    Math.min(100, Math.round(Number(smoothness) || 0)),
  );
  const svgSpan = Math.max(sanitized.width, sanitized.height, 1);
  const scaleToStudio = 44 / svgSpan;
  const invScale = 1 / scaleToStudio;

  let pathsProcessed = 0;
  let subpathsSmoothed = 0;
  let originalVertices = 0;
  let smoothedVertices = 0;

  const smoothSubpaths = (subpaths: ParsedSubpath[]): string => {
    if (subpaths.length === 0) return '';

    // Identify outer contours vs holes by absolute area and containment/winding
    const areas = subpaths.map((sp) => Math.abs(signedArea2D(sp.points)));
    let maxIdx = 0;
    for (let i = 1; i < areas.length; i++) {
      if (areas[i] > areas[maxIdx]) maxIdx = i;
    }

    const outerClockwise = signedArea2D(subpaths[maxIdx].points) < 0;
    const dParts: string[] = [];

    subpaths.forEach((sp, sIdx) => {
      originalVertices += sp.points.length;
      if (!sp.closed || sp.points.length < 3) {
        smoothedVertices += sp.points.length;
        dParts.push(contourToSmoothSvgPathD(sp.points, false));
        return;
      }

      const spArea = signedArea2D(sp.points);
      const isHole =
        sIdx !== maxIdx &&
        subpaths.length > 1 &&
        (spArea < 0) !== outerClockwise;

      const scaled = sp.points.map(
        (p) => new THREE.Vector2(p.x * scaleToStudio, -p.y * scaleToStudio),
      );
      const cleanedStudio = cleanContourPointsForExtrusion(
        scaled,
        isHole,
        0,
        0.04,
        clampedSmoothness,
      );

      if (cleanedStudio.length < 3) {
        smoothedVertices += sp.points.length;
        dParts.push(contourToSmoothSvgPathD(sp.points, true));
        return;
      }

      const backToSvg = cleanedStudio.map(
        (p) => new THREE.Vector2(p.x * invScale, -p.y * invScale),
      );
      smoothedVertices += backToSvg.length;
      subpathsSmoothed += 1;
      dParts.push(contourToSmoothSvgPathD(backToSvg, true));
    });

    return dParts.filter(Boolean).join(' ');
  };

  let output = sanitized.sanitizedSvg;

  // 1. Smooth <path ... />
  output = output.replace(
    /<path\b([^>]*?)\s*(\/?)>/gi,
    (full, attrs: string, selfClose: string) => {
      const d = getAttrValue(attrs, 'd');
      if (!d) return full;
      const subpaths = parseSvgPathToSubpaths(d, 20);
      if (subpaths.length === 0) return full;
      const nextD = smoothSubpaths(subpaths);
      if (!nextD) return full;
      pathsProcessed += 1;
      const nextAttrs = replaceOrSetAttr(attrs, 'd', nextD);
      return `<path${nextAttrs}${selfClose ? ' /' : ''}>`;
    },
  );

  // 2. Smooth <polygon ... /> -> smooth <path ... />
  output = output.replace(
    /<polygon\b([^>]*?)\s*(\/?)>/gi,
    (full, attrs: string, selfClose: string) => {
      const rawPts = getAttrValue(attrs, 'points');
      if (!rawPts) return full;
      const pts = parsePointsAttr(rawPts);
      if (pts.length < 3) return full;
      const nextD = smoothSubpaths([{ points: pts, closed: true }]);
      if (!nextD) return full;
      pathsProcessed += 1;
      const cleanedAttrs = attrs.replace(
        /\bpoints\s*=\s*(?:"[^"]*"|'[^']*')/i,
        `d="${nextD}"`,
      );
      return `<path${cleanedAttrs}${selfClose ? ' /' : ''}>`;
    },
  );

  // 3. Smooth <rect ... /> -> smooth <path ... /> when corners don't already have huge rx/ry
  output = output.replace(
    /<rect\b([^>]*?)\s*(\/?)>/gi,
    (full, attrs: string, selfClose: string) => {
      const x = parseFloat(getAttrValue(attrs, 'x') ?? '0') || 0;
      const y = parseFloat(getAttrValue(attrs, 'y') ?? '0') || 0;
      const w = parseFloat(getAttrValue(attrs, 'width') ?? '0') || 0;
      const h = parseFloat(getAttrValue(attrs, 'height') ?? '0') || 0;
      if (w <= 0 || h <= 0) return full;

      const pts = [
        new THREE.Vector2(x, y),
        new THREE.Vector2(x + w, y),
        new THREE.Vector2(x + w, y + h),
        new THREE.Vector2(x, y + h),
      ];
      const nextD = smoothSubpaths([{ points: pts, closed: true }]);
      if (!nextD) return full;
      pathsProcessed += 1;
      const strippedAttrs = attrs
        .replace(/\s+\b(?:x|y|width|height|rx|ry)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
      return `<path${strippedAttrs} d="${nextD}"${selfClose ? ' /' : ''}>`;
    },
  );

  return {
    smoothedSvg: output,
    stats: {
      pathsProcessed,
      subpathsSmoothed,
      originalVertices,
      smoothedVertices,
      smoothness: clampedSmoothness,
    },
  };
}
