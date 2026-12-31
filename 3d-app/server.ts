import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { smoothSvgCornersVector } from './src/utils/svgCornerApi.ts';
import { smartCutSvgBackgroundAndShards } from './src/utils/svgSmartCutApi.ts';
import { sanitizeSvgSource } from './src/utils/svgSanitizer.ts';
import {
  normalizeAi3dStylePreset,
  sanitizeAi3dReconstructResponse,
} from './src/utils/ai3dSpec.ts';
import {
  buildThumbnailSvgFromPrimitives,
  sanitizeAi3dPrimitivesResponse,
} from './src/utils/primitive3dSpec.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      vectorSmoothApi: true,
      smartCutApi: true,
      aiSmoothConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  // Deterministic vector corner smoothing API (works offline/without any AI key)
  app.post('/api/geometry/smooth-corners', (req, res) => {
    const svgSource = req.body?.svgSource;
    const smoothness = req.body?.smoothness ?? 65;

    if (typeof svgSource !== 'string' || !svgSource.trim()) {
      res.status(400).json({ error: 'Missing or empty svgSource.' });
      return;
    }

    try {
      const result = smoothSvgCornersVector(svgSource, Number(smoothness));
      res.json({
        smoothedSvg: result.smoothedSvg,
        stats: result.stats,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to smooth SVG vector corners.',
      });
    }
  });

  // Server-side Gemini AI SVG Corner Repair & Smoothing API (Interactions API)
  app.post('/api/smooth-svg', async (req, res) => {
    const svgSource = req.body?.svgSource;
    const smoothness = Math.max(
      10,
      Math.min(100, Math.round(Number(req.body?.smoothness ?? 65) || 65)),
    );

    if (typeof svgSource !== 'string' || !svgSource.trim()) {
      res.status(400).json({ error: 'Missing or empty svgSource.' });
      return;
    }

    const sanitizedInput = sanitizeSvgSource(svgSource);
    if (!sanitizedInput.valid) {
      res.status(400).json({
        error: sanitizedInput.error ?? 'Invalid SVG vector source.',
      });
      return;
    }

    if (sanitizedInput.sanitizedSvg.length > 65000) {
      res.status(413).json({
        error:
          'SVG exceeds the AI repair limit (65 KB). Use Vector Smooth Corners (API) for large traced SVGs.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Use Smooth Corners (API) for instant vector corner rounding.',
      });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        system_instruction:
          'You are an expert SVG vector geometry refiner. Clean jagged anchor knots, self-intersections, and sharp corners on the provided SVG paths using tangent-continuous cubic Bezier curves (C/S) and arcs while strictly preserving viewBox, fill colors, layers, and overall silhouette. Never output scripts or event handlers.',
        input: `Refine and smoothly round all sharp corners and remove micro-notches in this SVG at smoothness ${smoothness}/100:\n\n${sanitizedInput.sanitizedSvg}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              smoothedSvg: {
                type: 'string',
                description:
                  'Complete valid <svg>...</svg> markup with smoothly rounded Bezier corners.',
              },
              notes: {
                type: 'string',
                description:
                  'Short plain-language summary of the corner smoothing improvements.',
              },
            },
            required: ['smoothedSvg', 'notes'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        smoothedSvg?: string;
        notes?: string;
      };
      const verified = sanitizeSvgSource(parsed.smoothedSvg ?? '');
      if (!verified.valid) {
        res.status(502).json({
          error:
            verified.error ??
            'AI returned invalid SVG geometry; original artwork preserved.',
        });
        return;
      }

      res.json({
        smoothedSvg: verified.sanitizedSvg,
        notes: parsed.notes ?? 'AI-refined smooth Bezier corners.',
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to smooth SVG with Gemini API.';
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: msg,
      });
    }
  });

  // Deterministic SVG background-plate & micro-shard cutter API
  app.post('/api/geometry/smart-cut-svg', (req, res) => {
    const svgSource = req.body?.svgSource;
    if (typeof svgSource !== 'string' || !svgSource.trim()) {
      res.status(400).json({ error: 'Missing or empty svgSource.' });
      return;
    }

    try {
      const result = smartCutSvgBackgroundAndShards(svgSource);
      res.json({
        cutSvg: result.cutSvg,
        stats: result.stats,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to strip SVG background and shards.',
      });
    }
  });

  // Server-side Gemini Vision "Brain" Cutout & Vectorizer API (Interactions API)
  app.post('/api/brain-cut-svg', async (req, res) => {
    const imageBase64 =
      typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim()
        : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' &&
      /^image\/(png|jpeg|webp)$/i.test(req.body.mimeType.trim())
        ? req.body.mimeType.trim().toLowerCase()
        : 'image/png';
    const svgSource =
      typeof req.body?.svgSource === 'string' ? req.body.svgSource.trim() : '';
    const layerMode =
      req.body?.layerMode === 'silhouette' ? 'silhouette' : 'color-layers';

    if (!imageBase64 && !svgSource) {
      res
        .status(400)
        .json({ error: 'Provide either an image or SVG source to cut.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Use Smart Local Cut for instant background removal and hole cutting.',
      });
      return;
    }

    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    if (imageBase64) {
      inputBlocks.push({
        type: 'image',
        mime_type: mimeType,
        data: imageBase64,
      });
    }

    const modeHint =
      layerMode === 'silhouette'
        ? 'Output a single unified foreground <path> (with compound M...Z subpaths and fill-rule="evenodd" for all interior holes).'
        : 'Output 2 to 6 clean solid-filled <path> layers (e.g. crisp outer dark outline/frame, main icon shapes, and accents) with compound M...Z subpaths and fill-rule="evenodd" for every interior cutout hole.';

    const svgHint =
      svgSource && svgSource.length <= 45000
        ? `\n\nReference raw SVG markup (may contain unwanted white backdrop or broken shards to clean/replace):\n${svgSource}`
        : '';

    inputBlocks.push({
      type: 'text',
      text: `Analyze this artwork as an expert 3D CAD vector cutter. Remove ALL exterior white/solid backgrounds completely, cut out every enclosed interior cavity/hole accurately (using compound subpaths M...Z M...Z with fill-rule="evenodd"), eliminate gradient fragmentation/confetti shards by unifying gradients into clean solid shapes, and reconstruct smooth cubic Bezier (C) / arc (A) / line (L) SVG paths on a 512x512 viewBox. ${modeHint}${svgHint}`,
    });

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        store: false,
        system_instruction:
          'You are an expert 3D vector cutout & CAD SVG reconstruction engine. Your job is to accurately separate foreground objects from their background, cut clean interior holes (like rings, eyelets, and enclosed cutouts) via compound subpaths, avoid shattered gradient fragments, and output watertight, extrusion-ready <svg viewBox="0 0 512 512"> markup with zero background rectangle and zero scripts.',
        input: inputBlocks,
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              cutSvg: {
                type: 'string',
                description:
                  'Complete valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">...</svg> with transparent background, clean compound holes, and smooth Bezier curves.',
              },
              notes: {
                type: 'string',
                description:
                  'Brief plain-language description of what foreground layers and holes were cut.',
              },
            },
            required: ['cutSvg', 'notes'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        cutSvg?: string;
        notes?: string;
      };
      const verified = sanitizeSvgSource(parsed.cutSvg ?? '');
      if (!verified.valid) {
        res.status(502).json({
          error:
            verified.error ??
            'AI Brain Cut returned invalid SVG geometry.',
        });
        return;
      }

      res.json({
        cutSvg: verified.sanitizedSvg,
        notes: parsed.notes ?? 'AI Brain Cut extracted clean vector layers.',
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to run AI Brain Cut via Gemini API.';
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: msg,
      });
    }
  });

  // Server-side Gemini AI Pro 3D Multi-Layer Reconstruction API (Interactions API)
  app.post('/api/ai-3d-reconstruct', async (req, res) => {
    const rawBase64 =
      typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim()
        : '';
    const rawMime =
      typeof req.body?.mimeType === 'string'
        ? req.body.mimeType.trim().toLowerCase()
        : 'image/png';
    if (!/^image\/(png|jpeg|webp)$/.test(rawMime)) {
      res.status(400).json({
        error: 'Unsupported image MIME type. Upload a PNG, JPEG, or WebP image.',
      });
      return;
    }

    if (rawBase64.length > 13_400_000) {
      res.status(413).json({
        error: 'Uploaded image exceeds the 10 MB AI reconstruction limit.',
      });
      return;
    }

    const svgSource =
      typeof req.body?.svgSource === 'string' ? req.body.svgSource.trim() : '';
    if (!rawBase64 && !svgSource) {
      res.status(400).json({
        error: 'Provide an image or SVG source for AI 3D reconstruction.',
      });
      return;
    }

    const stylePreset = normalizeAi3dStylePreset(req.body?.stylePreset);
    const qualityMode = req.body?.qualityMode === 'fast' ? 'fast' : 'pro';
    const customPrompt =
      typeof req.body?.prompt === 'string'
        ? req.body.prompt.replace(/\s+/g, ' ').trim().slice(0, 400)
        : '';

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured yet. Add it securely under Settings > Secrets to enable Gemini AI Pro 3D reconstruction.',
      });
      return;
    }

    const styleGuidance: Record<string, string> = {
      'pro-glossy':
        'Style: Pro Glossy 3D icon (like Apple/Blender studio icons). Rich smooth colors/gradients, clearcoat ~0.62, roughness ~0.24, metalness ~0.08, plump soft-dome puffAmount ~0.65.',
      'soft-clay':
        'Style: Soft Tactile Clay 3D icon. Warm matte velvety finish, roughness ~0.68, metalness 0.0, clearcoat ~0.08, extra plush puffAmount ~0.82.',
      metallic:
        'Style: Precision Brushed/Polished Metallic 3D emblem. Sleek reflective finish, metalness ~0.88, roughness ~0.22, clearcoat ~0.45, clean bevels, puffAmount ~0.50.',
      'frosted-glass':
        'Style: Frosted Studio Glass / Acrylic 3D icon. Luminous gradients, roughness ~0.26, clearcoat ~0.75, metalness ~0.08, smooth curved puffAmount ~0.70.',
    };

    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    if (rawBase64) {
      inputBlocks.push({
        type: 'image',
        mime_type: rawMime,
        data: rawBase64,
      });
    }

    const svgHint =
      svgSource && svgSource.length <= 32000
        ? `\n\nOptional current SVG reference (reconstruct cleanly & straighten if tilted):\n${svgSource}`
        : '';
    const promptHint = customPrompt
      ? `\n\nUser direction: ${customPrompt}`
      : '';

    inputBlocks.push({
      type: 'text',
      text: `Reconstruct the subject of this artwork as a STRAIGHT, PERFECTLY FRONT-FACING, SYMMETRICAL, CAD-GRADE PROFESSIONAL 3D ICON on viewBox "0 0 512 512" (centered at x=256, y=256, filling ~72% of the frame).

CRITICAL CAD GEOMETRY RULES:
1. UN-TILT & DE-SKEW: If the source image is angled, tilted in 3D perspective, crooked ("baka"), or off-center (such as a tilted "@" symbol, angled alarm clock, or slanted icon), completely STRAIGHTEN it into a mathematically balanced front-facing orthographic blueprint. Never copy perspective distortion or baked drop shadows.
2. UNIFIED GLYPHS VS MULTI-PART OBJECTS:
   - If the subject is a single continuous symbol/letter (like "@", "&", "A", "S", logo monogram): build it as ONE mathematically exact, uniform-stroke, C1-tangent continuous closed compound path (or 1 crisp main body + 1 small separate accent layer if clearly distinct) so outer arcs, bowls, stems, and U-hooks NEVER split or overlap like mismatched rings!
   - If the subject is a multi-part object (like an alarm clock, camera, trophy, badge, shield, rocket): decompose distinct real parts into 2 to 8 clean layers with explicit zOffset & depth (e.g., clock body/legs, recessed dial, raised bezel, bells, striker, hands, center cap).
3. ZERO SELF-INTERSECTION & VALID HOLES: Every svgPathD must be valid closed SVG path data using only M, L, H, V, C, S, Q, T, A, Z commands. Every interior hole subpath MUST sit strictly inside its parent outer contour with generous wall thickness (>= 24px), opposite winding direction (CW outer, CCW inner), and ZERO overlap with outer edges. ZERO background rectangles, ZERO text tags, ZERO jagged points.
4. STUDIO COLORS & PLUSH 3D VOLUME: Sample the artwork's true harmonious colors as 6-digit hex codes with leading "#" (e.g. "#0b9ec9" and optional gradientEnd "#bce5be"). Give layers realistic depth (1.2 to 12), smooth bevelSize (0.6 to 2.0), bevelThickness (0.6 to 2.0), and gentle pillowed puffAmount (0.40 to 0.85) so the 3D render is lush, rounded, and studio-grade — never flat.
5. ${styleGuidance[stylePreset]}${promptHint}${svgHint}`,
    });

    try {
      const modelChain: Array<{ id: string; timeoutMs: number }> =
        qualityMode === 'fast'
          ? [
              { id: 'gemini-3.5-flash-lite', timeoutMs: 35_000 },
              { id: 'gemini-helium', timeoutMs: 120_000 },
            ]
          : [
              { id: 'gemini-helium', timeoutMs: 180_000 },
              { id: 'gemini-3.5-flash-lite', timeoutMs: 35_000 },
            ];
      let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
      let usedModel = modelChain[0].id;
      let lastErr: unknown = null;

      for (const candidateModel of modelChain) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), candidateModel.timeoutMs);
        try {
          interaction = await ai.interactions.create(
            {
              model: candidateModel.id,
              store: false,
              system_instruction:
                'You are a world-class 3D CAD icon designer and Blender/Cinema4D modeling director. You transform messy, tilted, or flat 2D images into straight, centered, mathematically exact, orthographic multi-layer 3D icon blueprints on a 512x512 canvas with uniform-stroke tangent-continuous SVG paths, valid non-overlapping opposite-winding holes, smooth rounded puff depth, and cohesive PBR materials. Always prefix hex colors with #. Output strictly valid JSON matching the requested schema.',
              input: inputBlocks,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    title: {
                      type: 'string',
                      description: 'Short name for the reconstructed 3D icon.',
                    },
                    notes: {
                      type: 'string',
                      description:
                        'Short plain-language summary of how the icon was straightened and layered into 3D.',
                    },
                    viewBox: {
                      type: 'string',
                      description: 'Always "0 0 512 512".',
                    },
                    layers: {
                      type: 'array',
                      description:
                        'Ordered list of 2 to 8 distinct straightened 3D parts stacked along Z.',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          role: {
                            type: 'string',
                            enum: [
                              'body',
                              'bezel',
                              'dial',
                              'accent',
                              'detail',
                              'cutout-frame',
                            ],
                          },
                          svgPathD: {
                            type: 'string',
                            description:
                              'Clean closed SVG path data on 0..512 canvas using M/L/C/S/A/Z with compound subpaths for holes.',
                          },
                          fill: {
                            type: 'string',
                            description: 'Primary hex color e.g. #0284c7.',
                          },
                          gradientEnd: {
                            type: 'string',
                            description:
                              'Optional secondary hex color for smooth studio gradient e.g. #6ee7b7.',
                          },
                          zOffset: {
                            type: 'number',
                            description: 'Z stack position (-8 to 14). Higher values sit in front.',
                          },
                          depth: {
                            type: 'number',
                            description: 'Extrusion depth for this layer (0.8 to 14).',
                          },
                          bevelSize: {
                            type: 'number',
                            description: 'Smooth rounded edge bevel width (0.3 to 2.2).',
                          },
                          bevelThickness: {
                            type: 'number',
                            description: 'Smooth rounded edge bevel thickness (0.3 to 2.2).',
                          },
                          puffAmount: {
                            type: 'number',
                            description: 'Soft pillowed 3D dome height (0.0 to 1.0).',
                          },
                          roughness: { type: 'number' },
                          metalness: { type: 'number' },
                          clearcoat: { type: 'number' },
                        },
                        required: [
                          'name',
                          'role',
                          'svgPathD',
                          'fill',
                          'zOffset',
                          'depth',
                          'bevelSize',
                          'bevelThickness',
                          'puffAmount',
                          'roughness',
                          'metalness',
                          'clearcoat',
                        ],
                      },
                    },
                  },
                  required: ['title', 'notes', 'viewBox', 'layers'],
                },
              },
            },
            { signal: controller.signal },
          );
          usedModel = candidateModel.id;
          break;
        } catch (modelErr) {
          lastErr = modelErr;
          const st =
            typeof (modelErr as { status?: number })?.status === 'number'
              ? (modelErr as { status: number }).status
              : 0;
          const isAbort =
            modelErr instanceof Error && /abort/i.test(modelErr.name + modelErr.message);
          if (!isAbort && st !== 429 && st !== 503 && st !== 500 && st !== 400) {
            throw modelErr;
          }
        } finally {
          clearTimeout(timer);
        }
      }

      if (!interaction) {
        throw lastErr ?? new Error('All Gemini models are temporarily busy.');
      }

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty 3D response.' });
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          error: 'Gemini returned malformed JSON while building 3D layers.',
        });
        return;
      }

      const verified = sanitizeAi3dReconstructResponse(parsedJson, stylePreset);
      if (!verified.valid || !verified.spec) {
        res.status(502).json({
          error:
            verified.error ??
            'AI Pro 3D response did not produce valid 3D layers.',
        });
        return;
      }

      res.json({
        ...verified.spec,
        stylePreset,
        model: usedModel,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to reconstruct 3D model via Gemini API.';
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: msg,
      });
    }
  });

  // Server-side Gemini AI Original 3D Elements (Volumetric Three.js Primitives) API
  app.post('/api/ai-3d-primitives', async (req, res) => {
    const rawBase64 =
      typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim()
        : '';
    const rawMime =
      typeof req.body?.mimeType === 'string'
        ? req.body.mimeType.trim().toLowerCase()
        : 'image/png';
    if (!/^image\/(png|jpeg|webp)$/.test(rawMime)) {
      res.status(400).json({
        error: 'Unsupported image MIME type. Upload a PNG, JPEG, or WebP image.',
      });
      return;
    }

    if (rawBase64.length > 13_400_000) {
      res.status(413).json({
        error: 'Uploaded image exceeds the 10 MB AI modeling limit.',
      });
      return;
    }

    const svgSource =
      typeof req.body?.svgSource === 'string' ? req.body.svgSource.trim() : '';
    const customPrompt =
      typeof req.body?.prompt === 'string'
        ? req.body.prompt.replace(/\s+/g, ' ').trim().slice(0, 400)
        : '';

    if (!rawBase64 && !svgSource && !customPrompt) {
      res.status(400).json({
        error: 'Provide an image, SVG source, or description to build 3D elements.',
      });
      return;
    }

    const stylePreset = normalizeAi3dStylePreset(req.body?.stylePreset);
    const qualityMode = req.body?.qualityMode === 'fast' ? 'fast' : 'pro';

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured yet. Add it securely under Settings > Secrets to build Original 3D Elements with Gemini AI.',
      });
      return;
    }

    const styleGuidance: Record<string, string> = {
      'pro-glossy':
        'Finish: Pro Glossy Blender/Spline studio 3D (roughness 0.18-0.30, metalness 0.04-0.12 for plastics / 0.85 for metal accents, clearcoat 0.55-0.80).',
      'soft-clay':
        'Finish: Soft Tactile Clay 3D (matte velvety, roughness 0.58-0.75, metalness 0.0, clearcoat 0.05-0.15).',
      metallic:
        'Finish: Precision Polished/Brushed Metal 3D (metalness 0.80-0.95, roughness 0.16-0.28, clearcoat 0.40-0.65).',
      'frosted-glass':
        'Finish: Frosted Studio Glass/Acrylic 3D (roughness 0.22-0.34, metalness 0.04-0.12, clearcoat 0.72-0.90).',
    };

    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    if (rawBase64) {
      inputBlocks.push({
        type: 'image',
        mime_type: rawMime,
        data: rawBase64,
      });
    }

    const svgHint =
      svgSource && svgSource.length <= 24000
        ? `\n\nOptional SVG context:\n${svgSource}`
        : '';
    const promptHint = customPrompt
      ? `\n\nUser request: ${customPrompt}`
      : '';

    inputBlocks.push({
      type: 'text',
      text: `Sculpt the MAIN FOREGROUND SUBJECT as a TRUE, SOLID, VOLUMETRIC 3D MODEL built strictly from 1 to 24 real Three.js 3D primitives (NOT a flat extruded image and NOT a wrinkled plastic cutout).

COMPLETELY IGNORE AND REMOVE ALL backgrounds (sky, solid color plates, white boxes, watermarks, drop shadows, floor reflections, extra grid items, text labels). Output ONLY the hero 3D object centered at [0, 0, 0] facing +Z, fitting nicely inside X/Y in [-16..16], Z in [-10..10].

AVAILABLE PRIMITIVE KINDS & EXACT REQUIRED FIELDS:
- "sphere": { radius } — balls, knobs, bell finials, eyes, center caps, droplets, nodes
- "hemisphere": { radius } — watertight rounded domes (alarm clock bells, mushroom caps, bowls, lids). Flat base faces -Y, dome points +Y.
- "torus": { radius, tubeRadius, arcDeg? } — hollow rings with TRUE PERMANENT THROUGH-HOLES! Lies in XY plane with the HOLE facing +Z. Use for bezels, frames, donuts, handles, arches (arcDeg=180).
- "cylinder": { radiusTop, radiusBottom, height } — drums, clock bodies, dials, pillars, rims, button stems. DEFAULT AXIS IS Y-UP!
- "capsule": { radius, height } — silky pill-rounded sticks, clock hands, legs, arms, fingers, handles. DEFAULT AXIS IS Y-UP!
- "roundedBox": { width, height, depth, cornerRadius } — filleted chunky 3D tiles, shields, cards, dice, cameras, bodies. Faces +Z.
- "cone": { radius, height } — spikes, party/witch hats, noses, sound-wave bursts, flame tips. DEFAULT TIP POINTS +Y!
- "tube": { points: [[x,y,z], ...], tubeRadius, closed? } — smooth continuous rounded 3D curves & spirals with spherical end caps! Ideal for "@", "&", "S", curved handles, arches, stems, ribbons, loops. ALWAYS put points in [-14..14] units with tubeRadius ~1.2-2.2!

CRITICAL THREE.JS AXIS ORIENTATION RULES (FOLLOW EXACTLY!):
1. Front-facing clock/badge/wheel cylinder body or recessed dial facing +Z MUST have rotation [90, 0, 0]!
   Example alarm clock stack facing +Z:
   - body cylinder: position [0, 0, 0], rotation [90, 0, 0], radiusTop 10.5, radiusBottom 10.5, height 7.5
   - white dial cylinder: position [0, 0, 3.0], rotation [90, 0, 0], radiusTop 8.4, radiusBottom 8.4, height 1.8
   - hollow bezel torus: position [0, 0, 3.4], rotation [0, 0, 0], radius 9.4, tubeRadius 1.8 (creates a REAL recessed cavity!)
   - left bell hemisphere: position [-7.2, 9.2, 0], rotation [0, 0, 36], radius 4.3 (tilts outward left!)
   - right bell hemisphere: position [7.2, 9.2, 0], rotation [0, 0, -36], radius 4.3 (tilts outward right!)
   - top hammer stem cylinder: position [0, 11.4, 0], rotation [0, 0, 0], radiusTop 0.8, radiusBottom 0.8, height 3.2
   - top hammer bar capsule: position [0, 13.0, 0], rotation [0, 0, 90], radius 1.2, height 2.6
   - front legs capsule: position [-5.8, -9.8, 1.5] rot [0,0,-28] and [5.8, -9.8, 1.5] rot [0,0,28]
   - hour/minute hands capsule: at z=4.3 (IN FRONT of dial!), rotated around Z only (e.g. [0,0,38] and [0,0,-65]) so they lie parallel to the dial face!
   - center hub cylinder: position [0, 0, 4.5], rotation [90, 0, 0], radiusTop 1.5, radiusBottom 1.5, height 1.5
   - floating sound wave bursts (if visible): flattened cones or capsules at top-right pointing outward around Z!
2. "torus" ALREADY lies in XY with its hole facing +Z — keep rotation [0, 0, 0] for front-facing rings.
3. For a continuous symbol/letter like "@": use 1 or 2 smooth "tube" primitives (NEVER invent invalid kinds!) with 18 to 30 ordered XY points inside [-12..12] tracing the clean inner bowl/stem + outer wrap curve with generous air gap and tubeRadius ~1.4-1.8 — straightened cleanly facing +Z with ZERO perspective tilt!
4. Add generous depth separation and solid overlaps so parts connect naturally like a real toy/Blender icon (no accidentally floating disconnected bells or hands buried behind the dial!).
5. Sample rich harmonious 6-digit hex colors WITH leading "#" (e.g. "#2b7de9", gradientEnd "#58a6ff").
6. ${styleGuidance[stylePreset]}${promptHint}${svgHint}`,
    });

    try {
      const modelChain: Array<{ id: string; timeoutMs: number }> =
        qualityMode === 'fast'
          ? [
              { id: 'gemini-3.5-flash-lite', timeoutMs: 45_000 },
              { id: 'gemini-helium', timeoutMs: 120_000 },
            ]
          : [
              { id: 'gemini-helium', timeoutMs: 150_000 },
              { id: 'gemini-3.5-flash-lite', timeoutMs: 45_000 },
            ];

      let verifiedSpec: ReturnType<typeof sanitizeAi3dPrimitivesResponse>['spec'] | null = null;
      let usedModel = modelChain[0].id;
      let lastErr: unknown = null;
      let lastValidationError: string | undefined;

      for (const candidateModel of modelChain) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), candidateModel.timeoutMs);
        try {
          const interaction = await ai.interactions.create(
            {
              model: candidateModel.id,
              store: false,
              system_instruction:
                'You are a master Blender, Spline, and Cinema4D 3D icon modeler. Given any image or description, you strip away 100% of backgrounds, watermarks, and extra clutter, straighten tilted subjects to face +Z cleanly, and reconstruct the hero subject out of real volumetric Three.js 3D primitives (sphere, hemisphere, torus, cylinder, capsule, roundedBox, cone, tube) with mathematically exact positions, rotations, overlaps, and studio PBR colors. Always include "points" ([[x,y,z],...]) when kind is "tube". Always prefix hex colors with #. Output strictly valid JSON matching the requested schema.',
              input: inputBlocks,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    title: {
                      type: 'string',
                      description: 'Short name for the 3D object.',
                    },
                    notes: {
                      type: 'string',
                      description:
                        'Brief summary of the real 3D parts constructed and background removed.',
                    },
                    primitives: {
                      type: 'array',
                      description: '1 to 24 real volumetric Three.js 3D primitives.',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          kind: {
                            type: 'string',
                            enum: [
                              'sphere',
                              'hemisphere',
                              'torus',
                              'cylinder',
                              'capsule',
                              'roundedBox',
                              'cone',
                              'tube',
                            ],
                          },
                          position: {
                            type: 'array',
                            items: { type: 'number' },
                            description: '[x, y, z] center inside roughly [-16..16, -16..16, -10..10]',
                          },
                          rotation: {
                            type: 'array',
                            items: { type: 'number' },
                            description: '[rx, ry, rz] Euler rotation in degrees',
                          },
                          scale: {
                            type: 'array',
                            items: { type: 'number' },
                            description: '[sx, sy, sz] non-uniform stretch (usually [1,1,1])',
                          },
                          radius: { type: 'number' },
                          radiusTop: { type: 'number' },
                          radiusBottom: { type: 'number' },
                          tubeRadius: { type: 'number' },
                          height: { type: 'number' },
                          width: { type: 'number' },
                          depth: { type: 'number' },
                          cornerRadius: { type: 'number' },
                          arcDeg: { type: 'number' },
                          points: {
                            type: 'array',
                            description: 'Required ordered 3D control points [[x,y,z], ...] for kind="tube"',
                            items: {
                              type: 'array',
                              items: { type: 'number' },
                            },
                          },
                          closed: { type: 'boolean' },
                          color: { type: 'string', description: 'Hex color e.g. #2b7de9' },
                          gradientEnd: {
                            type: 'string',
                            description: 'Optional gradient end hex color e.g. #6ee7b7',
                          },
                          roughness: { type: 'number' },
                          metalness: { type: 'number' },
                          clearcoat: { type: 'number' },
                          opacity: { type: 'number' },
                        },
                        required: [
                          'name',
                          'kind',
                          'position',
                          'rotation',
                          'scale',
                          'color',
                          'roughness',
                          'metalness',
                          'clearcoat',
                        ],
                      },
                    },
                  },
                  required: ['title', 'notes', 'primitives'],
                },
              },
            },
            { signal: controller.signal },
          );
          const rawText = interaction.output_text?.trim();
          if (!rawText) {
            lastValidationError = 'Gemini returned an empty 3D elements response.';
            continue;
          }
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(rawText);
          } catch {
            lastValidationError = 'Gemini returned malformed JSON while building 3D elements.';
            continue;
          }
          const verified = sanitizeAi3dPrimitivesResponse(parsedJson, stylePreset);
          if (!verified.valid || !verified.spec) {
            lastValidationError =
              verified.error ?? 'AI response did not contain valid 3D primitive elements.';
            console.warn(
              `[ai-3d-primitives] ${candidateModel.id} invalid output:`,
              lastValidationError,
            );
            continue;
          }
          verifiedSpec = verified.spec;
          usedModel = candidateModel.id;
          break;
        } catch (modelErr) {
          lastErr = modelErr;
          const st =
            typeof (modelErr as { status?: number })?.status === 'number'
              ? (modelErr as { status: number }).status
              : 0;
          const isAbort =
            modelErr instanceof Error && /abort/i.test(modelErr.name + modelErr.message);
          if (!isAbort && st !== 429 && st !== 503 && st !== 500 && st !== 400) {
            throw modelErr;
          }
        } finally {
          clearTimeout(timer);
        }
      }

      if (!verifiedSpec) {
        if (lastValidationError && !lastErr) {
          res.status(502).json({ error: lastValidationError });
          return;
        }
        throw lastErr ?? new Error(lastValidationError ?? 'All Gemini models are temporarily busy.');
      }

      const thumbnailSvg = buildThumbnailSvgFromPrimitives(verifiedSpec.primitives);
      res.json({
        ...verifiedSpec,
        thumbnailSvg,
        model: usedModel,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to build 3D elements via Gemini API.';
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: msg,
      });
    }
  });

  // Server-side Gemini Vision Smart Color & Part Segmentation API (Interactions API)
  app.post('/api/ai-segment-3d', async (req, res) => {
    const rawBase64 =
      typeof req.body?.imageBase64 === 'string'
        ? req.body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim()
        : '';
    const rawMime =
      typeof req.body?.mimeType === 'string'
        ? req.body.mimeType.trim().toLowerCase()
        : 'image/png';

    if (!rawBase64) {
      res.status(400).json({ error: 'Missing imageBase64 for AI part analysis.' });
      return;
    }
    if (!/^image\/(png|jpeg|webp)$/.test(rawMime)) {
      res.status(400).json({
        error: 'Unsupported image MIME type. Use PNG, JPEG, or WebP.',
      });
      return;
    }
    if (rawBase64.length > 13_400_000) {
      res.status(413).json({
        error: 'Uploaded image exceeds the 10 MB AI analysis limit.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets yet.',
      });
      return;
    }

    try {
      const modelChain: Array<{ id: string; timeoutMs: number }> = [
        { id: 'gemini-helium', timeoutMs: 45_000 },
        { id: 'gemini-3.5-flash-lite', timeoutMs: 30_000 },
      ];
      let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
      let usedModel = modelChain[0].id;
      let lastErr: unknown = null;

      for (const candidate of modelChain) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), candidate.timeoutMs);
        try {
          interaction = await ai.interactions.create(
            {
              model: candidate.id,
              store: false,
              generation_config: { thinking_level: 'low' },
              system_instruction:
                'You are a precision color-separation and 3D icon analysis engineer. Examine the uploaded icon/graphic carefully and list EVERY distinct solid color segment/part — even very close neighboring hues (such as hot pink vs rose pink, sky blue vs medium blue vs periwinkle). Exclude pure background and pure black outline strokes. Output strictly valid JSON matching the schema.',
              input: [
                {
                  type: 'image',
                  mime_type: rawMime,
                  data: rawBase64,
                },
                {
                  type: 'text',
                  text: `Count and list every distinct solid foreground color segment/part in this artwork (up to 16 parts) with its exact 6-digit hex color (leading "#") and a short friendly name (e.g. "Hot Pink Wedge", "Rose Pink Wedge", "Sky Blue Wedge", "Eyedropper Bulb"). Do NOT merge similar neighboring colors! Also recommend the best 3D style:
- "segmented-3d" for multi-color flat/outlined icons, color wheels, charts, badges (4+ distinct solid colors, whether outlined OR borderless)
- "flat-blend" for 1-3 color tools/logos (like a blue pen or monochrome icon)
- "soft-3d" for smooth continuous gradients or glossy 3D renders.`,
                },
              ],
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    recommendedStyle: {
                      type: 'string',
                      enum: ['segmented-3d', 'flat-blend', 'soft-3d'],
                    },
                    summary: {
                      type: 'string',
                      description: 'Short 1-sentence summary of the detected parts.',
                    },
                    parts: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          hex: { type: 'string' },
                          isForeground: { type: 'boolean' },
                        },
                        required: ['name', 'hex'],
                      },
                    },
                  },
                  required: ['recommendedStyle', 'summary', 'parts'],
                },
              },
            },
            { signal: controller.signal },
          );
          usedModel = candidate.id;
          break;
        } catch (err) {
          lastErr = err;
          const st =
            typeof (err as { status?: number })?.status === 'number'
              ? (err as { status: number }).status
              : 0;
          const isAbort =
            err instanceof Error && /abort/i.test(err.name + err.message);
          if (!isAbort && st !== 429 && st !== 503 && st !== 500 && st !== 400) {
            throw err;
          }
        } finally {
          clearTimeout(timer);
        }
      }

      if (!interaction) {
        throw lastErr ?? new Error('AI part analysis timed out.');
      }

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty part analysis.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        recommendedStyle?: string;
        summary?: string;
        parts?: Array<{ name?: string; hex?: string; isForeground?: boolean }>;
      };

      const style =
        parsed.recommendedStyle === 'segmented-3d' ||
        parsed.recommendedStyle === 'soft-3d' ||
        parsed.recommendedStyle === 'flat-blend'
          ? parsed.recommendedStyle
          : 'flat-blend';

      const cleanParts = (Array.isArray(parsed.parts) ? parsed.parts : [])
        .map((p, idx) => {
          const hexRaw = typeof p.hex === 'string' ? p.hex.trim() : '';
          const hex = /^#?[0-9a-fA-F]{6}$/.test(hexRaw)
            ? '#' + hexRaw.replace('#', '').toLowerCase()
            : '';
          const name =
            typeof p.name === 'string' && p.name.trim()
              ? p.name.trim().slice(0, 48)
              : `Part ${idx + 1}`;
          return hex
            ? {
                name,
                hex,
                isForeground: Boolean(p.isForeground),
              }
            : null;
        })
        .filter((p): p is { name: string; hex: string; isForeground: boolean } => Boolean(p))
        .slice(0, 16);

      if (cleanParts.length === 0) {
        res.status(502).json({
          error: 'No valid foreground color parts were returned by the API.',
        });
        return;
      }

      res.json({
        recommendedStyle: style,
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 220)
            : `Detected ${cleanParts.length} distinct foreground colors.`,
        parts: cleanParts,
        model: usedModel,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to analyze image parts via Gemini API.';
      res.status(status >= 400 && status < 600 ? status : 502).json({
        error: msg,
      });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const htmlPath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SKILL ITBD server running on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
