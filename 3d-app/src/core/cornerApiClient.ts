import type { SmoothSvgApiStats } from '../utils/svgCornerApi';

export interface VectorSmoothCornerResponse {
  smoothedSvg: string;
  stats: SmoothSvgApiStats;
}

export interface AiSmoothSvgResponse {
  smoothedSvg: string;
  notes: string;
  model: string;
}

export async function requestVectorSmoothCorners(
  svgSource: string,
  smoothness: number,
): Promise<VectorSmoothCornerResponse> {
  const res = await fetch('/api/geometry/smooth-corners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ svgSource, smoothness }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    smoothedSvg?: string;
    stats?: SmoothSvgApiStats;
    error?: string;
  };
  if (!res.ok || !data.smoothedSvg || !data.stats) {
    throw new Error(data.error ?? `Smooth Corners API error (${res.status})`);
  }
  return { smoothedSvg: data.smoothedSvg, stats: data.stats };
}

export async function requestAiSmoothSvg(
  svgSource: string,
  smoothness: number,
): Promise<AiSmoothSvgResponse> {
  const res = await fetch('/api/smooth-svg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ svgSource, smoothness }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    smoothedSvg?: string;
    notes?: string;
    model?: string;
    error?: string;
  };
  if (!res.ok || !data.smoothedSvg) {
    throw new Error(data.error ?? `AI Smooth SVG API error (${res.status})`);
  }
  return {
    smoothedSvg: data.smoothedSvg,
    notes: data.notes ?? 'AI-refined smooth Bezier corners.',
    model: data.model ?? 'gemini-4-hydrogen',
  };
}

export interface SmartCutSvgApiResponse {
  cutSvg: string;
  stats: {
    backgroundLayersRemoved: number;
    microShardsRemoved: number;
    elementsKept: number;
  };
}

export async function requestSmartCutSvg(
  svgSource: string,
): Promise<SmartCutSvgApiResponse> {
  const res = await fetch('/api/geometry/smart-cut-svg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ svgSource }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    cutSvg?: string;
    stats?: SmartCutSvgApiResponse['stats'];
    error?: string;
  };
  if (!res.ok || !data.cutSvg || !data.stats) {
    throw new Error(data.error ?? `Smart Cut API error (${res.status})`);
  }
  return { cutSvg: data.cutSvg, stats: data.stats };
}

export interface AiBrainCutResponse {
  cutSvg: string;
  notes: string;
  model: string;
}

export async function requestAiBrainCutSvg(payload: {
  imageBase64?: string;
  mimeType?: string;
  svgSource?: string;
  layerMode?: 'silhouette' | 'color-layers';
}): Promise<AiBrainCutResponse> {
  const res = await fetch('/api/brain-cut-svg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    cutSvg?: string;
    notes?: string;
    model?: string;
    error?: string;
  };
  if (!res.ok || !data.cutSvg) {
    throw new Error(data.error ?? `AI Brain Cut API error (${res.status})`);
  }
  return {
    cutSvg: data.cutSvg,
    notes: data.notes ?? 'AI Brain Cut extracted clean foreground layers.',
    model: data.model ?? 'gemini-4-hydrogen',
  };
}

export interface AiServiceHealth {
  ok: boolean;
  aiConfigured: boolean;
}

export async function fetchAiServiceHealth(): Promise<AiServiceHealth> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return { ok: false, aiConfigured: false };
    const data = (await res.json()) as {
      ok?: boolean;
      aiSmoothConfigured?: boolean;
    };
    return {
      ok: Boolean(data.ok),
      aiConfigured: Boolean(data.aiSmoothConfigured),
    };
  } catch {
    return { ok: false, aiConfigured: false };
  }
}

export interface AiPro3dReconstructResponse {
  title: string;
  notes: string;
  viewBox: string;
  combinedSvg: string;
  layers: import('../types/studio').Ai3dLayerSpec[];
  stylePreset: import('../types/studio').Ai3dStylePreset;
  model: string;
}

export async function requestAiPro3dReconstruct(payload: {
  imageBase64?: string;
  mimeType?: string;
  svgSource?: string;
  stylePreset?: import('../types/studio').Ai3dStylePreset;
  qualityMode?: 'pro' | 'fast';
  prompt?: string;
}): Promise<AiPro3dReconstructResponse> {
  const res = await fetch('/api/ai-3d-reconstruct', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AiPro3dReconstructResponse> & {
    error?: string;
  };
  if (!res.ok || !data.combinedSvg || !Array.isArray(data.layers) || data.layers.length === 0) {
    throw new Error(data.error ?? `Gemini AI Pro 3D API error (${res.status})`);
  }
  return {
    title: data.title ?? 'AI Pro 3D Icon',
    notes: data.notes ?? 'Straightened multi-layer 3D model reconstructed with Gemini AI.',
    viewBox: data.viewBox ?? '0 0 512 512',
    combinedSvg: data.combinedSvg,
    layers: data.layers,
    stylePreset: data.stylePreset ?? 'pro-glossy',
    model: data.model ?? 'gemini-4-hydrogen',
  };
}

export interface Ai3dPrimitivesResponse {
  title: string;
  notes: string;
  stylePreset: import('../types/studio').Ai3dStylePreset;
  primitives: import('../types/studio').Primitive3dSpec[];
  thumbnailSvg: string;
  model: string;
}

export async function requestAi3dPrimitives(payload: {
  imageBase64?: string;
  mimeType?: string;
  svgSource?: string;
  stylePreset?: import('../types/studio').Ai3dStylePreset;
  qualityMode?: 'pro' | 'fast';
  prompt?: string;
}): Promise<Ai3dPrimitivesResponse> {
  const res = await fetch('/api/ai-3d-primitives', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<Ai3dPrimitivesResponse> & {
    error?: string;
  };
  if (
    !res.ok ||
    !Array.isArray(data.primitives) ||
    data.primitives.length === 0 ||
    !data.thumbnailSvg
  ) {
    throw new Error(data.error ?? `Original 3D Elements API error (${res.status})`);
  }
  return {
    title: data.title ?? 'Original 3D Element',
    notes: data.notes ?? 'Built from real volumetric 3D primitives.',
    stylePreset: data.stylePreset ?? 'pro-glossy',
    primitives: data.primitives,
    thumbnailSvg: data.thumbnailSvg,
    model: data.model ?? 'gemini-3.5-flash-lite',
  };
}

export interface AiSegmentPlanPart {
  name: string;
  hex: string;
  isForeground: boolean;
}

export interface AiSegmentPlanResponse {
  recommendedStyle: 'segmented-3d' | 'flat-blend' | 'soft-3d';
  summary: string;
  parts: AiSegmentPlanPart[];
  model: string;
}

export async function requestAiSegmentPlan(payload: {
  imageBase64: string;
  mimeType?: string;
}): Promise<AiSegmentPlanResponse> {
  const res = await fetch('/api/ai-segment-3d', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AiSegmentPlanResponse> & {
    error?: string;
  };
  if (!res.ok || !Array.isArray(data.parts) || data.parts.length === 0) {
    throw new Error(data.error ?? `Smart Parts API error (${res.status})`);
  }
  return {
    recommendedStyle: data.recommendedStyle ?? 'flat-blend',
    summary:
      data.summary ?? `Detected ${data.parts.length} distinct foreground colors.`,
    parts: data.parts,
    model: data.model ?? 'gemini-helium',
  };
}


