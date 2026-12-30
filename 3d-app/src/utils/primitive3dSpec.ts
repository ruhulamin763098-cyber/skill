import type {
  Ai3dStylePreset,
  Primitive3dKind,
  Primitive3dSpec,
} from '../types/studio';
import { normalizeAi3dStylePreset } from './ai3dSpec';

export const PRIMITIVE_3D_KINDS: Primitive3dKind[] = [
  'sphere',
  'hemisphere',
  'torus',
  'cylinder',
  'capsule',
  'roundedBox',
  'cone',
  'tube',
];

export interface Ai3dPrimitivesSceneSpec {
  title: string;
  notes: string;
  stylePreset: Ai3dStylePreset;
  primitives: Primitive3dSpec[];
}

export interface SanitizedPrimitivesResult {
  valid: boolean;
  spec?: Ai3dPrimitivesSceneSpec;
  error?: string;
}

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normHex(input: unknown, fallback = '#2563eb'): string {
  if (typeof input !== 'string') return fallback;
  const m = HEX_RE.exec(input.trim());
  if (!m) return fallback;
  const raw = m[1].toLowerCase();
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`;
  }
  return `#${raw}`;
}

function normOptHex(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined;
  const m = HEX_RE.exec(input.trim());
  if (!m) return undefined;
  const raw = m[1].toLowerCase();
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`;
  }
  return `#${raw}`;
}

