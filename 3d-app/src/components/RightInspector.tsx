import {
  Camera,
  Download,
  Layers,
  Palette,
  Pencil,
  RotateCcw,
  Scissors,
  Sliders,
  Sparkles,
  Sun,
  Wand2,
  X,
} from 'lucide-react';
import {
  COLOR_PALETTES,
  LIGHTING_PRESETS,
  MATERIAL_PRESETS,
} from '../data/presets';
import { EXPORT_DIMENSIONS } from '../core/studioEngine';
import type {
  Ai3dLayerSpec,
  Ai3dStylePreset,
  BackgroundMode,
  BackgroundSettings,
  BaseColorBlendSettings,
  CameraSettings,
  ColorSettings,
  Element3dLayerSpec,
  ExportArtboardPreset,
  ExportFormat,
  ExportPngDpi,
  ExportResolution,
  ExportScope,
  ExportSettings,
  ExportShadowMode,
  ExtrusionSettings,
  GeometryQuality,
  InspectorTab,
  LightingPresetId,
  LightingSettings,
  MaterialPresetId,
  MaterialSettings,
  PngBackgroundOption,
  Primitive3dSpec,
  SceneObjectData,
  ShadowQuality,
  ShapeOverrideSpec,
  ShapeResolution,
} from '../types/studio';
import {
  QUALITY_PRESET_SEGMENTS,
  SHAPE_RESOLUTION_CURVE_SEGMENTS,
  clampExtrusionSettings,
} from '../utils/validation';
import { EditBlendPanel } from './EditBlendPanel';
import { ColorControl, StudioSlider } from './StudioControls';
import {
  ILLUSTRATOR_ARTBOARD_PRESETS,
  computeIllustratorArtboardPts,
  resolveExportArtboardDimensions,
} from '../utils/exportArtboard';

interface RightInspectorProps {
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  selectedObject: SceneObjectData | null;
  lighting: LightingSettings;
  background: BackgroundSettings;
  camera: CameraSettings;
  exportSettings: ExportSettings;
  recentColors: string[];
  debounceMs: number;
  isExporting: boolean;
  isApiSmoothing: boolean;
  lastExportSummary: string | null;
  onUpdateExtrusion: (patch: Partial<ExtrusionSettings>) => void;
  onUpdateIconStyle?: (
    style: 'soft-3d' | 'flat-blend' | 'sculpted' | 'segmented-3d',
  ) => void;
  onUpdateReliefDepth?: (relief01: number) => void;
  onUpdateElementRelief?: (patch: {
    enabled?: boolean;
    depthScale?: number;
  }) => void;
  onUpdateSegmentedOptions?: (patch: {
    segmentedFinish?: 'cushion' | 'rounded' | 'crisp';
    segmentedBaseStyle?: 'white-ring' | 'dark-groove' | 'none';
  }) => void;
  onApiSmoothCorners: () => void;
  onApiSmartCutBackground: () => void;
  onApiAiPro3dReconstruct?: (stylePreset: Ai3dStylePreset) => void;
  onApiAi3dPrimitives?: (stylePreset: Ai3dStylePreset) => void;
  onResetObjectToDefault: () => void;
  onApplyMaterialPreset: (presetId: MaterialPresetId) => void;
  onUpdateMaterial: (patch: Partial<MaterialSettings>) => void;
  onUpdateColors: (patch: Partial<ColorSettings>) => void;
  onApplyLightingPreset: (presetId: LightingPresetId) => void;
  onUpdateLighting: (patch: Partial<LightingSettings>) => void;
  onUpdateBackground: (patch: Partial<BackgroundSettings>) => void;
  onUpdateCamera: (patch: Partial<CameraSettings>) => void;
  onUpdateExportSettings: (patch: Partial<ExportSettings>) => void;
  onExecuteExport: () => void;
  // Edit & Blend Tool handlers
  selectedElementId: string;
  onSelectElement: (elementId: string) => void;
  onUpdateColorBlend: (patch: Partial<BaseColorBlendSettings>) => void;
  onResetColorBlend: () => void;
  onUpdateElementLayer: (
    layerId: string,
    patch: Partial<Element3dLayerSpec>,
  ) => void;
  onResetElementLayer: (layerId: string) => void;
  onUpdatePrimitive: (
    primId: string,
    patch: Partial<Primitive3dSpec>,
  ) => void;
  onResetPrimitive: (primId: string) => void;
  onUpdateAiLayer: (layerId: string, patch: Partial<Ai3dLayerSpec>) => void;
  onResetAiLayer: (layerId: string) => void;
  onUpdateShapeOverride: (
    shapeIndex: number,
    patch: Partial<ShapeOverrideSpec>,
  ) => void;
  onResetShapeOverride: (shapeIndex: number) => void;
  onDeleteElement: (elementId: string) => void;
  onResetAllEdits: () => void;
}

const TABS: { id: InspectorTab; label: string; icon: typeof Layers }[] = [
  { id: 'geometry', label: 'Shape', icon: Layers },
  { id: 'edit', label: 'Edit', icon: Pencil },
  { id: 'material', label: 'Mat.', icon: Sliders },
  { id: 'color', label: 'Color', icon: Palette },
  { id: 'lighting', label: 'Light', icon: Sun },
  { id: 'camera', label: 'Scene', icon: Camera },
  { id: 'export', label: 'Export', icon: Download },
];

