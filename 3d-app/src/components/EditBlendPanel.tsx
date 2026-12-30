import { Eye, EyeOff, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react';
import type {
  Ai3dLayerSpec,
  BaseColorBlendSettings,
  Element3dLayerSpec,
  ElementBlendMode,
  Primitive3dSpec,
  SceneObjectData,
  ShapeOverrideSpec,
} from '../types/studio';
import {
  BLEND_MODES,
  DEFAULT_COLOR_BLEND,
  GRADIENT_BLEND_PRESETS,
  QUICK_ELEMENT_COLORS,
  getElementSwatchBackground,
} from '../utils/colorBlend';
import { ColorControl, StudioSlider } from './StudioControls';

interface EditBlendPanelProps {
  selectedObject: SceneObjectData | null;
  selectedElementId: string;
  recentColors: string[];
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

const ROLE_LABELS: Record<string, string> = {
  'outer-rim': 'Outer Rim',
  'outer-part': 'Outer Part',
  'inner-panel': 'Inner Panel',
  'inner-detail': 'Detail',
};

function BlendModeGrid({
  value,
  onChange,
}: {
  value: ElementBlendMode;
  onChange: (mode: ElementBlendMode) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 block">
        Blend Mode
      </span>
      <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
        {BLEND_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onChange(m.id)}
            className={`px-1.5 py-1 rounded text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              value === m.id
                ? 'bg-white text-cyan-700 border border-cyan-600/30 shadow-xs dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/35 dark:shadow-none'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function QuickColorRow({
  activeColor,
  onPick,
  label,
}: {
  activeColor: string;
  onPick: (hex: string) => void;
  label: string;
}) {
  return (
    <div className="flex items-center flex-wrap gap-1.5">
      {QUICK_ELEMENT_COLORS.map((hex) => (
        <button
          key={hex}
          type="button"
          onClick={() => onPick(hex)}
          aria-label={`Set ${label} color to ${hex}`}
          title={hex}
          style={{ backgroundColor: hex }}
          className={`w-5 h-5 rounded-sm border transition-transform hover:scale-110 cursor-pointer ${
            hex.toLowerCase() === activeColor.toLowerCase()
              ? 'border-slate-900 dark:border-white ring-1 ring-cyan-500'
              : 'border-slate-300 dark:border-white/20'
          }`}
        />
      ))}
    </div>
  );
}

export function EditBlendPanel({
  selectedObject,
  selectedElementId,
  recentColors,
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
}: EditBlendPanelProps) {
  if (!selectedObject) {
    return (
      <p className="text-xs text-slate-600 dark:text-slate-400">
        Select or create a 3D object to customize individual element colors and
        blends.
      </p>
    );
  }

  const hasPrimitives = Boolean(
    selectedObject.primitives && selectedObject.primitives.length > 0,
  );
  const hasAiLayers =
    !hasPrimitives &&
    Boolean(selectedObject.aiLayers && selectedObject.aiLayers.length > 0);
  const hasElementLayers =
    !hasPrimitives &&
    !hasAiLayers &&
    Boolean(selectedObject.elementLayers && selectedObject.elementLayers.length > 0);
  const hasImageAsset = Boolean(selectedObject.imageAsset);

  const colorBlend: BaseColorBlendSettings = {
    ...DEFAULT_COLOR_BLEND,
    ...selectedObject.colorBlend,
  };

  interface PickerItem {
    id: string;
    name: string;
    subtitle: string;
    swatch: string;
    visible: boolean;
    canToggleVisibility: boolean;
    kind: 'base-body' | 'element' | 'primitive' | 'ai-layer' | 'svg-shape';
    shapeIndex?: number;
  }

  const items: PickerItem[] = [];

  if (hasImageAsset) {
    items.push({
      id: 'base-body',
      name: 'Base 3D Body',
      subtitle: colorBlend.enabled ? `Blend · ${colorBlend.mode}` : 'Original',
      swatch: colorBlend.enabled
        ? colorBlend.useGradient
          ? `linear-gradient(${colorBlend.angle}deg, ${colorBlend.colorA}, ${colorBlend.colorB})`
          : colorBlend.colorA
        : selectedObject.imageAsset?.dominantEdgeColor ?? '#10b981',
      visible: true,
      canToggleVisibility: false,
      kind: 'base-body',
    });
  }

  if (hasElementLayers && selectedObject.elementLayers) {
    for (const layer of selectedObject.elementLayers) {
      items.push({
        id: layer.id,
        name: layer.name,
        subtitle: ROLE_LABELS[layer.role] ?? layer.role,
        swatch: getElementSwatchBackground({
          color: layer.color,
          gradientEnabled: layer.gradientEnabled,
          gradientEndColor: layer.gradientEndColor,
          gradientAngle: layer.gradientAngle,
          blendMode: layer.blendMode,
          blendStrength: layer.blendStrength,
        }),
        visible: layer.visible !== false,
        canToggleVisibility: true,
        kind: 'element',
      });
    }
  } else if (hasPrimitives && selectedObject.primitives) {
    for (const prim of selectedObject.primitives) {
      items.push({
        id: prim.id,
        name: prim.name,
        subtitle: prim.kind,
        swatch: getElementSwatchBackground({
          color: prim.color,
          gradientEnabled: Boolean(prim.gradientEnd),
          gradientEndColor: prim.gradientEnd,
          gradientAngle: prim.gradientAngle,
          blendMode: prim.blendMode,
          blendStrength: prim.blendStrength,
        }),
        visible: prim.visible !== false,
        canToggleVisibility: true,
        kind: 'primitive',
      });
    }
  } else if (hasAiLayers && selectedObject.aiLayers) {
    for (const layer of selectedObject.aiLayers) {
      items.push({
        id: layer.id,
        name: layer.name,
        subtitle: layer.role,
        swatch: getElementSwatchBackground({
          color: layer.fill,
          gradientEnabled: Boolean(layer.gradientEnd) || Boolean(layer.gradientEnabled),
          gradientEndColor: layer.gradientEnd,
          gradientAngle: layer.gradientAngle,
          blendMode: layer.blendMode,
          blendStrength: layer.blendStrength,
        }),
        visible: layer.visible !== false,
        canToggleVisibility: true,
        kind: 'ai-layer',
      });
    }
  } else if (!hasImageAsset) {
    for (const shape of selectedObject.metadata.shapes) {
      const ov = selectedObject.shapeOverrides?.[shape.index];
      if (ov?.deleted) continue;
      const baseColor = ov?.color ?? shape.color;
      items.push({
        id: `shape-${shape.index}`,
        name: `Shape #${shape.index + 1}`,
        subtitle: shape.holeCount > 0 ? `${shape.holeCount} hole(s)` : 'Vector',
        swatch: getElementSwatchBackground({
          color: baseColor,
          gradientEnabled: ov?.gradientEnabled,
          gradientEndColor: ov?.gradientEndColor,
          gradientAngle: ov?.gradientAngle,
          blendMode: ov?.blendMode,
          blendStrength: ov?.blendStrength,
        }),
        visible: ov?.visible !== false,
        canToggleVisibility: true,
        kind: 'svg-shape',
        shapeIndex: shape.index,
      });
    }
  }

  const activeItem =
    items.find((item) => item.id === selectedElementId) ?? items[0] ?? null;

  const activeElementLayer =
    activeItem?.kind === 'element'
      ? selectedObject.elementLayers?.find((l) => l.id === activeItem.id) ?? null
      : null;
  const activePrimitive =
    activeItem?.kind === 'primitive'
      ? selectedObject.primitives?.find((p) => p.id === activeItem.id) ?? null
      : null;
  const activeAiLayer =
    activeItem?.kind === 'ai-layer'
      ? selectedObject.aiLayers?.find((l) => l.id === activeItem.id) ?? null
      : null;
  const activeSvgShape =
    activeItem?.kind === 'svg-shape' && activeItem.shapeIndex !== undefined
      ? selectedObject.metadata.shapes.find(
          (s) => s.index === activeItem.shapeIndex,
        ) ?? null
      : null;
  const activeShapeOverride =
    activeSvgShape
      ? selectedObject.shapeOverrides?.[activeSvgShape.index] ?? {}
      : {};

  const hasAnyEdits =
    Boolean(selectedObject.colorBlend?.enabled) ||
    Boolean(
      selectedObject.shapeOverrides &&
        Object.keys(selectedObject.shapeOverrides).length > 0,
    ) ||
    Boolean(
      selectedObject.elementLayers?.some(
        (l) =>
          (l.originalColor && l.color !== l.originalColor) ||
          l.gradientEnabled ||
          l.visible === false ||
          (l.blendMode && l.blendMode !== 'normal'),
      ),
    );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
            Edit &amp; Blend Elements
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {items.length} customizable part{items.length === 1 ? '' : 's'}
          </p>
        </div>
        {hasAnyEdits && (
          <button
            type="button"
            onClick={onResetAllEdits}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-300 dark:hover:text-white dark:bg-[#181c24] dark:border-white/[0.08] cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset All</span>
          </button>
        )}
      </div>

      {/* Element Picker List */}
      <div className="space-y-1.5">
        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
          Click any part in 3D or below to edit it. Press{' '}
          <kbd className="px-1 py-0.2 rounded border border-slate-300 dark:border-white/20 bg-slate-100 dark:bg-white/[0.06] font-mono text-[9px] text-slate-700 dark:text-slate-200">
            Delete
          </kbd>{' '}
          or{' '}
          <kbd className="px-1 py-0.2 rounded border border-slate-300 dark:border-white/20 bg-slate-100 dark:bg-white/[0.06] font-mono text-[9px] text-slate-700 dark:text-slate-200">
            Backspace
          </kbd>{' '}
          to remove the selected part.
        </p>
        <div
          role="listbox"
          aria-label="3D object elements"
          className="space-y-1 max-h-48 overflow-y-auto pr-0.5"
        >
          {items.map((item) => {
            const isSelected = activeItem?.id === item.id;
            return (
              <div
                key={item.id}
                className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors ${
                  isSelected
                    ? 'bg-cyan-50 border-cyan-600/40 dark:bg-[#182230] dark:border-cyan-400/50'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300 dark:bg-[#141821] dark:border-white/[0.06] dark:hover:border-white/15'
                } ${!item.visible ? 'opacity-55' : ''}`}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => onSelectElement(item.id)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span
                    className="w-4 h-4 rounded-sm border border-black/20 dark:border-white/25 shrink-0"
                    style={{ background: item.swatch }}
                  />
                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] font-medium text-slate-900 dark:text-slate-100 block truncate">
                      {item.name}
                    </span>
                    <span className="text-[9.5px] text-slate-500 dark:text-slate-400 block truncate">
                      {item.subtitle}
                    </span>
                  </div>
                </button>
                {item.canToggleVisibility && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`${item.visible ? 'Hide' : 'Show'} ${item.name}`}
                      onClick={() => {
                        if (item.kind === 'element') {
                          onUpdateElementLayer(item.id, {
                            visible: !item.visible,
                          });
                        } else if (item.kind === 'primitive') {
                          onUpdatePrimitive(item.id, { visible: !item.visible });
                        } else if (item.kind === 'ai-layer') {
                          onUpdateAiLayer(item.id, { visible: !item.visible });
                        } else if (
                          item.kind === 'svg-shape' &&
                          item.shapeIndex !== undefined
                        ) {
                          onUpdateShapeOverride(item.shapeIndex, {
                            visible: !item.visible,
                          });
                        }
                      }}
                      className="p-1 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                    >
                      {item.visible ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${item.name}`}
                      title={`Delete ${item.name} (Delete / Backspace)`}
                      onClick={() => onDeleteElement(item.id)}
                      className="p-1 rounded text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Note for image objects with no separated elements */}
      {hasImageAsset && !hasElementLayers && (
        <div className="rounded-lg bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-white/[0.06] px-2.5 py-2 text-[10.5px] text-slate-600 dark:text-slate-400 leading-relaxed">
          Use the <strong className="text-slate-800 dark:text-slate-200">Base 3D Body Blend Tool</strong> below to smoothly shift colors, blend gradients, and preserve your original artwork.
        </div>
      )}

      <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

      {/* BASE 3D BODY BLEND TOOL (for imageAsset objects) */}
      {activeItem?.kind === 'base-body' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Base Blend Tool
              </span>
            </div>
            <button
              type="button"
              onClick={onResetColorBlend}
              className="inline-flex items-center gap-1 text-[10.5px] text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Base Blend</span>
            </button>
          </div>

          <label className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-white/[0.07] rounded-lg px-3 py-2">
            <span>Enable Color &amp; Gradient Blend</span>
            <input
              type="checkbox"
              checked={colorBlend.enabled}
              onChange={(e) =>
                onUpdateColorBlend({ enabled: e.target.checked })
              }
              className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
            />
          </label>

          {/* Live Preview Bar */}
          <div
            className="h-6 rounded-md border border-slate-200 dark:border-white/15"
            style={{
              background: colorBlend.useGradient
                ? `linear-gradient(${colorBlend.angle}deg, ${colorBlend.colorA}, ${colorBlend.colorB})`
                : colorBlend.colorA,
              opacity: colorBlend.enabled ? 1 : 0.45,
            }}
          />

          {/* Quick Gradient Blend Presets */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 block">
              Blend Presets
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {GRADIENT_BLEND_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    onUpdateColorBlend({
                      enabled: true,
                      useGradient: true,
                      colorA: preset.colorA,
                      colorB: preset.colorB,
                      angle: preset.angle,
                      mode: preset.mode,
                    })
                  }
                  className="group flex flex-col items-center gap-1 rounded-md border border-slate-200 dark:border-white/[0.08] p-1 hover:border-cyan-500/60 transition-colors cursor-pointer"
                >
                  <span
                    className="w-full h-4 rounded-sm"
                    style={{
                      background: `linear-gradient(${preset.angle}deg, ${preset.colorA}, ${preset.colorB})`,
                    }}
                  />
                  <span className="text-[9px] text-slate-600 dark:text-slate-300 truncate max-w-full">
                    {preset.name}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <BlendModeGrid
            value={colorBlend.mode}
            onChange={(mode) => onUpdateColorBlend({ enabled: true, mode })}
          />

          <StudioSlider
            id="base-blend-strength"
            label="Blend Strength"
            value={Math.round(colorBlend.strength * 100)}
            min={0}
            max={100}
            step={1}
            unit="%"
            debounceMs={80}
            onChange={(v) =>
              onUpdateColorBlend({ enabled: true, strength: v / 100 })
            }
          />

          <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <span>2-Color Gradient Blend</span>
            <input
              type="checkbox"
              checked={colorBlend.useGradient}
              onChange={(e) =>
                onUpdateColorBlend({
                  enabled: true,
                  useGradient: e.target.checked,
                })
              }
              className="w-4 h-4 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
            />
          </label>

          <ColorControl
            id="base-blend-color-a"
            label={colorBlend.useGradient ? 'Gradient Start Color' : 'Tint Color'}
            value={colorBlend.colorA}
            recentColors={recentColors}
            onChange={(hex) =>
              onUpdateColorBlend({ enabled: true, colorA: hex })
            }
          />

          {colorBlend.useGradient && (
            <>
              <ColorControl
                id="base-blend-color-b"
                label="Gradient End Color"
                value={colorBlend.colorB}
                recentColors={recentColors}
                onChange={(hex) =>
                  onUpdateColorBlend({ enabled: true, colorB: hex })
                }
              />
              <StudioSlider
                id="base-blend-angle"
                label="Gradient Angle"
                value={colorBlend.angle}
                min={0}
                max={360}
                step={5}
                unit="°"
                debounceMs={80}
                onChange={(v) =>
                  onUpdateColorBlend({ enabled: true, angle: v })
                }
              />
            </>
          )}

          <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

          <div className="space-y-3">
            <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 block">
              Tone Adjustments
            </span>
            <StudioSlider
              id="base-blend-hue"
              label="Hue Shift"
              value={colorBlend.hueShift}
              min={-180}
              max={180}
              step={2}
              unit="°"
              debounceMs={80}
              onChange={(v) =>
                onUpdateColorBlend({ enabled: true, hueShift: v })
              }
            />
            <StudioSlider
              id="base-blend-sat"
              label="Saturation"
              value={Math.round(colorBlend.saturation * 100)}
              min={0}
              max={200}
              step={2}
              unit="%"
              debounceMs={80}
              onChange={(v) =>
                onUpdateColorBlend({ enabled: true, saturation: v / 100 })
              }
            />
            <StudioSlider
              id="base-blend-bright"
              label="Brightness"
              value={Math.round(colorBlend.brightness * 100)}
              min={40}
              max={160}
              step={2}
              unit="%"
              debounceMs={80}
              onChange={(v) =>
                onUpdateColorBlend({ enabled: true, brightness: v / 100 })
              }
            />
          </div>
        </div>
      )}

      {/* EXTRACTED 3D ELEMENT CUSTOMIZER */}
      {activeElementLayer && (
        <ElementCustomizer
          idPrefix={`elem-${activeElementLayer.id}`}
          title={activeElementLayer.name}
          subtitle={ROLE_LABELS[activeElementLayer.role] ?? activeElementLayer.role}
          color={activeElementLayer.color}
          gradientEnabled={Boolean(activeElementLayer.gradientEnabled)}
          gradientEndColor={activeElementLayer.gradientEndColor ?? '#2563eb'}
          gradientAngle={activeElementLayer.gradientAngle ?? 135}
          blendMode={activeElementLayer.blendMode ?? 'normal'}
          blendStrength={activeElementLayer.blendStrength ?? 1}
          metalness={activeElementLayer.metalness}
          roughness={activeElementLayer.roughness}
          clearcoat={activeElementLayer.clearcoat}
          depth={activeElementLayer.depth}
          zOffset={activeElementLayer.zOffset}
          recentColors={recentColors}
          onChangeColor={(hex) =>
            onUpdateElementLayer(activeElementLayer.id, { color: hex })
          }
          onChangeBlend={(patch) =>
            onUpdateElementLayer(activeElementLayer.id, patch)
          }
          onApplyPreset={(preset) =>
            onUpdateElementLayer(activeElementLayer.id, {
              color: preset.colorA,
              gradientEnabled: true,
              gradientEndColor: preset.colorB,
              gradientAngle: preset.angle,
              blendMode: preset.mode,
              blendStrength: 1,
            })
          }
          onChangeMaterial={(patch) =>
            onUpdateElementLayer(activeElementLayer.id, patch)
          }
          onChangeDepth={(depth) =>
            onUpdateElementLayer(activeElementLayer.id, { depth })
          }
          onChangeZOffset={(zOffset) =>
            onUpdateElementLayer(activeElementLayer.id, { zOffset })
          }
          onReset={() => onResetElementLayer(activeElementLayer.id)}
          onDelete={() => onDeleteElement(activeElementLayer.id)}
        />
      )}

      {/* PRIMITIVE 3D ELEMENT CUSTOMIZER */}
      {activePrimitive && (
        <ElementCustomizer
          idPrefix={`prim-${activePrimitive.id}`}
          title={activePrimitive.name}
          subtitle={activePrimitive.kind}
          color={activePrimitive.color}
          gradientEnabled={Boolean(activePrimitive.gradientEnd)}
          gradientEndColor={activePrimitive.gradientEnd ?? '#2563eb'}
          gradientAngle={activePrimitive.gradientAngle ?? 135}
          blendMode={activePrimitive.blendMode ?? 'normal'}
          blendStrength={activePrimitive.blendStrength ?? 1}
          metalness={activePrimitive.metalness}
          roughness={activePrimitive.roughness}
          clearcoat={activePrimitive.clearcoat}
          recentColors={recentColors}
          onChangeColor={(hex) =>
            onUpdatePrimitive(activePrimitive.id, { color: hex })
          }
          onChangeBlend={(patch) =>
            onUpdatePrimitive(activePrimitive.id, {
              gradientEnabled: patch.gradientEnabled,
              gradientEnd: patch.gradientEnabled
                ? patch.gradientEndColor ?? activePrimitive.gradientEnd ?? '#2563eb'
                : patch.gradientEnabled === false
                  ? undefined
                  : patch.gradientEndColor,
              gradientAngle: patch.gradientAngle,
              blendMode: patch.blendMode,
              blendStrength: patch.blendStrength,
            })
          }
          onApplyPreset={(preset) =>
            onUpdatePrimitive(activePrimitive.id, {
              color: preset.colorA,
              gradientEnabled: true,
              gradientEnd: preset.colorB,
              gradientAngle: preset.angle,
              blendMode: preset.mode,
              blendStrength: 1,
            })
          }
          onChangeMaterial={(patch) =>
            onUpdatePrimitive(activePrimitive.id, patch)
          }
          onReset={() => onResetPrimitive(activePrimitive.id)}
          onDelete={() => onDeleteElement(activePrimitive.id)}
        />
      )}

      {/* AI LAYER CUSTOMIZER */}
      {activeAiLayer && (
        <ElementCustomizer
          idPrefix={`ailayer-${activeAiLayer.id}`}
          title={activeAiLayer.name}
          subtitle={activeAiLayer.role}
          color={activeAiLayer.fill}
          gradientEnabled={
            Boolean(activeAiLayer.gradientEnabled) ||
            Boolean(activeAiLayer.gradientEnd)
          }
          gradientEndColor={activeAiLayer.gradientEnd ?? '#2563eb'}
          gradientAngle={activeAiLayer.gradientAngle ?? 135}
          blendMode={activeAiLayer.blendMode ?? 'normal'}
          blendStrength={activeAiLayer.blendStrength ?? 1}
          metalness={activeAiLayer.metalness}
          roughness={activeAiLayer.roughness}
          clearcoat={activeAiLayer.clearcoat}
          depth={activeAiLayer.depth}
          zOffset={activeAiLayer.zOffset}
          recentColors={recentColors}
          onChangeColor={(hex) =>
            onUpdateAiLayer(activeAiLayer.id, { fill: hex })
          }
          onChangeBlend={(patch) =>
            onUpdateAiLayer(activeAiLayer.id, {
              gradientEnabled: patch.gradientEnabled,
              gradientEnd: patch.gradientEnabled
                ? patch.gradientEndColor ?? activeAiLayer.gradientEnd ?? '#2563eb'
                : patch.gradientEnabled === false
                  ? undefined
                  : patch.gradientEndColor,
              gradientAngle: patch.gradientAngle,
              blendMode: patch.blendMode,
              blendStrength: patch.blendStrength,
            })
          }
          onApplyPreset={(preset) =>
            onUpdateAiLayer(activeAiLayer.id, {
              fill: preset.colorA,
              gradientEnabled: true,
              gradientEnd: preset.colorB,
              gradientAngle: preset.angle,
              blendMode: preset.mode,
              blendStrength: 1,
            })
          }
          onChangeMaterial={(patch) =>
            onUpdateAiLayer(activeAiLayer.id, patch)
          }
          onChangeDepth={(depth) =>
            onUpdateAiLayer(activeAiLayer.id, { depth })
          }
          onChangeZOffset={(zOffset) =>
            onUpdateAiLayer(activeAiLayer.id, { zOffset })
          }
          onReset={() => onResetAiLayer(activeAiLayer.id)}
          onDelete={() => onDeleteElement(activeAiLayer.id)}
        />
      )}

      {/* VECTOR SVG SHAPE CUSTOMIZER */}
      {activeSvgShape && (
        <ElementCustomizer
          idPrefix={`shape-${activeSvgShape.index}`}
          title={`Shape #${activeSvgShape.index + 1}`}
          subtitle="Vector Shape"
          color={activeShapeOverride.color ?? activeSvgShape.color}
          gradientEnabled={Boolean(activeShapeOverride.gradientEnabled)}
          gradientEndColor={activeShapeOverride.gradientEndColor ?? '#2563eb'}
          gradientAngle={activeShapeOverride.gradientAngle ?? 135}
          blendMode={activeShapeOverride.blendMode ?? 'normal'}
          blendStrength={activeShapeOverride.blendStrength ?? 1}
          metalness={
            activeShapeOverride.metalness ?? selectedObject.material.metalness
          }
          roughness={
            activeShapeOverride.roughness ?? selectedObject.material.roughness
          }
          clearcoat={
            activeShapeOverride.clearcoat ?? selectedObject.material.clearcoat
          }
          recentColors={recentColors}
          onChangeColor={(hex) =>
            onUpdateShapeOverride(activeSvgShape.index, { color: hex })
          }
          onChangeBlend={(patch) =>
            onUpdateShapeOverride(activeSvgShape.index, patch)
          }
          onApplyPreset={(preset) =>
            onUpdateShapeOverride(activeSvgShape.index, {
              color: preset.colorA,
              gradientEnabled: true,
              gradientEndColor: preset.colorB,
              gradientAngle: preset.angle,
              blendMode: preset.mode,
              blendStrength: 1,
            })
          }
          onChangeMaterial={(patch) =>
            onUpdateShapeOverride(activeSvgShape.index, patch)
          }
          onReset={() => onResetShapeOverride(activeSvgShape.index)}
          onDelete={() => onDeleteElement(`shape-${activeSvgShape.index}`)}
        />
      )}
    </div>
  );
}

interface ElementCustomizerProps {
  idPrefix: string;
  title: string;
  subtitle: string;
  color: string;
  gradientEnabled: boolean;
  gradientEndColor: string;
  gradientAngle: number;
  blendMode: ElementBlendMode;
  blendStrength: number;
  metalness: number;
  roughness: number;
  clearcoat: number;
  depth?: number;
  zOffset?: number;
  recentColors: string[];
  onChangeColor: (hex: string) => void;
  onChangeBlend: (patch: {
    gradientEnabled?: boolean;
    gradientEndColor?: string;
    gradientAngle?: number;
    blendMode?: ElementBlendMode;
    blendStrength?: number;
  }) => void;
  onApplyPreset: (preset: {
    colorA: string;
    colorB: string;
    angle: number;
    mode: ElementBlendMode;
  }) => void;
  onChangeMaterial: (patch: {
    metalness?: number;
    roughness?: number;
    clearcoat?: number;
  }) => void;
  onChangeDepth?: (depth: number) => void;
  onChangeZOffset?: (zOffset: number) => void;
  onReset: () => void;
  onDelete: () => void;
}

function ElementCustomizer({
  idPrefix,
  title,
  subtitle,
  color,
  gradientEnabled,
  gradientEndColor,
  gradientAngle,
  blendMode,
  blendStrength,
  metalness,
  roughness,
  clearcoat,
  depth,
  zOffset,
  recentColors,
  onChangeColor,
  onChangeBlend,
  onApplyPreset,
  onChangeMaterial,
  onChangeDepth,
  onChangeZOffset,
  onReset,
  onDelete,
}: ElementCustomizerProps) {
  const previewBg = getElementSwatchBackground({
    color,
    gradientEnabled,
    gradientEndColor,
    gradientAngle,
    blendMode,
    blendStrength,
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {title}
          </h3>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            {subtitle}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${title} part`}
            title="Remove this part (Delete / Backspace)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] text-rose-700 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 dark:text-rose-300 dark:hover:text-rose-200 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 dark:border-rose-400/25 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            <span>Delete</span>
          </button>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] text-slate-600 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-300 dark:hover:text-white dark:bg-[#181c24] dark:border-white/[0.08] cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Primary Color */}
      <ColorControl
        id={`${idPrefix}-color`}
        label="Element Color"
        value={color}
        recentColors={recentColors}
        onChange={onChangeColor}
      />

      <QuickColorRow
        activeColor={color}
        label={title}
        onPick={onChangeColor}
      />

      <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

      {/* Element Blend Tool */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Element Blend Tool
            </span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
            <span>Gradient</span>
            <input
              type="checkbox"
              checked={gradientEnabled}
              onChange={(e) =>
                onChangeBlend({
                  gradientEnabled: e.target.checked,
                  gradientEndColor,
                })
              }
              className="w-3.5 h-3.5 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
            />
          </label>
        </div>

        {/* Live Preview Bar */}
        <div
          className="h-5 rounded-md border border-slate-200 dark:border-white/15"
          style={{ background: previewBg }}
        />

        {/* Quick Blend Presets */}
        <div className="grid grid-cols-4 gap-1.5">
          {GRADIENT_BLEND_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyPreset(preset)}
              className="flex flex-col items-center gap-1 rounded-md border border-slate-200 dark:border-white/[0.08] p-1 hover:border-cyan-500/60 transition-colors cursor-pointer"
            >
              <span
                className="w-full h-3.5 rounded-sm"
                style={{
                  background: `linear-gradient(${preset.angle}deg, ${preset.colorA}, ${preset.colorB})`,
                }}
              />
              <span className="text-[8.5px] text-slate-600 dark:text-slate-300 truncate max-w-full">
                {preset.name}
              </span>
            </button>
          ))}
        </div>

        <BlendModeGrid
          value={blendMode}
          onChange={(mode) => onChangeBlend({ blendMode: mode })}
        />

        {gradientEnabled && (
          <ColorControl
            id={`${idPrefix}-grad-end`}
            label="Blend End Color"
            value={gradientEndColor}
            recentColors={recentColors}
            onChange={(hex) =>
              onChangeBlend({ gradientEnabled: true, gradientEndColor: hex })
            }
          />
        )}

        <StudioSlider
          id={`${idPrefix}-blend-strength`}
          label="Blend Strength"
          value={Math.round(blendStrength * 100)}
          min={0}
          max={100}
          step={1}
          unit="%"
          debounceMs={40}
          onChange={(v) => onChangeBlend({ blendStrength: v / 100 })}
        />

        {gradientEnabled && (
          <StudioSlider
            id={`${idPrefix}-grad-angle`}
            label="Gradient Angle"
            value={gradientAngle}
            min={0}
            max={360}
            step={5}
            unit="°"
            debounceMs={40}
            onChange={(v) => onChangeBlend({ gradientAngle: v })}
          />
        )}
      </div>

      <div className="h-px bg-slate-200 dark:bg-white/[0.07]" />

      {/* Per-Element Depth & Finish */}
      <div className="space-y-3">
        <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 block">
          Surface Finish &amp; Depth
        </span>

        {depth !== undefined && onChangeDepth && (
          <StudioSlider
            id={`${idPrefix}-depth`}
            label="Element Raise / Depth"
            value={depth}
            min={0.3}
            max={6}
            step={0.1}
            debounceMs={40}
            onChange={onChangeDepth}
          />
        )}

        {zOffset !== undefined && onChangeZOffset && (
          <StudioSlider
            id={`${idPrefix}-zoffset`}
            label="Forward / Back Offset"
            value={zOffset}
            min={-4}
            max={8}
            step={0.2}
            debounceMs={40}
            onChange={onChangeZOffset}
          />
        )}

        <StudioSlider
          id={`${idPrefix}-metal`}
          label="Metalness"
          value={metalness}
          min={0}
          max={1}
          step={0.02}
          debounceMs={40}
          onChange={(v) => onChangeMaterial({ metalness: v })}
        />
        <StudioSlider
          id={`${idPrefix}-rough`}
          label="Roughness"
          value={roughness}
          min={0.05}
          max={1}
          step={0.02}
          debounceMs={40}
          onChange={(v) => onChangeMaterial({ roughness: v })}
        />
        <StudioSlider
          id={`${idPrefix}-coat`}
          label="Clearcoat Gloss"
          value={clearcoat}
          min={0}
          max={1}
          step={0.02}
          debounceMs={40}
          onChange={(v) => onChangeMaterial({ clearcoat: v })}
        />
      </div>
    </div>
  );
}