function normLabel(input: unknown, fallback: string, maxLen = 48): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input
    .replace(/[<>"'&]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function normVec3(
  raw: unknown,
  min: number,
  max: number,
  fallback: [number, number, number],
): [number, number, number] {
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  return [
    Number(clamp(raw[0], min, max, fallback[0]).toFixed(3)),
    Number(clamp(raw[1], min, max, fallback[1]).toFixed(3)),
    Number(clamp(raw[2], min, max, fallback[2]).toFixed(3)),
  ];
}

function styleDefaults(style: Ai3dStylePreset): {
  roughness: number;
  metalness: number;
  clearcoat: number;
} {
  switch (style) {
    case 'soft-clay':
      return { roughness: 0.62, metalness: 0.0, clearcoat: 0.1 };
    case 'metallic':
      return { roughness: 0.2, metalness: 0.88, clearcoat: 0.45 };
    case 'frosted-glass':
      return { roughness: 0.24, metalness: 0.05, clearcoat: 0.8 };
    case 'pro-glossy':
    default:
      return { roughness: 0.24, metalness: 0.06, clearcoat: 0.65 };
  }
}

/**
 * Validates and clamps a raw Gemini AI 3D Primitive Scene JSON payload.
 * Guarantees finite coordinates, bounded physical sizes, safe hex colors,
 * and valid primitive types before Three.js builds geometry.
 */
export function sanitizeAi3dPrimitivesResponse(
  raw: unknown,
  requestedStyle?: unknown,
): SanitizedPrimitivesResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'AI returned an invalid 3D element response.' };
  }

  const candidate = raw as {
    title?: unknown;
    notes?: unknown;
    primitives?: unknown;
  };
  if (!Array.isArray(candidate.primitives) || candidate.primitives.length === 0) {
    return { valid: false, error: 'AI response contained no 3D primitives.' };
  }

  const stylePreset = normalizeAi3dStylePreset(requestedStyle);
  const sDef = styleDefaults(stylePreset);
  const out: Primitive3dSpec[] = [];

  for (let i = 0; i < Math.min(candidate.primitives.length, 32); i++) {
    const rawItem = candidate.primitives[i];
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;

    const rawKind = typeof item.kind === 'string' ? item.kind.trim() : '';
    const matchedKind = PRIMITIVE_3D_KINDS.find(
      (k) => k.toLowerCase() === rawKind.toLowerCase(),
    );
    if (!matchedKind) continue;

    const color = normHex(item.color, '#2563eb');
    const gradEnd = normOptHex(item.gradientEnd);

    const spec: Primitive3dSpec = {
      id: `prim-${out.length + 1}`,
      name: normLabel(item.name, `${matchedKind} ${out.length + 1}`),
      kind: matchedKind,
      position: normVec3(item.position, -40, 40, [0, 0, 0]),
      rotation: normVec3(item.rotation, -360, 360, [0, 0, 0]),
      scale: normVec3(item.scale, 0.08, 6, [1, 1, 1]),
      color,
      gradientEnd: gradEnd && gradEnd !== color ? gradEnd : undefined,
      roughness: Number(clamp(item.roughness, 0.05, 0.98, sDef.roughness).toFixed(2)),
      metalness: Number(clamp(item.metalness, 0, 1, sDef.metalness).toFixed(2)),
      clearcoat: Number(clamp(item.clearcoat, 0, 1, sDef.clearcoat).toFixed(2)),
      opacity: Number(clamp(item.opacity, 0.15, 1, 1).toFixed(2)),
    };

    if (matchedKind === 'sphere' || matchedKind === 'hemisphere') {
      spec.radius = Number(clamp(item.radius, 0.25, 28, 4).toFixed(3));
    } else if (matchedKind === 'torus') {
      spec.radius = Number(clamp(item.radius, 0.5, 26, 8).toFixed(3));
      spec.tubeRadius = Number(
        clamp(item.tubeRadius, 0.18, Math.min(10, spec.radius * 0.65), 1.8).toFixed(3),
      );
      if (item.arcDeg !== undefined) {
        spec.arcDeg = Number(clamp(item.arcDeg, 15, 360, 360).toFixed(1));
      }
    } else if (matchedKind === 'cylinder') {
      const baseR = clamp(item.radius, 0.2, 26, 5);
      spec.radiusTop = Number(clamp(item.radiusTop ?? baseR, 0.1, 26, baseR).toFixed(3));
      spec.radiusBottom = Number(clamp(item.radiusBottom ?? baseR, 0.1, 26, baseR).toFixed(3));
      spec.height = Number(clamp(item.height, 0.2, 48, 6).toFixed(3));
    } else if (matchedKind === 'capsule') {
      spec.radius = Number(clamp(item.radius, 0.18, 14, 1.8).toFixed(3));
      spec.height = Number(clamp(item.height, 0.2, 40, 6).toFixed(3));
    } else if (matchedKind === 'roundedBox') {
      spec.width = Number(clamp(item.width, 0.4, 48, 12).toFixed(3));
      spec.height = Number(clamp(item.height, 0.4, 48, 12).toFixed(3));
      spec.depth = Number(clamp(item.depth, 0.3, 32, 6).toFixed(3));
      const maxCorner = Math.min(spec.width, spec.height, spec.depth) * 0.45;
      spec.cornerRadius = Number(
        clamp(item.cornerRadius, 0.1, maxCorner, Math.min(2.2, maxCorner)).toFixed(3),
      );
    } else if (matchedKind === 'cone') {
      spec.radius = Number(clamp(item.radius, 0.2, 22, 3).toFixed(3));
      spec.height = Number(clamp(item.height, 0.3, 40, 6).toFixed(3));
    } else if (matchedKind === 'tube') {
      const pts: Array<[number, number, number]> = [];
      if (Array.isArray(item.points)) {
        for (let p = 0; p < Math.min(item.points.length, 64); p++) {
          const rawPt = item.points[p];
          if (Array.isArray(rawPt) && rawPt.length >= 2) {
            pts.push([
              Number(clamp(rawPt[0], -36, 36, 0).toFixed(3)),
              Number(clamp(rawPt[1], -36, 36, 0).toFixed(3)),
              Number(clamp(rawPt[2] ?? 0, -24, 24, 0).toFixed(3)),
            ]);
          } else if (rawPt && typeof rawPt === 'object') {
            const o = rawPt as Record<string, unknown>;
            if (o.x !== undefined && o.y !== undefined) {
              pts.push([
                Number(clamp(o.x, -36, 36, 0).toFixed(3)),
                Number(clamp(o.y, -36, 36, 0).toFixed(3)),
                Number(clamp(o.z ?? 0, -24, 24, 0).toFixed(3)),
              ]);
            }
          }
        }
      }
      if (pts.length < 2) continue;

      // Auto-scale normalized [-1..1] tube coordinates into studio units before clamping tubeRadius
      let maxAbs = 0;
      for (const pt of pts) {
        maxAbs = Math.max(maxAbs, Math.abs(pt[0]), Math.abs(pt[1]), Math.abs(pt[2]));
      }
      const rawTubeR = clamp(item.tubeRadius, 0.02, 8, 1.8);
      if (maxAbs > 0 && maxAbs < 4.5) {
        const up = 14 / maxAbs;
        spec.points = pts.map((pt) => [
          Number((pt[0] * up).toFixed(3)),
          Number((pt[1] * up).toFixed(3)),
          Number((pt[2] * up).toFixed(3)),
        ]);
        spec.tubeRadius = Number(clamp(rawTubeR * up, 0.25, 8, 1.8).toFixed(3));
      } else {
        spec.points = pts;
        spec.tubeRadius = Number(clamp(rawTubeR, 0.2, 8, 1.8).toFixed(3));
      }
      spec.closed = Boolean(item.closed);
    }

    out.push(spec);
  }

  if (out.length === 0) {
    return {
      valid: false,
      error: 'AI returned no valid 3D primitive elements.',
    };
  }

  return {
    valid: true,
    spec: {
      title: normLabel(candidate.title, 'Original 3D Element', 64),
      notes: normLabel(
        candidate.notes,
        `Built with ${out.length} real volumetric 3D primitives.`,
        240,
      ),
      stylePreset,
      primitives: out,
    },
  };
}