export function RightInspector({
  activeTab,
  onChangeTab,
  mobileOpen = false,
  onCloseMobile,
  selectedObject,
  lighting,
  background,
  camera,
  exportSettings,
  recentColors,
  debounceMs,
  isExporting,
  isApiSmoothing,
  lastExportSummary,
  onUpdateExtrusion,
  onUpdateIconStyle,
  onUpdateReliefDepth,
  onUpdateElementRelief,
  onUpdateSegmentedOptions,
  onApiSmoothCorners,
  onApiSmartCutBackground,
  onApiAiPro3dReconstruct,
  onApiAi3dPrimitives,
  onResetObjectToDefault,
  onApplyMaterialPreset,
  onUpdateMaterial,
  onUpdateColors,
  onApplyLightingPreset,
  onUpdateLighting,
  onUpdateBackground,
  onUpdateCamera,
  onUpdateExportSettings,
  onExecuteExport,
  selectedElementId,
  onSelectElement,
  onUpdateColorBlend,
  onResetColorBlend,
  onUpdateElementLayer,
  onResetElementLayer,
  onUpdatePrimitive,
  onResetPrimitive,
  onUpdateAiLayer,
  onResetAiLayer,
  onUpdateShapeOverride,
  onResetShapeOverride,
  onDeleteElement,
  onResetAllEdits,
}: RightInspectorProps) {
  const extrusion = selectedObject
    ? clampExtrusionSettings(selectedObject.extrusion)
    : null;
  const material = selectedObject?.material ?? null;
  const colors = selectedObject?.colors ?? null;

  return (
    <aside
      aria-label="Properties inspector"
      className={`${
        mobileOpen
          ? 'fixed inset-y-13 right-0 z-30 flex w-[88vw] max-w-[340px] shadow-2xl lg:static lg:inset-auto lg:z-auto lg:w-80 xl:w-[340px] lg:max-w-none lg:shadow-none'
          : 'hidden lg:flex lg:w-80 xl:w-[340px]'
      } shrink-0 bg-white dark:bg-[#101319] border-l border-slate-200 dark:border-white/[0.08] flex-col min-h-0 transition-colors`}
    >
      {mobileOpen && onCloseMobile && (
        <div className="lg:hidden flex items-center justify-between px-3 py-2 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0b0d12]">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-200">
            Inspector
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close inspector drawer"
            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* Inspector Tab Strip */}
      <div
        role="tablist"
        aria-label="Inspector sections"
        className="grid grid-cols-7 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0d1015] shrink-0"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeTab(tab.id)}
              title={tab.label}
              className={`flex flex-col items-center justify-center gap-1 py-2.5 px-1 text-[10px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-cyan-600 text-cyan-700 bg-white dark:border-cyan-400 dark:text-cyan-300 dark:bg-[#141923]'
                  : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-100/70 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-white/[0.03]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Inspector Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* GEOMETRY TAB */}
        {activeTab === 'geometry' && (
          <>
            {!selectedObject || !extrusion ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Select or upload a PNG or JPG image to adjust 3D extrusion
                geometry.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Extrusion Geometry
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                      {selectedObject.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onResetObjectToDefault}
                    title="Reset Geometry, Material & Colors to Default"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-300 dark:hover:text-white dark:bg-[#181c24] dark:border-white/[0.08] cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                </div>

                {/* Quality Preset */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                    Geometry Quality
                  </span>
                  <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                    {(
                      [
                        ['fast', 'Fast Preview'],
                        ['balanced', 'Balanced'],
                        ['high', 'High Quality'],
                      ] as [GeometryQuality, string][]
                    ).map(([q, label]) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => {
                          const segs = QUALITY_PRESET_SEGMENTS[q];
                          onUpdateExtrusion({
                            qualityPreset: q,
                            curveSegments: segs.curveSegments,
                            bevelSegments: segs.bevelSegments,
                          });
                        }}
                        className={`px-2 py-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          extrusion.qualityPreset === q
                            ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Shape Resolution */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                    Shape Resolution
                  </span>
                  <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                    {(
                      [
                        ['low', 'Low'],
                        ['medium', 'Medium'],
                        ['high', 'High'],
                      ] as [ShapeResolution, string][]
                    ).map(([res, label]) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() =>
                          onUpdateExtrusion({
                            shapeResolution: res,
                            curveSegments:
                              SHAPE_RESOLUTION_CURVE_SEGMENTS[res],
                          })
                        }
                        className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                          extrusion.shapeResolution === res
                            ? 'bg-white text-cyan-700 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:shadow-none'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

                <StudioSlider
                  id="extrusion-depth"
                  label="Extrusion Depth"
                  value={extrusion.depth}
                  min={0.1}
                  max={100}
                  step={0.1}
                  unit=" u"
                  debounceMs={debounceMs}
                  onChange={(depth) => onUpdateExtrusion({ depth })}
                />

                <div className="flex items-center justify-between pt-1">
                  <label
                    htmlFor="bevel-enabled"
                    className="text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    Enable Bevel & Edge Softness
                  </label>
                  <input
                    id="bevel-enabled"
                    type="checkbox"
                    checked={extrusion.bevelEnabled}
                    onChange={(e) =>
                      onUpdateExtrusion({ bevelEnabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 rounded cursor-pointer"
                  />
                </div>

                <StudioSlider
                  id="bevel-thickness"
                  label="Bevel Thickness"
                  value={extrusion.bevelThickness}
                  min={0}
                  max={Math.min(10, Number((extrusion.depth * 0.48).toFixed(2)))}
                  step={0.1}
                  unit=" u"
                  debounceMs={debounceMs}
                  disabled={!extrusion.bevelEnabled}
                  onChange={(bevelThickness) =>
                    onUpdateExtrusion({ bevelThickness })
                  }
                />

                <StudioSlider
                  id="bevel-size"
                  label="Bevel Size"
                  value={extrusion.bevelSize}
                  min={0}
                  max={10}
                  step={0.1}
                  unit=" u"
                  debounceMs={debounceMs}
                  disabled={!extrusion.bevelEnabled}
                  onChange={(bevelSize) => onUpdateExtrusion({ bevelSize })}
                />

                <StudioSlider
                  id="bevel-segments"
                  label="Bevel Segments"
                  value={extrusion.bevelSegments}
                  min={0}
                  max={12}
                  step={1}
                  debounceMs={debounceMs}
                  disabled={!extrusion.bevelEnabled}
                  onChange={(bevelSegments) =>
                    onUpdateExtrusion({ bevelSegments })
                  }
                />

                <StudioSlider
                  id="curve-segments"
                  label="Curve Segments"
                  value={extrusion.curveSegments}
                  min={1}
                  max={24}
                  step={1}
                  debounceMs={debounceMs}
                  onChange={(curveSegments) =>
                    onUpdateExtrusion({ curveSegments })
                  }
                />

                <StudioSlider
                  id="corner-smoothness"
                  label="Corner Smoothness"
                  value={extrusion.cornerSmoothness ?? 55}
                  min={0}
                  max={100}
                  step={5}
                  unit="%"
                  debounceMs={debounceMs}
                  onChange={(cornerSmoothness) =>
                    onUpdateExtrusion({ cornerSmoothness })
                  }
                />

                {selectedObject.imageAsset && onUpdateIconStyle && (() => {
                  const activeIconStyle =
                    selectedObject.imageAsset.iconStyle ?? 'soft-3d';
                  return (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          3D Icon Style
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400">
                          {activeIconStyle === 'segmented-3d'
                            ? 'Segmented Blocks'
                            : activeIconStyle === 'flat-blend'
                              ? 'Solid Flat-Face 3D'
                              : activeIconStyle === 'sculpted'
                                ? 'Stepped Relief 3D'
                                : 'Pillowed Dome'}
                        </span>
                      </div>
                      <div
                        role="group"
                        aria-label="3D Icon Style"
                        className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]"
                      >
                        <button
                          type="button"
                          aria-pressed={activeIconStyle === 'segmented-3d'}
                          onClick={() => onUpdateIconStyle('segmented-3d')}
                          className={`px-2 py-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            activeIconStyle === 'segmented-3d'
                              ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          Segmented 3D
                        </button>
                        <button
                          type="button"
                          aria-pressed={activeIconStyle === 'flat-blend'}
                          onClick={() => onUpdateIconStyle('flat-blend')}
                          className={`px-2 py-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            activeIconStyle === 'flat-blend'
                              ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          Solid 3D
                        </button>
                        <button
                          type="button"
                          aria-pressed={activeIconStyle === 'sculpted'}
                          onClick={() => onUpdateIconStyle('sculpted')}
                          className={`px-2 py-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            activeIconStyle === 'sculpted'
                              ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          Relief 3D
                        </button>
                        <button
                          type="button"
                          aria-pressed={activeIconStyle === 'soft-3d'}
                          onClick={() => onUpdateIconStyle('soft-3d')}
                          className={`px-2 py-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            activeIconStyle === 'soft-3d'
                              ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          Pillow 3D
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {selectedObject.imageAsset &&
                  ((selectedObject.imageAsset.iconStyle ?? 'flat-blend') ===
                    'flat-blend' ||
                    selectedObject.imageAsset.iconStyle === 'segmented-3d') &&
                  selectedObject.elementLayers &&
                  selectedObject.elementLayers.length > 0 &&
                  onUpdateElementRelief && (
                    <div className="space-y-2 rounded-lg bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] p-2.5">
                      <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                        <span>
                          {selectedObject.imageAsset.iconStyle ===
                          'segmented-3d'
                            ? 'Separate Rounded 3D Parts'
                            : 'Raise Inner & Outer Elements'}
                        </span>
                        <input
                          type="checkbox"
                          checked={selectedObject.elementReliefEnabled !== false}
                          onChange={(e) =>
                            onUpdateElementRelief({ enabled: e.target.checked })
                          }
                          className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                        />
                      </label>
                      {selectedObject.imageAsset.iconStyle === 'segmented-3d' &&
                        selectedObject.elementReliefEnabled !== false &&
                        onUpdateSegmentedOptions && (
                          <div className="space-y-2 pt-1">
                            <div className="space-y-1">
                              <span className="text-[11px] text-slate-600 dark:text-slate-300 block">
                                Segment Surface Style
                              </span>
                              <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-0.5 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                                {(
                                  [
                                    { id: 'cushion', label: 'Puffy' },
                                    { id: 'rounded', label: 'Rounded' },
                                    { id: 'crisp', label: 'Crisp' },
                                  ] as const
                                ).map((opt) => {
                                  const active =
                                    (selectedObject.imageAsset?.segmentedFinish ??
                                      'cushion') === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() =>
                                        onUpdateSegmentedOptions({
                                          segmentedFinish: opt.id,
                                        })
                                      }
                                      className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                                        active
                                          ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            <div className="space-y-1">
                              <span className="text-[11px] text-slate-600 dark:text-slate-300 block">
                                Frame &amp; Groove Base
                              </span>
                              <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-0.5 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                                {(
                                  [
                                    { id: 'white-ring', label: 'White Ring' },
                                    { id: 'dark-groove', label: 'Dark' },
                                    { id: 'none', label: 'None' },
                                  ] as const
                                ).map((opt) => {
                                  const active =
                                    (selectedObject.imageAsset
                                      ?.segmentedBaseStyle ?? 'none') ===
                                    opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() =>
                                        onUpdateSegmentedOptions({
                                          segmentedBaseStyle: opt.id,
                                        })
                                      }
                                      className={`px-1.5 py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                        active
                                          ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}
                      {selectedObject.elementReliefEnabled !== false && (
                        <StudioSlider
                          id="element-raise-height"
                          label={
                            selectedObject.imageAsset.iconStyle ===
                            'segmented-3d'
                              ? 'Foreground Part Lift'
                              : 'Element 3D Raise Height'
                          }
                          value={Math.round(
                            (selectedObject.elementDepthScale ?? 1.0) * 100,
                          )}
                          min={40}
                          max={200}
                          step={10}
                          unit="%"
                          debounceMs={debounceMs}
                          onChange={(pct) =>
                            onUpdateElementRelief({ depthScale: pct / 100 })
                          }
                        />
                      )}
                    </div>
                  )}

                {selectedObject.imageAsset &&
                  (selectedObject.imageAsset.iconStyle ?? 'soft-3d') !==
                    'flat-blend' &&
                  selectedObject.imageAsset.iconStyle !== 'segmented-3d' &&
                  ((selectedObject.imageAsset.iconStyle ?? 'soft-3d') ===
                    'soft-3d' ||
                    Boolean(selectedObject.imageAsset.heightField)) &&
                  onUpdateReliefDepth && (
                    <StudioSlider
                      id="sculpt-relief-depth"
                      label={
                        (selectedObject.imageAsset.iconStyle ?? 'soft-3d') ===
                        'soft-3d'
                          ? 'Soft 3D Puff Depth'
                          : '3D Puff & Cavity Depth'
                      }
                      value={Math.round(
                        (selectedObject.imageAsset.reliefStrength ?? 0.55) *
                          100,
                      )}
                      min={0}
                      max={100}
                      step={5}
                      unit="%"
                      debounceMs={debounceMs}
                      onChange={(pct) => onUpdateReliefDepth(pct / 100)}
                    />
                  )}

                <div className="space-y-2 rounded-lg bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Contour &amp; Cutout Tools
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Local Engine
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={onApiSmoothCorners}
                      disabled={isApiSmoothing}
                      title="Convert sharp corners and anchor knots into smooth circular curves"
                      className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-[11px] font-medium bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-600/30 dark:bg-[#1d2534] dark:hover:bg-[#253044] dark:text-cyan-200 dark:border-cyan-500/30 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Wand2 className="w-3 h-3 shrink-0" />
                      <span>
                        {isApiSmoothing ? 'Working...' : 'Smooth Corners'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={onApiSmartCutBackground}
                      disabled={isApiSmoothing}
                      title="Automatically strip backdrop plates and clean cutout boundaries"
                      className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-[11px] font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-600/30 dark:bg-[#19222c] dark:hover:bg-[#22303e] dark:text-emerald-200 dark:border-emerald-500/30 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Scissors className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-300" />
                      <span>
                        {isApiSmoothing ? 'Cutting...' : 'Cut Background'}
                      </span>
                    </button>
                  </div>
                </div>

                {(onApiAiPro3dReconstruct || onApiAi3dPrimitives) && (
                  <div className="space-y-2 rounded-lg bg-slate-50 dark:bg-[#151922] border border-cyan-600/25 dark:border-cyan-400/20 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-800 dark:text-slate-200">
                        <Sparkles className="w-3 h-3 text-cyan-700 dark:text-cyan-300" />
                        AI 3D API
                      </span>
                      <span className="text-[10px] text-cyan-700 dark:text-cyan-300">
                        Server API
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {onApiAiPro3dReconstruct && (
                        <button
                          type="button"
                          onClick={() => onApiAiPro3dReconstruct('pro-glossy')}
                          disabled={isApiSmoothing}
                          title="Rebuild the selected shape as straightened multi-layer glossy 3D using the AI API"
                          className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-[11px] font-medium bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-600/30 dark:bg-[#1d2534] dark:hover:bg-[#253044] dark:text-cyan-200 dark:border-cyan-500/30 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Sparkles className="w-3 h-3 shrink-0" />
                          <span>
                            {isApiSmoothing ? 'Working...' : 'AI Rebuild 3D'}
                          </span>
                        </button>
                      )}
                      {onApiAi3dPrimitives && (
                        <button
                          type="button"
                          onClick={() => onApiAi3dPrimitives('pro-glossy')}
                          disabled={isApiSmoothing}
                          title="Reconstruct using true volumetric 3D primitives via the AI API"
                          className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded text-[11px] font-medium bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 dark:bg-[#1f2633] dark:hover:bg-[#283244] dark:text-slate-100 dark:border-white/15 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Layers className="w-3 h-3 shrink-0" />
                          <span>
                            {isApiSmoothing ? 'Building...' : 'Original 3D (API)'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {selectedObject.primitives && selectedObject.primitives.length > 0 && (
                  <div className="space-y-1.5 rounded-lg bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        3D Elements ({selectedObject.primitives.length})
                      </span>
                      <span className="text-[10px] text-cyan-700 dark:text-cyan-300 capitalize">
                        {selectedObject.aiStylePreset?.replace('-', ' ') ?? 'solid 3d'}
                      </span>
                    </div>
                    <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                      {selectedObject.primitives.map((prim) => (
                        <div
                          key={prim.id}
                          className="flex items-center gap-2 rounded bg-white dark:bg-[#0f131b] border border-slate-200 dark:border-white/[0.06] px-2 py-1 text-[10px]"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                            style={{
                              background: prim.gradientEnd
                                ? `linear-gradient(135deg, ${prim.color}, ${prim.gradientEnd})`
                                : prim.color,
                            }}
                          />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {prim.name}
                          </span>
                          <span className="ml-auto font-mono text-slate-500 dark:text-slate-400 shrink-0">
                            {prim.kind}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedObject.aiLayers && selectedObject.aiLayers.length > 0 && (
                  <div className="space-y-1.5 rounded-lg bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        AI Pro 3D Layers ({selectedObject.aiLayers.length})
                      </span>
                      <span className="text-[10px] text-cyan-700 dark:text-cyan-300 capitalize">
                        {selectedObject.aiStylePreset?.replace('-', ' ') ??
                          'pro glossy'}
                      </span>
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                      {selectedObject.aiLayers.map((layer) => (
                        <div
                          key={layer.id}
                          className="flex items-center gap-2 rounded bg-white dark:bg-[#0f131b] border border-slate-200 dark:border-white/[0.06] px-2 py-1 text-[10px]"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                            style={{
                              background: layer.gradientEnd
                                ? `linear-gradient(135deg, ${layer.fill}, ${layer.gradientEnd})`
                                : layer.fill,
                            }}
                          />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {layer.name}
                          </span>
                          <span className="ml-auto font-mono text-slate-500 dark:text-slate-400 shrink-0">
                            d{layer.depth} · z{layer.zOffset}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

                <div className="space-y-2.5">
                  <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <span>Center Artwork at Origin</span>
                    <input
                      type="checkbox"
                      checked={extrusion.centerAtOrigin}
                      onChange={(e) =>
                        onUpdateExtrusion({ centerAtOrigin: e.target.checked })
                      }
                      className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <span>Normalize Oversized/Small Scale</span>
                    <input
                      type="checkbox"
                      checked={extrusion.normalizeScale}
                      onChange={(e) =>
                        onUpdateExtrusion({ normalizeScale: e.target.checked })
                      }
                      className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                    />
                  </label>
                </div>
              </>
            )}
          </>
        )}

        {/* EDIT & BLEND TAB */}
        {activeTab === 'edit' && (
          <EditBlendPanel
            selectedObject={selectedObject}
            selectedElementId={selectedElementId}
            recentColors={recentColors}
            onSelectElement={onSelectElement}
            onUpdateColorBlend={onUpdateColorBlend}
            onResetColorBlend={onResetColorBlend}
            onUpdateElementLayer={onUpdateElementLayer}
            onResetElementLayer={onResetElementLayer}
            onUpdatePrimitive={onUpdatePrimitive}
            onResetPrimitive={onResetPrimitive}
            onUpdateAiLayer={onUpdateAiLayer}
            onResetAiLayer={onResetAiLayer}
            onUpdateShapeOverride={onUpdateShapeOverride}
            onResetShapeOverride={onResetShapeOverride}
            onDeleteElement={onDeleteElement}
            onResetAllEdits={onResetAllEdits}
          />
        )}

        {/* MATERIAL TAB */}
        {activeTab === 'material' && (
          <>
            {!selectedObject || !material ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Select an object to customize PBR surface materials.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 bg-slate-50 dark:bg-[#151923] border border-slate-200 dark:border-white/[0.07] rounded-lg p-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      aria-hidden="true"
                      style={{
                        background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${
                          colors?.useOriginalSvgColors
                            ? selectedObject.metadata.shapes[0]?.color ?? '#22d3ee'
                            : colors?.frontColor ?? '#22d3ee'
                        } 42%, #090c12 100%)`,
                        opacity: material.transparent ? Math.max(0.35, material.opacity) : 1,
                        filter:
                          material.roughness > 0.55
                            ? 'saturate(0.85) contrast(0.9)'
                            : 'contrast(1.15)',
                      }}
                      className="w-10 h-10 rounded-full shrink-0 border border-slate-300 dark:border-white/15 shadow-inner"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {MATERIAL_PRESETS.find((p) => p.id === material.presetId)
                          ?.label ?? 'Custom Material'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        M {material.metalness.toFixed(2)} · R{' '}
                        {material.roughness.toFixed(2)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                    Material Presets
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {MATERIAL_PRESETS.map((preset) => {
                      const active = material.presetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => onApplyMaterialPreset(preset.id)}
                          title={preset.description}
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-[11px] font-medium border transition-colors cursor-pointer ${
                            active
                              ? 'bg-cyan-50 border-cyan-600/40 text-cyan-800 dark:bg-[#1c2331] dark:border-cyan-400/50 dark:text-cyan-200'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:bg-[#151922] dark:border-white/[0.07] dark:text-slate-300 dark:hover:border-white/20 dark:hover:text-white'
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-full shrink-0 border border-slate-300 dark:border-white/20"
                            style={{ backgroundColor: preset.previewColor }}
                          />
                          <span className="truncate">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

                <div className="space-y-4">
                  <StudioSlider
                    id="mat-metalness"
                    label="Metalness"
                    value={material.metalness}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(metalness) =>
                      onUpdateMaterial({ presetId: 'custom', metalness })
                    }
                  />
                  <StudioSlider
                    id="mat-roughness"
                    label="Roughness"
                    value={material.roughness}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(roughness) =>
                      onUpdateMaterial({ presetId: 'custom', roughness })
                    }
                  />
                  <StudioSlider
                    id="mat-clearcoat"
                    label="Clearcoat"
                    value={material.clearcoat}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(clearcoat) =>
                      onUpdateMaterial({ presetId: 'custom', clearcoat })
                    }
                  />
                  <StudioSlider
                    id="mat-clearcoat-rough"
                    label="Clearcoat Roughness"
                    value={material.clearcoatRoughness}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(clearcoatRoughness) =>
                      onUpdateMaterial({
                        presetId: 'custom',
                        clearcoatRoughness,
                      })
                    }
                  />
                  <StudioSlider
                    id="mat-opacity"
                    label="Opacity"
                    value={material.opacity}
                    min={0.05}
                    max={1}
                    step={0.01}
                    onChange={(opacity) =>
                      onUpdateMaterial({
                        presetId: 'custom',
                        opacity,
                        transparent: opacity < 0.99 || material.transmission > 0,
                      })
                    }
                  />
                  <StudioSlider
                    id="mat-transmission"
                    label="Glass Transmission"
                    value={material.transmission}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(transmission) =>
                      onUpdateMaterial({
                        presetId: 'custom',
                        transmission,
                        transparent:
                          transmission > 0 || material.opacity < 0.99,
                      })
                    }
                  />

                  <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                    <span>Enable Transparency</span>
                    <input
                      type="checkbox"
                      checked={material.transparent}
                      onChange={(e) =>
                        onUpdateMaterial({
                          presetId: 'custom',
                          transparent: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                    />
                  </label>
                </div>
              </>
            )}
          </>
        )}

        {/* COLOR TAB */}
        {activeTab === 'color' && (
          <>
            {!selectedObject || !colors ? (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Select an object to customize front, back, side, and bevel colors.
              </p>
            ) : (
              <div className="space-y-4">
                <label className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] rounded-lg p-2.5">
                  <span>Preserve Original Image Colors</span>
                  <input
                    type="checkbox"
                    checked={colors.useOriginalSvgColors}
                    onChange={(e) =>
                      onUpdateColors({
                        useOriginalSvgColors: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                </label>

                <ColorControl
                  id="color-front"
                  label="Front Face Color"
                  value={colors.frontColor}
                  disabled={colors.useOriginalSvgColors}
                  recentColors={recentColors}
                  onChange={(frontColor) => onUpdateColors({ frontColor })}
                />

                <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Independent Side Wall Color</span>
                  <input
                    type="checkbox"
                    checked={colors.useIndependentSideColor}
                    onChange={(e) =>
                      onUpdateColors({
                        useIndependentSideColor: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                </label>

                {colors.useIndependentSideColor && (
                  <ColorControl
                    id="color-side"
                    label="Side Wall Color"
                    value={colors.sideColor}
                    recentColors={recentColors}
                    onChange={(sideColor) => onUpdateColors({ sideColor })}
                  />
                )}

                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Independent Back Face Color</span>
                  <input
                    type="checkbox"
                    checked={colors.useIndependentBackColor}
                    onChange={(e) =>
                      onUpdateColors({
                        useIndependentBackColor: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                </label>

                {colors.useIndependentBackColor && (
                  <ColorControl
                    id="color-back"
                    label="Back Face Color"
                    value={colors.backColor}
                    recentColors={recentColors}
                    onChange={(backColor) => onUpdateColors({ backColor })}
                  />
                )}

                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Independent Bevel Color</span>
                  <input
                    type="checkbox"
                    checked={colors.useIndependentBevelColor}
                    onChange={(e) =>
                      onUpdateColors({
                        useIndependentBevelColor: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                </label>

                {colors.useIndependentBevelColor && (
                  <ColorControl
                    id="color-bevel"
                    label="Bevel Edge Color"
                    value={colors.bevelColor}
                    recentColors={recentColors}
                    onChange={(bevelColor) => onUpdateColors({ bevelColor })}
                  />
                )}

                <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Front/Back Linear Gradient</span>
                  <input
                    type="checkbox"
                    checked={colors.gradientEnabled}
                    onChange={(e) =>
                      onUpdateColors({ gradientEnabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                </label>

                {colors.gradientEnabled && (
                  <ColorControl
                    id="color-gradient-end"
                    label="Gradient Top Color"
                    value={colors.gradientEndColor}
                    recentColors={recentColors}
                    onChange={(gradientEndColor) =>
                      onUpdateColors({ gradientEndColor })
                    }
                  />
                )}

                <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

                {/* Preset Palettes */}
                <div className="space-y-2.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                    Curated Palettes (Applies to Front)
                  </span>
                  {COLOR_PALETTES.map((palette) => (
                    <div key={palette.name} className="space-y-1">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {palette.name}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {palette.colors.map((swatch) => (
                          <button
                            key={swatch}
                            type="button"
                            onClick={() =>
                              onUpdateColors({
                                useOriginalSvgColors: false,
                                frontColor: swatch,
                              })
                            }
                            aria-label={`Apply palette swatch ${swatch}`}
                            title={`Apply ${swatch}`}
                            style={{ backgroundColor: swatch }}
                            className="w-6 h-6 rounded border border-slate-300 dark:border-white/20 hover:scale-105 transition-transform cursor-pointer"
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* LIGHTING TAB */}
        {activeTab === 'lighting' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                Lighting Presets
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {LIGHTING_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onApplyLightingPreset(preset.id)}
                    title={preset.description}
                    className={`px-2.5 py-2 rounded-lg text-left text-[11px] font-medium border transition-colors cursor-pointer ${
                      lighting.presetId === preset.id
                        ? 'bg-cyan-50 border-cyan-600/40 text-cyan-800 dark:bg-[#1c2331] dark:border-cyan-400/50 dark:text-cyan-200'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-[#151922] dark:border-white/[0.07] dark:text-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    <span className="block truncate">{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

            <StudioSlider
              id="light-ambient-int"
              label="Ambient Fill Intensity"
              value={lighting.ambientIntensity}
              min={0}
              max={2.5}
              step={0.05}
              onChange={(ambientIntensity) =>
                onUpdateLighting({ ambientIntensity })
              }
            />

            <ColorControl
              id="light-ambient-color"
              label="Ambient Light Color"
              value={lighting.ambientColor}
              onChange={(ambientColor) => onUpdateLighting({ ambientColor })}
            />

            <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

            <StudioSlider
              id="light-dir-int"
              label="Key Directional Intensity"
              value={lighting.directionalIntensity}
              min={0}
              max={5}
              step={0.05}
              onChange={(directionalIntensity) =>
                onUpdateLighting({ directionalIntensity })
              }
            />

            <ColorControl
              id="light-dir-color"
              label="Key Light Color"
              value={lighting.directionalColor}
              onChange={(directionalColor) =>
                onUpdateLighting({ directionalColor })
              }
            />

            <div className="grid grid-cols-3 gap-2">
              {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                <div key={axis} className="space-y-1">
                  <label
                    htmlFor={`dir-pos-${axis}`}
                    className="text-[11px] text-slate-600 dark:text-slate-400 block"
                  >
                    Key {axis}
                  </label>
                  <input
                    id={`dir-pos-${axis}`}
                    type="number"
                    value={lighting.directionalPosition[idx]}
                    onChange={(e) => {
                      const next: [number, number, number] = [
                        ...lighting.directionalPosition,
                      ];
                      next[idx] = Number(e.target.value) || 0;
                      onUpdateLighting({ directionalPosition: next });
                    }}
                    className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded px-2 py-1 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-200"
                  />
                </div>
              ))}
            </div>

            <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

            {/* Point Light */}
            <label className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <span>Point Accent Light</span>
              <input
                type="checkbox"
                checked={lighting.pointEnabled}
                onChange={(e) =>
                  onUpdateLighting({ pointEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
            </label>
            {lighting.pointEnabled && (
              <div className="space-y-3 pl-2">
                <StudioSlider
                  id="light-point-int"
                  label="Point Intensity"
                  value={lighting.pointIntensity}
                  min={0}
                  max={5}
                  step={0.1}
                  onChange={(pointIntensity) =>
                    onUpdateLighting({ pointIntensity })
                  }
                />
                <ColorControl
                  id="light-point-color"
                  label="Point Color"
                  value={lighting.pointColor}
                  onChange={(pointColor) => onUpdateLighting({ pointColor })}
                />
              </div>
            )}

            {/* Spot Light */}
            <label className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <span>Rim Spot Light</span>
              <input
                type="checkbox"
                checked={lighting.spotEnabled}
                onChange={(e) =>
                  onUpdateLighting({ spotEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
            </label>
            {lighting.spotEnabled && (
              <div className="space-y-3 pl-2">
                <StudioSlider
                  id="light-spot-int"
                  label="Spot Intensity"
                  value={lighting.spotIntensity}
                  min={0}
                  max={5}
                  step={0.1}
                  onChange={(spotIntensity) =>
                    onUpdateLighting({ spotIntensity })
                  }
                />
                <ColorControl
                  id="light-spot-color"
                  label="Spot Color"
                  value={lighting.spotColor}
                  onChange={(spotColor) => onUpdateLighting({ spotColor })}
                />
              </div>
            )}

            <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

            {/* Shadows */}
            <label className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <span>Cast Studio Shadows</span>
              <input
                type="checkbox"
                checked={lighting.shadowsEnabled}
                onChange={(e) =>
                  onUpdateLighting({ shadowsEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
            </label>

            {lighting.shadowsEnabled && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <span className="text-xs text-slate-700 dark:text-slate-300 block">
                    Shadow Quality
                  </span>
                  <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                    {(['low', 'medium', 'high'] as ShadowQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onUpdateLighting({ shadowQuality: q })}
                        className={`py-1 rounded text-[11px] font-medium capitalize cursor-pointer ${
                          lighting.shadowQuality === q
                            ? 'bg-white text-cyan-700 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:shadow-none'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
                <StudioSlider
                  id="shadow-softness"
                  label="Shadow Softness"
                  value={lighting.shadowSoftness}
                  min={0}
                  max={10}
                  step={0.5}
                  onChange={(shadowSoftness) =>
                    onUpdateLighting({ shadowSoftness })
                  }
                />
              </div>
            )}
          </div>
        )}

        {/* SCENE & CAMERA TAB */}
        {activeTab === 'camera' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="bg-mode-select"
                className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
              >
                Studio Background
              </label>
              <select
                id="bg-mode-select"
                value={background.mode}
                onChange={(e) =>
                  onUpdateBackground({
                    mode: e.target.value as BackgroundMode,
                  })
                }
                className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-cyan-600 dark:focus:border-cyan-400/60"
              >
                <option value="dark-gray">Dark Gray Studio</option>
                <option value="pure-black">Pure Black</option>
                <option value="light-gray">Light Gray Studio</option>
                <option value="pure-white">Pure White</option>
                <option value="transparent">Transparent Checkerboard</option>
                <option value="studio-env">Blurred Studio Environment</option>
                <option value="custom">Custom Solid Color</option>
              </select>
            </div>

            {background.mode === 'custom' && (
              <ColorControl
                id="bg-custom-color"
                label="Background Color"
                value={background.customColor}
                recentColors={recentColors}
                onChange={(customColor) => onUpdateBackground({ customColor })}
              />
            )}

            <div className="space-y-2.5 pt-1">
              <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <span>Show Studio Ground Floor</span>
                <input
                  type="checkbox"
                  checked={background.showFloor}
                  onChange={(e) =>
                    onUpdateBackground({ showFloor: e.target.checked })
                  }
                  className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <span>Soft Ground Contact Shadow</span>
                <input
                  type="checkbox"
                  checked={background.showContactShadow}
                  onChange={(e) =>
                    onUpdateBackground({ showContactShadow: e.target.checked })
                  }
                  className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                />
              </label>
            </div>

            <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                Camera Projection
              </span>
              <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                {(['perspective', 'orthographic'] as const).map((proj) => (
                  <button
                    key={proj}
                    type="button"
                    onClick={() => onUpdateCamera({ projection: proj })}
                    className={`py-1.5 rounded text-[11px] font-medium capitalize cursor-pointer ${
                      camera.projection === proj
                        ? 'bg-white text-cyan-700 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {proj}
                  </button>
                ))}
              </div>
            </div>

            {camera.projection === 'perspective' && (
              <StudioSlider
                id="cam-fov"
                label="Field of View (FOV)"
                value={camera.fov}
                min={20}
                max={80}
                step={1}
                unit="°"
                onChange={(fov) => onUpdateCamera({ fov })}
              />
            )}

            <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <span>Turntable Auto-Rotate</span>
              <input
                type="checkbox"
                checked={camera.autoRotate}
                onChange={(e) =>
                  onUpdateCamera({ autoRotate: e.target.checked })
                }
                className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
            </label>

            {camera.autoRotate && (
              <StudioSlider
                id="cam-rot-speed"
                label="Turntable Speed"
                value={camera.autoRotateSpeed}
                min={0.5}
                max={6}
                step={0.25}
                onChange={(autoRotateSpeed) =>
                  onUpdateCamera({ autoRotateSpeed })
                }
              />
            )}
          </div>
        )}

        {/* EXPORT TAB */}
        {activeTab === 'export' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="export-filename"
                className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
              >
                Export Filename
              </label>
              <input
                id="export-filename"
                type="text"
                value={exportSettings.fileName}
                onChange={(e) =>
                  onUpdateExportSettings({ fileName: e.target.value })
                }
                placeholder="skill-itbd"
                className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-cyan-600 dark:focus:border-cyan-400/60"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                Output Format
              </span>
              <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                {(
                  [
                    ['png', 'PNG Image'],
                    ['glb', 'GLB 3D'],
                    ['stl', 'STL Mesh'],
                  ] as [ExportFormat, string][]
                ).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => onUpdateExportSettings({ format: fmt })}
                    className={`py-1.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                      exportSettings.format === fmt
                        ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                Export Scope
              </span>
              <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                {(
                  [
                    ['scene', 'Complete Scene'],
                    ['selected', 'Selected Object'],
                  ] as [ExportScope, string][]
                ).map(([scope, label]) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => onUpdateExportSettings({ scope })}
                    className={`py-1.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                      exportSettings.scope === scope
                        ? 'bg-white text-cyan-700 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {exportSettings.format === 'png' && (() => {
              const activePreset: ExportArtboardPreset =
                exportSettings.artboardPreset ?? 'resolution';
              const activeDpi: ExportPngDpi = exportSettings.pngDpi ?? 72;
              const srcW =
                selectedObject?.imageAsset?.width ??
                selectedObject?.metadata.width;
              const srcH =
                selectedObject?.imageAsset?.height ??
                selectedObject?.metadata.height;
              const exactDims = resolveExportArtboardDimensions({
                preset: activePreset,
                resolution: exportSettings.resolution,
                sourceWidth: srcW,
                sourceHeight: srcH,
              });
              const aiPts = computeIllustratorArtboardPts(
                exactDims.width,
                exactDims.height,
                activeDpi,
              );
              return (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="export-artboard"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
                  >
                    Illustrator Artboard Size
                  </label>
                  <select
                    id="export-artboard"
                    value={activePreset}
                    onChange={(e) =>
                      onUpdateExportSettings({
                        artboardPreset: e.target.value as ExportArtboardPreset,
                      })
                    }
                    className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200"
                  >
                    {ILLUSTRATOR_ARTBOARD_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                {(activePreset === 'resolution' ||
                  activePreset === 'match-source') && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="export-res"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
                    >
                      Render Resolution
                    </label>
                    <select
                      id="export-res"
                      value={exportSettings.resolution}
                      onChange={(e) =>
                        onUpdateExportSettings({
                          resolution: e.target.value as ExportResolution,
                        })
                      }
                      className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200"
                    >
                      {(
                        [
                          '8k',
                          '6k',
                          '4k',
                          '2k',
                          '1080p',
                          '720p',
                        ] as ExportResolution[]
                      ).map((res) => (
                        <option key={res} value={res}>
                          {res.toUpperCase()} ({EXPORT_DIMENSIONS[res].width} ×{' '}
                          {EXPORT_DIMENSIONS[res].height})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1.5 rounded-lg bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Artboard Scale (PPI)
                    </span>
                    <div className="grid grid-cols-2 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-0.5 rounded border border-slate-200 dark:border-white/[0.06]">
                      {([72, 300] as ExportPngDpi[]).map((dpiVal) => (
                        <button
                          key={dpiVal}
                          type="button"
                          aria-pressed={activeDpi === dpiVal}
                          onClick={() =>
                            onUpdateExportSettings({ pngDpi: dpiVal })
                          }
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
                            activeDpi === dpiVal
                              ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          {dpiVal === 72 ? '72 PPI (1:1)' : '300 PPI'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-[10px] font-mono text-cyan-700 dark:text-cyan-300 leading-snug">
                    Illustrator opens: {aiPts.widthPt} × {aiPts.heightPt} pt ·
                    Pixels: {exactDims.width} × {exactDims.height} px
                  </p>
                </div>

                <label className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] p-2.5 cursor-pointer">
                  <div className="space-y-0.5">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-200 block">
                      Master Quality PNG (10–20 MB)
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block leading-snug">
                      Lossless full-pixel render at exact artboard dimensions
                      sized to 10–20 MB (zero quality loss).
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={exportSettings.highQuality10to20Mb ?? true}
                    onChange={(e) =>
                      onUpdateExportSettings({
                        highQuality10to20Mb: e.target.checked,
                      })
                    }
                    className="mt-0.5 w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer shrink-0"
                  />
                </label>

                <div className="space-y-1.5">
                  <label
                    htmlFor="export-png-bg"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
                  >
                    PNG Background
                  </label>
                  <select
                    id="export-png-bg"
                    value={exportSettings.pngBackground}
                    onChange={(e) =>
                      onUpdateExportSettings({
                        pngBackground: e.target.value as PngBackgroundOption,
                      })
                    }
                    className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200"
                  >
                    <option value="transparent">
                      Transparent Alpha (No Floor/Grid)
                    </option>
                    <option value="white">Pure White Background</option>
                    <option value="current">Current Studio Backdrop</option>
                    <option value="custom">Custom Solid Color</option>
                  </select>
                </div>

                {exportSettings.pngBackground === 'custom' && (
                  <ColorControl
                    id="export-png-custom"
                    label="Custom PNG Background"
                    value={exportSettings.pngCustomColor}
                    onChange={(pngCustomColor) =>
                      onUpdateExportSettings({ pngCustomColor })
                    }
                  />
                )}
              </>
              );
            })()}

            {(exportSettings.format === 'png' ||
              exportSettings.format === 'glb') && (
              <div className="space-y-2.5 rounded-lg bg-slate-50 dark:bg-[#151922] border border-cyan-600/25 dark:border-cyan-400/20 p-3">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="space-y-0.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-200 block">
                      Export with Shadow
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block leading-snug">
                      {exportSettings.format === 'glb'
                        ? 'Embeds a soft grounded contact shadow plane inside the GLB 3D file.'
                        : 'Renders floor cast shadow & soft silhouette shadow even on transparent PNG.'}
                    </span>
                  </div>
                  <input
                    id="export-include-shadow"
                    type="checkbox"
                    checked={exportSettings.includeShadow ?? false}
                    onChange={(e) =>
                      onUpdateExportSettings({
                        includeShadow: e.target.checked,
                      })
                    }
                    className="mt-0.5 w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer shrink-0"
                  />
                </label>

                {(exportSettings.includeShadow ?? false) && (
                  <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-white/[0.06]">
                    {exportSettings.format === 'png' && (
                      <div className="space-y-1">
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 block">
                          Shadow Style
                        </span>
                        <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-[#0f131b] p-0.5 rounded-lg border border-slate-200 dark:border-white/[0.06]">
                          {(
                            [
                              ['both', 'Floor + Drop'],
                              ['floor', 'Floor Only'],
                              ['drop', 'Soft Drop'],
                            ] as [ExportShadowMode, string][]
                          ).map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              aria-pressed={
                                (exportSettings.shadowMode ?? 'both') === mode
                              }
                              onClick={() =>
                                onUpdateExportSettings({ shadowMode: mode })
                              }
                              className={`px-1.5 py-1 rounded text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                (exportSettings.shadowMode ?? 'both') === mode
                                  ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30 dark:shadow-none'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <StudioSlider
                      id="export-shadow-strength"
                      label="Shadow Strength"
                      value={Math.round(
                        (exportSettings.shadowIntensity ?? 0.35) * 100,
                      )}
                      min={5}
                      max={100}
                      step={5}
                      unit="%"
                      debounceMs={debounceMs}
                      onChange={(pct) =>
                        onUpdateExportSettings({ shadowIntensity: pct / 100 })
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {exportSettings.format === 'glb' && (
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed bg-slate-50 dark:bg-[#151922] border border-slate-200 dark:border-white/[0.07] rounded-lg p-3">
                GLB exports genuine 3D extruded geometry, PBR materials, front/side
                colors, hierarchy, transforms, and optional grounded shadow plane
                for Blender, Unity, Unreal, and web viewers.
              </p>
            )}

            {exportSettings.format === 'stl' && (
              <div className="space-y-3">
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Binary STL (Compact & Fast)</span>
                  <input
                    type="checkbox"
                    checked={exportSettings.binaryStl}
                    onChange={(e) =>
                      onUpdateExportSettings({ binaryStl: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                </label>
                <p className="text-[11px] text-amber-800 dark:text-amber-300/90 leading-relaxed bg-amber-50 dark:bg-[#191614] border border-amber-500/30 dark:border-amber-500/25 rounded-lg p-3">
                  Note: STL is a geometry-only mesh format designed for 3D printing
                  and CAD. Unlike GLB, STL does not store PBR materials or surface
                  colors.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={onExecuteExport}
              disabled={isExporting || !selectedObject}
              className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white dark:bg-cyan-400 dark:hover:bg-cyan-300 dark:text-slate-950 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>
                {isExporting
                  ? 'Rendering & Packaging...'
                  : `Download ${exportSettings.format.toUpperCase()} File`}
              </span>
            </button>

            {lastExportSummary && (
              <p className="text-[11px] font-mono text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-500/30 dark:border-emerald-500/25 rounded-md px-3 py-2">
                {lastExportSummary}
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
