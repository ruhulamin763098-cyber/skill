import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Scissors, Sparkles, X } from 'lucide-react';
import type {
  Ai3dLayerSpec,
  Ai3dStylePreset,
  Element3dLayerSpec,
  ImageTextureAsset,
  Primitive3dSpec,
} from '../types/studio';
import {
  requestAiPro3dReconstruct,
  requestAiSegmentPlan,
  type AiSegmentPlanPart,
} from '../core/cornerApiClient';
import {
  rgbaToPngDataUrl,
  rgbaToResizedPngDataUrl,
  type DecodedRasterImage,
} from '../utils/browserRasterCut';
import { extractElementLayersFromCutoutRgba } from '../utils/elementLayerExtractor';
import { extractSegmentedPartsFromCutoutRgba } from '../utils/segmented3dExtractor';
import {
  buildTexturedCutoutFromRgba,
  type RasterCutStats,
} from '../utils/rasterVectorCut';
import {
  DEFAULT_EDGE_ROUNDNESS,
  type CutoutIconStyle,
} from '../utils/edgeRounding';
import { CutoutTurntablePreview } from './CutoutTurntablePreview';

export interface AppliedCutImagePayload {
  name: string;
  fileName: string;
  svgSource: string;
  imageAsset?: ImageTextureAsset;
  solidDepth?: number;
  edgeRoundness?: number;
  contourSmoothness?: number;
  elementLayers?: Element3dLayerSpec[];
  elementReliefEnabled?: boolean;
  elementDepthScale?: number;
  aiLayers?: Ai3dLayerSpec[];
  primitives?: Primitive3dSpec[];
  aiStylePreset?: Ai3dStylePreset;
  aiNotes?: string;
}

interface ImageCutModalProps {
  image: DecodedRasterImage;
  onClose: () => void;
  onApplyCutImage: (payload: AppliedCutImagePayload) => void;
}

