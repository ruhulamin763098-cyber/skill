export interface SvgSamplePreset {
  id: string;
  name: string;
  category: string;
  description: string;
  svg: string;
}

export const SVG_SAMPLES: SvgSamplePreset[] = [
  {
    id: 'ruhul-emblem',
    name: 'Prism Crest Emblem',
    category: 'Multi-Path',
    description: 'Layered geometric shield with cutout ring and center prism',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <path fill="#22d3ee" d="M100 12 L178 44 L178 106 C178 148 143 178 100 190 C57 178 22 148 22 106 L22 44 Z M100 36 L44 59 L44 106 C44 137 69 160 100 170 C131 160 156 137 156 106 L156 59 Z" />
  <path fill="#8b5cf6" d="M100 54 L140 94 L100 146 L60 94 Z M100 76 L80 96 L100 120 L120 96 Z" />
  <circle fill="#38bdf8" cx="100" cy="96" r="10" />
</svg>`,
  },
  {
    id: 'star-ring',
    name: 'Nova Star Badge',
    category: 'Compound Hole',
    description: 'Five-pointed star inside a bevelled outer ring',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <path fill="#f59e0b" d="M100 12 A88 88 0 1 0 100 188 A88 88 0 1 0 100 12 Z M100 32 A68 68 0 1 1 100 168 A68 68 0 1 1 100 32 Z" />
  <polygon fill="#fbbf24" points="100,42 117,78 156,84 128,112 135,151 100,132 65,151 72,112 44,84 83,78" />
</svg>`,
  },
  {
    id: 'hex-gear',
    name: 'Hex Precision Cog',
    category: 'Mechanical',
    description: 'Industrial hexagon frame with inner circular bore',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <path fill="#94a3b8" d="M100 16 L172 58 L172 142 L100 184 L28 142 L28 58 Z M100 56 A44 44 0 1 0 100 144 A44 44 0 1 0 100 56 Z" />
  <rect fill="#38bdf8" x="88" y="88" width="24" height="24" rx="4" />
</svg>`,
  },
  {
    id: 'botanical-mark',
    name: 'Botanical Twin Leaf',
    category: 'Organic Curves',
    description: 'Smooth cubic Bezier curves for testing curve segment fidelity',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <path fill="#10b981" d="M96 176 C44 166 20 116 32 64 C66 56 102 82 100 142 C100 156 98 168 96 176 Z" />
  <path fill="#34d399" d="M104 176 C156 166 180 116 168 64 C134 56 98 82 100 142 C100 156 102 168 104 176 Z" />
  <path fill="#059669" d="M100 20 C122 46 124 84 100 114 C76 84 78 46 100 20 Z" />
</svg>`,
  },
  {
    id: 'monogram-v3d',
    name: 'Vector 3D Monogram',
    category: 'Geometric Type',
    description: 'Sharp architectural block emblem with negative-space cutouts',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160" width="240" height="160">
  <path fill="#6366f1" d="M20 24 H94 C118 24 132 38 132 58 C132 76 120 88 102 92 L134 136 H104 L76 96 H48 V136 H20 Z M48 48 V74 H88 C98 74 104 68 104 61 C104 54 98 48 88 48 Z" />
  <path fill="#22d3ee" d="M150 24 H196 C214 24 224 36 224 54 V106 C224 124 214 136 196 136 H150 Z M176 48 V112 H194 C198 112 200 108 200 102 V58 C200 52 198 48 194 48 Z" />
</svg>`,
  },
  {
    id: 'stroke-blueprint',
    name: 'Circuit Stroke Path',
    category: 'Stroke Conversion',
    description: 'Tests automatic stroke-to-3D outline conversion & open path handling',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <path fill="none" stroke="#22d3ee" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" d="M32 140 L32 56 L84 56 L108 92 L164 92" />
  <circle fill="none" stroke="#8b5cf6" stroke-width="10" cx="100" cy="128" r="34" />
  <circle fill="#38bdf8" cx="164" cy="92" r="14" />
</svg>`,
  },
];