/**
 * Generates a compact representative SVG badge/thumbnail markup from a 3D primitive scene
 * so existing SVG metadata, layer panels, and thumbnails stay valid.
 */
export function buildThumbnailSvgFromPrimitives(
  primitives: Primitive3dSpec[],
): string {
  const shapes: string[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number, r: number) => {
    minX = Math.min(minX, x - r);
    minY = Math.min(minY, y - r);
    maxX = Math.max(maxX, x + r);
    maxY = Math.max(maxY, y + r);
  };

  for (const p of primitives) {
    const [px, py] = p.position;
    if (p.kind === 'tube' && p.points && p.points.length >= 2) {
      const r = p.tubeRadius ?? 2;
      for (const pt of p.points) expand(px + pt[0], -(py + pt[1]), r);
    } else {
      const r = Math.max(p.radius ?? 0, p.radiusTop ?? 0, p.radiusBottom ?? 0, (p.width ?? 0) * 0.5, (p.height ?? 0) * 0.5, 0.5);
      expand(px, -py, r);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -20;
    minY = -20;
    maxX = 20;
    maxY = 20;
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const s = 380 / span;
  const tx = (x: number) => Number((256 + (x - cx) * s).toFixed(1));
  const ty = (y: number) => Number((256 + (y - cy) * s).toFixed(1));

  const sorted = [...primitives].sort((a, b) => a.position[2] - b.position[2]);
  for (const p of sorted) {
    const [px, py] = p.position;
    const fill = p.color;
    if (p.kind === 'torus') {
      const R = (p.radius ?? 8) * s;
      const r = Math.max(2, (p.tubeRadius ?? 1.8) * s * 2);
      shapes.push(
        `<circle cx="${tx(px)}" cy="${ty(-py)}" r="${R.toFixed(1)}" fill="none" stroke="${fill}" stroke-width="${r.toFixed(1)}"/>`,
      );
    } else if (p.kind === 'tube' && p.points && p.points.length >= 2) {
      const d = p.points
        .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${tx(px + pt[0])} ${ty(-(py + pt[1]))}`)
        .join(' ');
      const sw = Math.max(4, (p.tubeRadius ?? 2) * s * 2);
      shapes.push(
        `<path d="${d}${p.closed ? ' Z' : ''}" fill="none" stroke="${fill}" stroke-width="${sw.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    } else if (p.kind === 'roundedBox') {
      const w = (p.width ?? 12) * s;
      const h = (p.height ?? 12) * s;
      const cr = (p.cornerRadius ?? 2) * s;
      shapes.push(
        `<rect x="${(tx(px) - w * 0.5).toFixed(1)}" y="${(ty(-py) - h * 0.5).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${cr.toFixed(1)}" fill="${fill}"/>`,
      );
    } else if (p.kind === 'capsule') {
      const w = (p.radius ?? 1.8) * 2 * s;
      const h = ((p.height ?? 6) + (p.radius ?? 1.8) * 2) * s;
      const rot = -p.rotation[2];
      shapes.push(
        `<rect x="${(tx(px) - w * 0.5).toFixed(1)}" y="${(ty(-py) - h * 0.5).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${(w * 0.5).toFixed(1)}" fill="${fill}" transform="rotate(${rot.toFixed(1)} ${tx(px)} ${ty(-py)})"/>`,
      );
    } else if (p.kind === 'cone') {
      const r = (p.radius ?? 3) * s;
      const h = (p.height ?? 6) * s;
      const x = tx(px);
      const y = ty(-py);
      const rot = -p.rotation[2];
      shapes.push(
        `<polygon points="${x},${(y - h * 0.5).toFixed(1)} ${(x - r).toFixed(1)},${(y + h * 0.5).toFixed(1)} ${(x + r).toFixed(1)},${(y + h * 0.5).toFixed(1)}" fill="${fill}" transform="rotate(${rot.toFixed(1)} ${x} ${y})"/>`,
      );
    } else {
      const r = Math.max(p.radius ?? 0, p.radiusTop ?? 0, p.radiusBottom ?? 0, 0.5) * s;
      shapes.push(`<circle cx="${tx(px)}" cy="${ty(-py)}" r="${r.toFixed(1)}" fill="${fill}"/>`);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${shapes.join('')}</svg>`;
}