export function ImageCutModal({
  image,
  onClose,
  onApplyCutImage,
}: ImageCutModalProps) {
  const [cutInteriorHoles, setCutInteriorHoles] = useState(true);
  const [bgTolerance, setBgTolerance] = useState(46);
  const [contourSmoothness, setContourSmoothness] = useState(64);
  const [iconStyle, setIconStyle] = useState<CutoutIconStyle>('flat-blend');
  const [segmentedFinish, setSegmentedFinish] = useState<
    'cushion' | 'rounded' | 'crisp'
  >('cushion');
  const [segmentedBaseStyle, setSegmentedBaseStyle] = useState<
    'white-ring' | 'dark-groove' | 'none'
  >('none');
  const [solidDepth, setSolidDepth] = useState(14);
  const [edgeRoundness, setEdgeRoundness] = useState(DEFAULT_EDGE_ROUNDNESS);
  const [elementReliefEnabled, setElementReliefEnabled] = useState(true);
  const [elementDepthScale, setElementDepthScale] = useState(1.0);
  const [reliefStrength, setReliefStrength] = useState(65);
  const [showOriginal2d, setShowOriginal2d] = useState(false);
  const [aiPaletteHints, setAiPaletteHints] = useState<string[] | null>(null);
  const [aiDetectedParts, setAiDetectedParts] = useState<
    AiSegmentPlanPart[] | null
  >(null);
  const [aiApiLoading, setAiApiLoading] = useState<
    'segment' | 'reconstruct' | null
  >(null);
  const [aiApiMessage, setAiApiMessage] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const autoSelectedKeyRef = useRef<string | null>(null);

  const localCut = useMemo(() => {
    return buildTexturedCutoutFromRgba(image.rgba, image.width, image.height, {
      bgTolerance,
      cutInteriorHoles,
      contourSmoothness,
      reliefStrength,
    });
  }, [
    bgTolerance,
    contourSmoothness,
    cutInteriorHoles,
    image.height,
    image.rgba,
    image.width,
    reliefStrength,
  ]);

  const cutoutPreviewDataUrl = useMemo(() => {
    if (localCut.stats.layersCount === 0) return '';
    return rgbaToPngDataUrl(
      localCut.previewRgba,
      localCut.cutWidth,
      localCut.cutHeight,
    );
  }, [localCut]);

  const segmentedResult = useMemo(() => {
    if (localCut.stats.layersCount === 0) {
      return {
        layers: [] as Element3dLayerSpec[],
        isSegmentedIcon: false,
        strokeFraction: 0,
        regionCount: 0,
      };
    }
    const b = localCut.uvNormBounds;
    return extractSegmentedPartsFromCutoutRgba(
      localCut.previewRgba,
      localCut.cutWidth,
      localCut.cutHeight,
      {
        placement: {
          offsetX: b.minX * image.width,
          offsetY: b.minY * image.height,
          targetW: (b.maxX - b.minX) * image.width,
          targetH: (b.maxY - b.minY) * image.height,
        },
        paletteHints: aiPaletteHints ?? undefined,
      },
    );
  }, [aiPaletteHints, image.height, image.width, localCut]);

  useEffect(() => {
    const imageKey = `${image.fileName}:${image.width}x${image.height}`;
    if (autoSelectedKeyRef.current === imageKey) return;
    if (localCut.stats.layersCount === 0) return;
    autoSelectedKeyRef.current = imageKey;
    if (segmentedResult.isSegmentedIcon) {
      setIconStyle('segmented-3d');
      setElementReliefEnabled(true);
    }
  }, [image.fileName, image.height, image.width, localCut.stats.layersCount, segmentedResult.isSegmentedIcon]);

  const elementLayers = useMemo(() => {
    if (localCut.stats.layersCount === 0 || !elementReliefEnabled) return [];
    if (iconStyle === 'segmented-3d') {
      return segmentedResult.layers;
    }
    const b = localCut.uvNormBounds;
    return extractElementLayersFromCutoutRgba(
      localCut.previewRgba,
      localCut.cutWidth,
      localCut.cutHeight,
      {
        placement: {
          offsetX: b.minX * image.width,
          offsetY: b.minY * image.height,
          targetW: (b.maxX - b.minX) * image.width,
          targetH: (b.maxY - b.minY) * image.height,
        },
      },
    );
  }, [elementReliefEnabled, iconStyle, image.height, image.width, localCut, segmentedResult.layers]);

  const activeStats: RasterCutStats = localCut.stats;

  const getCutoutBase64 = () => {
    const dataUrl = rgbaToResizedPngDataUrl(
      localCut.previewRgba,
      localCut.cutWidth,
      localCut.cutHeight,
      512,
    );
    return dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
  };

  const handleSmartPartsApi = async () => {
    if (localCut.stats.layersCount === 0 || aiApiLoading) return;
    setAiApiLoading('segment');
    setAiApiMessage(null);
    try {
      const imageBase64 = getCutoutBase64();
      if (!imageBase64) throw new Error('Cutout preview is empty.');
      const res = await requestAiSegmentPlan({
        imageBase64,
        mimeType: 'image/png',
      });
      const hints = res.parts
        .map((p) => p.hex)
        .filter((h) => /^#[0-9a-f]{6}$/i.test(h));
      setAiDetectedParts(res.parts);
      setAiPaletteHints(hints.length >= 2 ? hints : null);
      if (res.recommendedStyle === 'segmented-3d') {
        setIconStyle('segmented-3d');
        setElementReliefEnabled(true);
      } else if (res.recommendedStyle === 'soft-3d') {
        setIconStyle('soft-3d');
      }
      setAiApiMessage({
        kind: 'ok',
        text: res.summary || `Detected ${res.parts.length} separate color parts.`,
      });
    } catch (err) {
      setAiApiMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Smart Parts API request failed.',
      });
    } finally {
      setAiApiLoading(null);
    }
  };

  const handleAiRebuild3d = async () => {
    if (localCut.stats.layersCount === 0 || aiApiLoading) return;
    setAiApiLoading('reconstruct');
    setAiApiMessage(null);
    try {
      const imageBase64 = getCutoutBase64();
      if (!imageBase64) throw new Error('Cutout preview is empty.');
      const res = await requestAiPro3dReconstruct({
        imageBase64,
        mimeType: 'image/png',
        stylePreset: 'pro-glossy',
      });
      onApplyCutImage({
        name: image.name,
        fileName: image.fileName,
        svgSource: res.combinedSvg,
        aiLayers: res.layers,
        aiStylePreset: res.stylePreset,
        aiNotes: res.notes,
      });
    } catch (err) {
      setAiApiMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'AI Rebuild 3D request failed.',
      });
      setAiApiLoading(null);
    }
  };

  const handleConfirm = () => {
    const finalCut =
      image.hiResRgba &&
      (image.hiResWidth !== image.width ||
        image.hiResHeight !== image.height ||
        image.hiResRgba !== image.rgba)
        ? buildTexturedCutoutFromRgba(
            image.hiResRgba,
            image.hiResWidth,
            image.hiResHeight,
            {
              bgTolerance,
              cutInteriorHoles,
              contourSmoothness,
              reliefStrength,
              upscaleFactor: image.upscaleFactor ?? 1,
            },
          )
        : localCut;

    // Encode crisp full-color front texture at native hi-res, and smooth auxiliary maps at 512px for fast <5s builds
    const textureDataUrl = rgbaToPngDataUrl(
      finalCut.textureRgba,
      finalCut.cutWidth,
      finalCut.cutHeight,
    );
    const sideTextureDataUrl = rgbaToResizedPngDataUrl(
      finalCut.sideTextureRgba,
      finalCut.cutWidth,
      finalCut.cutHeight,
      512,
    );
    const bumpDataUrl =
      iconStyle === 'sculpted'
        ? rgbaToResizedPngDataUrl(
            finalCut.bumpRgba,
            finalCut.cutWidth,
            finalCut.cutHeight,
            512,
          )
        : undefined;

    const imageAsset: ImageTextureAsset = {
      textureDataUrl,
      sideTextureDataUrl,
      previewDataUrl: cutoutPreviewDataUrl || image.previewDataUrl,
      bumpDataUrl,
      sourceDataUrl: image.previewDataUrl,
      dominantEdgeColor: finalCut.dominantEdgeColor,
      width: finalCut.cutWidth,
      height: finalCut.cutHeight,
      uvNormBounds: finalCut.uvNormBounds,
      iconStyle,
      segmentedFinish,
      segmentedBaseStyle,
      reliefStrength:
        iconStyle === 'flat-blend' || iconStyle === 'segmented-3d'
          ? 0
          : reliefStrength / 100,
      foregroundPercent: finalCut.stats.foregroundPercent,
      holesCut: finalCut.stats.holesCut,
      heightField: finalCut.heightField,
    };

    const finalSvgW =
      image.hiResRgba && image.hiResWidth ? image.hiResWidth : image.width;
    const finalSvgH =
      image.hiResRgba && image.hiResHeight ? image.hiResHeight : image.height;
    const fb = finalCut.uvNormBounds;
    const finalElementLayers =
      elementReliefEnabled && localCut.stats.layersCount > 0
        ? iconStyle === 'segmented-3d'
          ? extractSegmentedPartsFromCutoutRgba(
              localCut.previewRgba,
              localCut.cutWidth,
              localCut.cutHeight,
              {
                placement: {
                  offsetX: fb.minX * finalSvgW,
                  offsetY: fb.minY * finalSvgH,
                  targetW: (fb.maxX - fb.minX) * finalSvgW,
                  targetH: (fb.maxY - fb.minY) * finalSvgH,
                },
                paletteHints: aiPaletteHints ?? undefined,
              },
            ).layers
          : iconStyle === 'flat-blend'
            ? extractElementLayersFromCutoutRgba(
                localCut.previewRgba,
                localCut.cutWidth,
                localCut.cutHeight,
                {
                  placement: {
                    offsetX: fb.minX * finalSvgW,
                    offsetY: fb.minY * finalSvgH,
                    targetW: (fb.maxX - fb.minX) * finalSvgW,
                    targetH: (fb.maxY - fb.minY) * finalSvgH,
                  },
                },
              )
            : []
        : [];

    onApplyCutImage({
      name: image.name,
      fileName: image.fileName,
      svgSource: finalCut.svg || localCut.svg,
      imageAsset,
      solidDepth,
      edgeRoundness,
      contourSmoothness,
      elementLayers: finalElementLayers,
      elementReliefEnabled,
      elementDepthScale,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-cut-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-black/80 flex items-center justify-center p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-5xl bg-white dark:bg-[#12161f] border border-slate-200 dark:border-white/[0.1] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-50 dark:bg-cyan-500/15 border border-cyan-600/30 dark:border-cyan-400/30 flex items-center justify-center text-cyan-700 dark:text-cyan-300">
              <Scissors className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="image-cut-modal-title"
                className="font-display text-sm font-bold text-slate-900 dark:text-white"
              >
                PNG / JPG to Smooth 3D Cutter — {image.name}
              </h2>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Local high-speed cutout with live 360° 3D turntable preview before adding to the scene.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Image Cutter dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Side-by-side 2D Cutout + Live 3D Turntable Preview */}
          <div className="lg:col-span-7 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    {showOriginal2d ? 'Original Image' : 'Smooth Cutout'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowOriginal2d((v) => !v)}
                    className="text-[10px] font-medium text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                  >
                    {showOriginal2d ? 'Show Cutout' : 'Show Original'}
                  </button>
                </div>
                <div className="aspect-square rounded-lg bg-slate-50 dark:bg-[#0b0e14] bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] dark:bg-[radial-gradient(#242b3b_1px,transparent_1px)] [background-size:12px_12px] border border-slate-200 dark:border-white/[0.08] p-3 flex items-center justify-center overflow-hidden">
                  {showOriginal2d ? (
                    <img
                      src={image.previewDataUrl}
                      alt={`Original ${image.name}`}
                      className="max-w-full max-h-full object-contain rounded"
                    />
                  ) : cutoutPreviewDataUrl ? (
                    <img
                      src={cutoutPreviewDataUrl}
                      alt="Transparent full-color 3D cutout preview"
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-500">
                      Adjust tolerance to reveal foreground
                    </span>
                  )}
                </div>
              </div>

              <CutoutTurntablePreview
                cutout={localCut}
                name={image.name}
                iconStyle={iconStyle}
                segmentedFinish={segmentedFinish}
                segmentedBaseStyle={segmentedBaseStyle}
                solidDepth={solidDepth}
                edgeRoundness={edgeRoundness}
                reliefStrength={reliefStrength}
                contourSmoothness={contourSmoothness}
                elementLayers={elementLayers}
                elementReliefEnabled={elementReliefEnabled}
                elementDepthScale={elementDepthScale}
              />
            </div>

            {/* Cut Summary */}
            <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 dark:bg-[#161b26] border border-slate-200 dark:border-white/[0.07] rounded-lg p-2.5">
              <div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Outlines
                </p>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  {activeStats.outerContours}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Holes Cut
                </p>
                <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                  {activeStats.holesCut}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Foreground
                </p>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  {activeStats.foregroundPercent}%
                </p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  3D Style
                </p>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  {iconStyle === 'segmented-3d'
                    ? `Parts 3D · ${elementLayers.length}`
                    : iconStyle === 'flat-blend'
                      ? `Solid 3D · ${solidDepth}u`
                      : iconStyle === 'sculpted'
                        ? `Relief 3D · ${reliefStrength}%`
                        : `Pillow · ${reliefStrength}%`}
                </p>
              </div>
            </div>

            <div className="space-y-2.5 rounded-lg bg-slate-50 dark:bg-[#161b26] border border-cyan-600/25 dark:border-cyan-400/20 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-300" />
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-200">
                    AI 3D API
                  </span>
                </div>
                {aiPaletteHints && (
                  <button
                    type="button"
                    onClick={() => {
                      setAiPaletteHints(null);
                      setAiDetectedParts(null);
                      setAiApiMessage(null);
                    }}
                    className="text-[10px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  >
                    Clear hints
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                Separate close colors automatically or rebuild into crisp multi-layer 3D via server API.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleSmartPartsApi}
                  disabled={activeStats.layersCount === 0 || aiApiLoading !== null}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-[11px] font-semibold bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-600/30 dark:bg-[#1d2534] dark:hover:bg-[#253044] dark:text-cyan-200 dark:border-cyan-500/30 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {aiApiLoading === 'segment' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {aiApiLoading === 'segment'
                      ? 'Detecting...'
                      : 'Smart Parts API'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleAiRebuild3d}
                  disabled={activeStats.layersCount === 0 || aiApiLoading !== null}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-[11px] font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 dark:bg-[#1f2633] dark:hover:bg-[#283244] dark:text-slate-100 dark:border-white/15 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {aiApiLoading === 'reconstruct' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Scissors className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {aiApiLoading === 'reconstruct'
                      ? 'Rebuilding...'
                      : 'AI Rebuild 3D'}
                  </span>
                </button>
              </div>
              {aiDetectedParts && aiDetectedParts.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {aiDetectedParts.map((part, idx) => (
                    <span
                      key={`${part.hex}-${idx}`}
                      title={part.name}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-[#0f131b] border border-slate-200 dark:border-white/[0.08] text-[10px] font-mono text-slate-700 dark:text-slate-300"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: part.hex }}
                      />
                      <span>{part.hex}</span>
                    </span>
                  ))}
                </div>
              )}
              {aiApiMessage && (
                <p
                  role={aiApiMessage.kind === 'error' ? 'alert' : 'status'}
                  className={`text-[11px] leading-snug rounded px-2 py-1.5 border ${
                    aiApiMessage.kind === 'error'
                      ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/10 dark:text-rose-200 dark:border-rose-400/30'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:border-emerald-400/30'
                  }`}
                >
                  {aiApiMessage.text}
                </p>
              )}
            </div>
          </div>

          {/* Cutting & Relief Controls */}
          <div className="lg:col-span-5 space-y-4">
            <div className="space-y-3 rounded-lg bg-slate-50 dark:bg-[#161b26] border border-slate-200 dark:border-white/[0.08] p-3.5">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-200 block">
                3D Icon Style &amp; Cutout Tuning
              </span>

              <div className="space-y-1.5">
                <div
                  role="group"
                  aria-label="3D Icon Style"
                  className="grid grid-cols-2 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]"
                >
                  <button
                    type="button"
                    aria-pressed={iconStyle === 'segmented-3d'}
                    onClick={() => {
                      setIconStyle('segmented-3d');
                      if (!segmentedResult.isSegmentedIcon && segmentedBaseStyle === 'none') {
                        setSegmentedBaseStyle('dark-groove');
                      }
                    }}
                    className={`px-2 py-1.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      iconStyle === 'segmented-3d'
                        ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    Segmented 3D
                  </button>
                  <button
                    type="button"
                    aria-pressed={iconStyle === 'flat-blend'}
                    onClick={() => setIconStyle('flat-blend')}
                    className={`px-2 py-1.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      iconStyle === 'flat-blend'
                        ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    Solid 3D
                  </button>
                  <button
                    type="button"
                    aria-pressed={iconStyle === 'sculpted'}
                    onClick={() => setIconStyle('sculpted')}
                    className={`px-2 py-1.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      iconStyle === 'sculpted'
                        ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    Relief 3D
                  </button>
                  <button
                    type="button"
                    aria-pressed={iconStyle === 'soft-3d'}
                    onClick={() => setIconStyle('soft-3d')}
                    className={`px-2 py-1.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      iconStyle === 'soft-3d'
                        ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    Pillow 3D
                  </button>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                  {iconStyle === 'segmented-3d'
                    ? `${segmentedResult.layers.length} separate full-depth rounded 3D blocks with clean grooves and lifted foreground parts.`
                    : iconStyle === 'flat-blend'
                      ? `Solid 3D body with smooth rounded edges, ${elementReliefEnabled && elementLayers.length > 0 ? `${elementLayers.length} raised 3D inner & outer elements` : 'seamless full-color face'}, and solid back.`
                      : iconStyle === 'sculpted'
                        ? 'Smoothly rounded 3D body with raised outer rims and recessed interior details.'
                        : 'Rounded pillow dome across front, back, and sides.'}
                </p>
              </div>

              <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
                <span>Cut Interior Cavities &amp; Holes</span>
                <input
                  type="checkbox"
                  checked={cutInteriorHoles}
                  onChange={(e) => setCutInteriorHoles(e.target.checked)}
                  className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                />
              </label>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <label
                    htmlFor="cut-bg-tol"
                    className="text-slate-700 dark:text-slate-300"
                  >
                    Backdrop Cut Tolerance
                  </label>
                  <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                    {bgTolerance}
                  </span>
                </div>
                <input
                  id="cut-bg-tol"
                  type="range"
                  min={10}
                  max={95}
                  step={1}
                  value={bgTolerance}
                  onChange={(e) => setBgTolerance(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <label
                    htmlFor="cut-smooth"
                    className="text-slate-700 dark:text-slate-300"
                  >
                    Edge &amp; Corner Smoothness
                  </label>
                  <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                    {contourSmoothness}%
                  </span>
                </div>
                <input
                  id="cut-smooth"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={contourSmoothness}
                  onChange={(e) => setContourSmoothness(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <label
                    htmlFor="cut-solid-depth"
                    className="text-slate-700 dark:text-slate-300"
                  >
                    3D Body Thickness
                  </label>
                  <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                    {solidDepth}u
                  </span>
                </div>
                <input
                  id="cut-solid-depth"
                  type="range"
                  min={6}
                  max={24}
                  step={1}
                  value={solidDepth}
                  onChange={(e) => setSolidDepth(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <label
                    htmlFor="cut-edge-roundness"
                    className="text-slate-700 dark:text-slate-300"
                  >
                    3D Edge Roundness
                  </label>
                  <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                    {edgeRoundness}%
                  </span>
                </div>
                <input
                  id="cut-edge-roundness"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={edgeRoundness}
                  onChange={(e) => setEdgeRoundness(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              {(iconStyle === 'flat-blend' || iconStyle === 'segmented-3d') && (
                <div className="space-y-2.5 pt-1.5 border-t border-slate-200 dark:border-white/[0.06]">
                  <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                    <span>
                      {iconStyle === 'segmented-3d'
                        ? 'Separate Rounded 3D Parts'
                        : 'Raise Inner & Outer Elements (3D)'}
                    </span>
                    <input
                      type="checkbox"
                      checked={elementReliefEnabled}
                      onChange={(e) => setElementReliefEnabled(e.target.checked)}
                      className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                    />
                  </label>
                  {iconStyle === 'segmented-3d' && elementReliefEnabled && (
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <span className="text-[11px] text-slate-700 dark:text-slate-300 block">
                          Segment Surface Style
                        </span>
                        <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-0.5 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                          {(
                            [
                              { id: 'cushion', label: 'Puffy' },
                              { id: 'rounded', label: 'Rounded' },
                              { id: 'crisp', label: 'Crisp' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={segmentedFinish === opt.id}
                              onClick={() => setSegmentedFinish(opt.id)}
                              className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                                segmentedFinish === opt.id
                                  ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <span className="text-[11px] text-slate-700 dark:text-slate-300 block">
                          Frame &amp; Groove Base
                        </span>
                        <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-0.5 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                          {(
                            [
                              { id: 'white-ring', label: 'White Ring' },
                              { id: 'dark-groove', label: 'Dark' },
                              { id: 'none', label: 'None' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={segmentedBaseStyle === opt.id}
                              onClick={() => setSegmentedBaseStyle(opt.id)}
                              className={`px-1.5 py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                segmentedBaseStyle === opt.id
                                  ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  {elementReliefEnabled && elementLayers.length > 0 && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <label
                          htmlFor="cut-element-height"
                          className="text-slate-700 dark:text-slate-300"
                        >
                          {iconStyle === 'segmented-3d'
                            ? 'Foreground Part Lift'
                            : 'Element 3D Raise Height'}
                        </label>
                        <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                          {Math.round(elementDepthScale * 100)}%
                        </span>
                      </div>
                      <input
                        id="cut-element-height"
                        type="range"
                        min={40}
                        max={200}
                        step={10}
                        value={Math.round(elementDepthScale * 100)}
                        onChange={(e) =>
                          setElementDepthScale(Number(e.target.value) / 100)
                        }
                        className="studio-slider"
                      />
                    </div>
                  )}
                  {elementReliefEnabled && elementLayers.length === 0 && (
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      Smooth gradient or solid shape kept intact to avoid stepped patches.
                    </p>
                  )}
                </div>
              )}

              {iconStyle !== 'flat-blend' && iconStyle !== 'segmented-3d' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <label
                      htmlFor="cut-relief"
                      className="text-slate-700 dark:text-slate-300"
                    >
                      {iconStyle === 'soft-3d'
                        ? 'Pillow Dome Height'
                        : 'Relief Raise & Recess'}
                    </label>
                    <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                      {reliefStrength}%
                    </span>
                  </div>
                  <input
                    id="cut-relief"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={reliefStrength}
                    onChange={(e) => setReliefStrength(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#10141c] flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-600 dark:text-slate-400">
            {iconStyle === 'segmented-3d'
              ? 'Each color region becomes a thick, rounded 3D block separated by clean grooves; click any part in Edit to recolor or remove.'
              : iconStyle === 'flat-blend'
                ? 'Solid 3D extrusion with smoothly rounded edges, sharp front artwork, and solid color-matched back.'
                : iconStyle === 'sculpted'
                  ? 'Smoothly rounded 3D walls with raised outer rims and recessed details.'
                  : 'Rounded pillow dome across front, back, and sides.'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 dark:text-slate-300 dark:hover:text-white dark:bg-[#1a202c] dark:hover:bg-[#252d3d] dark:border-white/10 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={activeStats.layersCount === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white dark:bg-cyan-400 dark:hover:bg-cyan-300 dark:text-slate-950 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Create 3D Model</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
