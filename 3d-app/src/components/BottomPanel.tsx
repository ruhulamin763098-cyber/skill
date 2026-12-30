import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Info,
  Layers,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type {
  SceneObjectData,
  SceneStats,
  TransformSettings,
} from '../types/studio';

interface BottomPanelProps {
  objects: SceneObjectData[];
  selectedObjectId: string | null;
  sceneStats: SceneStats;
  isSoftwareGl: boolean;
  onSelectObject: (id: string) => void;
  onEditObject: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onRenameObject: (id: string, name: string) => void;
  onDuplicateObject: (id: string) => void;
  onDeleteObject: (id: string) => void;
  onUpdateTransform: (id: string, transform: TransformSettings) => void;
  onOpenSamplePicker: () => void;
}

type BottomTab = 'objects' | 'svg-info' | 'stats';

export function BottomPanel({
  objects,
  selectedObjectId,
  sceneStats,
  isSoftwareGl,
  onSelectObject,
  onEditObject,
  onToggleVisibility,
  onRenameObject,
  onDuplicateObject,
  onDeleteObject,
  onUpdateTransform,
  onOpenSamplePicker,
}: BottomPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<BottomTab>('objects');
  const [showSvgSource, setShowSvgSource] = useState(false);

  const selectedObj =
    objects.find((o) => o.id === selectedObjectId) ?? objects[0] ?? null;

  const updateTransformAxis = (
    field: keyof TransformSettings,
    axisIdx: 0 | 1 | 2,
    raw: number,
  ) => {
    if (!selectedObj) return;
    const val = Number.isFinite(raw) ? raw : field === 'scale' ? 1 : 0;
    const nextVec: [number, number, number] = [...selectedObj.transform[field]];
    nextVec[axisIdx] = field === 'scale' ? Math.max(0.05, val) : val;
    onUpdateTransform(selectedObj.id, {
      ...selectedObj.transform,
      [field]: nextVec,
    });
  };

  return (
    <section
      aria-label="Scene objects, artwork info, and geometry statistics"
      className="shrink-0 bg-white dark:bg-[#101319] border-t border-slate-200 dark:border-white/[0.08] flex flex-col transition-colors"
    >
      {/* Header Bar */}
      <div className="h-9 px-3 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0d1015] min-w-0 overflow-hidden">
        <div className="flex items-center gap-1 shrink-0">
          {(
            [
              ['objects', `Objects (${objects.length})`],
              ['svg-info', 'Artwork & Layers'],
              ['stats', 'Geometry Stats'],
            ] as [BottomTab, string][]
          ).map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              onClick={() => {
                setActiveTab(tabId);
                if (collapsed) setCollapsed(false);
              }}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === tabId && !collapsed
                  ? 'bg-cyan-50 text-cyan-800 border border-cyan-600/25 dark:bg-[#1b2230] dark:text-cyan-300 dark:border-transparent'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 min-w-0 shrink">
          <div
            className="hidden md:flex items-center gap-1.5 text-[10.5px] font-mono tabular-nums text-slate-600 dark:text-slate-400 min-w-0 truncate"
            data-testid="scene-stats-summary"
          >
            <span className="whitespace-nowrap">{sceneStats.totalVertices.toLocaleString()} verts</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{sceneStats.totalTriangles.toLocaleString()} tris</span>
            <span aria-hidden="true" className="hidden xl:inline">·</span>
            <span className="hidden xl:inline whitespace-nowrap">
              {sceneStats.boundsSize[0]} × {sceneStats.boundsSize[1]} ×{' '}
              {sceneStats.boundsSize[2]}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand bottom panel' : 'Collapse bottom panel'}
            className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            {collapsed ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="h-44 overflow-y-auto p-3">
          {/* OBJECTS & TRANSFORMS TAB */}
          {activeTab === 'objects' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 h-full">
              {/* Scene Objects List */}
              <div className="lg:col-span-6 flex flex-col gap-1.5 min-h-0">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Scene Objects
                  </span>
                  <button
                    type="button"
                    onClick={onOpenSamplePicker}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-700 hover:text-cyan-800 dark:text-cyan-300 dark:hover:text-cyan-200 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Starter</span>
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-1 pr-1">
                  {objects.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3">
                      No 3D objects in scene. Upload a PNG or JPG image or add a
                      starter.
                    </p>
                  ) : (
                    objects.map((obj) => {
                      const isSel = obj.id === selectedObj?.id;
                      const stats = sceneStats.objectStats[obj.id];
                      return (
                        <div
                          key={obj.id}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border transition-colors ${
                            isSel
                              ? 'bg-cyan-50 border-cyan-600/35 dark:bg-[#1a2230] dark:border-cyan-500/40'
                              : 'bg-slate-50 border-slate-200 hover:border-slate-300 dark:bg-[#141821] dark:border-white/[0.06] dark:hover:border-white/15'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectObject(obj.id)}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <Layers
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isSel
                                  ? 'text-cyan-700 dark:text-cyan-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            />
                            <span className="text-xs font-medium text-slate-900 dark:text-slate-200 truncate">
                              {obj.name}
                            </span>
                            {stats && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
                                {stats.triangles.toLocaleString()} tris
                              </span>
                            )}
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onEditObject(obj.id)}
                              aria-label={`Edit ${obj.name} elements`}
                              title="Edit element colors & blend"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-cyan-700 bg-cyan-50 hover:bg-cyan-100 border border-cyan-600/25 dark:text-cyan-300 dark:bg-cyan-500/10 dark:hover:bg-cyan-500/20 dark:border-cyan-400/25 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleVisibility(obj.id)}
                              aria-label={`${
                                obj.visible ? 'Hide' : 'Show'
                              } ${obj.name}`}
                              title={obj.visible ? 'Hide object' : 'Show object'}
                              className="p-1 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                            >
                              {obj.visible ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onDuplicateObject(obj.id)}
                              aria-label={`Duplicate ${obj.name}`}
                              title="Duplicate object"
                              className="p-1 rounded text-slate-500 hover:text-cyan-700 dark:text-slate-400 dark:hover:text-cyan-300 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteObject(obj.id)}
                              aria-label={`Delete ${obj.name}`}
                              title="Delete object"
                              className="p-1 rounded text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Selected Object Name & X/Y/Z Transform */}
              <div className="lg:col-span-6 min-w-0 bg-slate-50 dark:bg-[#131720] border border-slate-200 dark:border-white/[0.06] rounded-lg p-2.5 space-y-2">
                {selectedObj ? (
                  <>
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <label
                        htmlFor="selected-obj-name"
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-400 shrink-0"
                      >
                        Object Name
                      </label>
                      <input
                        id="selected-obj-name"
                        type="text"
                        value={selectedObj.name}
                        onChange={(e) =>
                          onRenameObject(selectedObj.id, e.target.value)
                        }
                        className="min-w-0 flex-1 max-w-[200px] bg-white dark:bg-[#191e29] border border-slate-200 dark:border-white/[0.08] rounded px-2 py-0.5 text-xs text-slate-900 dark:text-slate-200 focus:outline-none focus:border-cyan-600 dark:focus:border-cyan-400/60"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-1.5">
                      {(
                        [
                          ['position', 'Position', 1],
                          ['rotation', 'Rotation (°)', 5],
                          ['scale', 'Scale', 0.1],
                        ] as [keyof TransformSettings, string, number][]
                      ).map(([field, label, step]) => (
                        <div
                          key={field}
                          className="grid grid-cols-4 items-center gap-1.5"
                        >
                          <span className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                            {label}
                          </span>
                          {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                            <div key={axis} className="flex items-center gap-1">
                              <label
                                htmlFor={`tx-${field}-${axis}`}
                                className="text-[10px] font-mono text-slate-500"
                              >
                                {axis}
                              </label>
                              <input
                                id={`tx-${field}-${axis}`}
                                type="number"
                                step={step}
                                value={selectedObj.transform[field][idx as 0 | 1 | 2]}
                                onChange={(e) =>
                                  updateTransformAxis(
                                    field,
                                    idx as 0 | 1 | 2,
                                    parseFloat(e.target.value),
                                  )
                                }
                                className="w-full min-w-0 bg-white dark:bg-[#191e29] border border-slate-200 dark:border-white/[0.08] rounded px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-900 dark:text-slate-200"
                              />
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    Select an object to inspect or transform.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ARTWORK INFO & LAYERS TAB */}
          {activeTab === 'svg-info' && selectedObj && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              {/* 2D Artwork Preview + Metadata */}
              <div className="lg:col-span-4 flex items-start gap-3 bg-slate-50 dark:bg-[#131720] border border-slate-200 dark:border-white/[0.06] rounded-lg p-2.5">
                <div
                  className="w-20 h-20 rounded bg-white dark:bg-[#0c0f14] border border-slate-200 dark:border-white/10 p-1.5 flex items-center justify-center shrink-0 overflow-hidden"
                  aria-label="Original 2D artwork preview"
                >
                  <img
                    src={
                      selectedObj.imageAsset?.previewDataUrl ??
                      `data:image/svg+xml;utf8,${encodeURIComponent(
                        selectedObj.svgSource,
                      )}`
                    }
                    alt={`${selectedObj.name} 2D preview`}
                    className="max-w-full max-h-full object-contain"
                  />
                </div>
                <div className="space-y-1 text-[11px] min-w-0">
                  <p className="font-medium text-slate-900 dark:text-slate-200 truncate">
                    {selectedObj.fileName}
                  </p>
                  <p className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {selectedObj.imageAsset
                      ? `${selectedObj.imageAsset.width} × ${selectedObj.imageAsset.height} px`
                      : `${selectedObj.metadata.width} × ${selectedObj.metadata.height}`}
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    {selectedObj.imageAsset
                      ? `Full-Color Relief · ${selectedObj.imageAsset.holesCut} holes`
                      : `${selectedObj.metadata.shapeCount} shapes · ${selectedObj.metadata.holeCount} holes`}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowSvgSource((s) => !s)}
                    className="inline-flex items-center gap-1 text-cyan-700 hover:text-cyan-800 dark:text-cyan-300 dark:hover:text-cyan-200 cursor-pointer pt-0.5"
                  >
                    <Code2 className="w-3 h-3" />
                    <span>
                      {showSvgSource ? 'Show Diagnostics' : 'Inspect Texture & Relief'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Diagnostics & Shape Layers */}
              <div className="lg:col-span-8 space-y-2">
                {showSvgSource ? (
                  <div className="bg-slate-50 dark:bg-[#0b0d12] border border-slate-200 dark:border-white/[0.07] rounded-lg p-3 text-xs text-slate-700 dark:text-slate-300 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <span className="text-[10px] text-slate-500 block">
                        Pipeline
                      </span>
                      <span className="font-medium text-cyan-700 dark:text-cyan-300">
                        {selectedObj.imageAsset
                          ? 'Full-Color Textured 3D'
                          : 'Built-In 3D Starter'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">
                        Foreground Coverage
                      </span>
                      <span className="font-mono text-slate-900 dark:text-slate-100">
                        {selectedObj.imageAsset
                          ? `${selectedObj.imageAsset.foregroundPercent}%`
                          : '100%'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">
                        Surface Relief
                      </span>
                      <span className="font-mono text-slate-900 dark:text-slate-100">
                        {selectedObj.imageAsset
                          ? `${Math.round(selectedObj.imageAsset.reliefStrength * 100)}%`
                          : 'Flat Cap'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">
                        Interior Holes
                      </span>
                      <span className="font-mono text-slate-900 dark:text-slate-100">
                        {selectedObj.imageAsset
                          ? selectedObj.imageAsset.holesCut
                          : selectedObj.metadata.holeCount}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 block">
                        Processing Diagnostics
                      </span>
                      {selectedObj.metadata.diagnostics.length === 0 ? (
                        <p className="text-xs text-emerald-700 dark:text-emerald-300/90 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-500/25 rounded px-2.5 py-1.5">
                          Clean 3D silhouette &amp; UV relief ready.
                        </p>
                      ) : (
                        <div className="space-y-1 max-h-28 overflow-y-auto">
                          {selectedObj.metadata.diagnostics.map((diag, i) => (
                            <div
                              key={`${diag.code}-${i}`}
                              className="flex items-start gap-1.5 text-[11px] bg-slate-50 dark:bg-[#141822] border border-slate-200 dark:border-white/[0.07] rounded px-2 py-1.5"
                            >
                              {diag.severity === 'info' ? (
                                <Info className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0 mt-0.5" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              )}
                              <span className="text-slate-700 dark:text-slate-300 leading-snug">
                                {diag.message}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 block">
                        Extruded Parts ({selectedObj.metadata.shapes.length})
                      </span>
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {selectedObj.metadata.shapes.map((s) => (
                          <div
                            key={s.id}
                            className="flex items-center justify-between text-[11px] bg-slate-50 dark:bg-[#141822] border border-slate-200 dark:border-white/[0.06] rounded px-2 py-1"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-3 h-3 rounded-sm border border-slate-300 dark:border-white/20 shrink-0"
                                style={{ backgroundColor: s.color }}
                              />
                              <span className="text-slate-900 dark:text-slate-200 font-mono">
                                Mesh #{s.index + 1}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {selectedObj.imageAsset
                                  ? 'Full-Color Solid'
                                  : s.convertedFromStroke
                                    ? 'Ribbon→3D'
                                    : 'Extruded'}
                              </span>
                            </div>
                            <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
                              {s.holeCount} holes
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* GEOMETRY STATS TAB */}
          {activeTab === 'stats' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-white/[0.06] rounded-lg p-3">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  Total Vertices
                </span>
                <span className="text-base font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5 block">
                  {sceneStats.totalVertices.toLocaleString()}
                </span>
              </div>
              <div className="bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-white/[0.06] rounded-lg p-3">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  Total Triangles
                </span>
                <span className="text-base font-mono font-semibold tabular-nums text-cyan-700 dark:text-cyan-300 mt-0.5 block">
                  {sceneStats.totalTriangles.toLocaleString()}
                </span>
              </div>
              <div className="bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-white/[0.06] rounded-lg p-3">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  Bounding Box (W × H × D)
                </span>
                <span className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1 block">
                  {sceneStats.boundsSize[0]} × {sceneStats.boundsSize[1]} ×{' '}
                  {sceneStats.boundsSize[2]}
                </span>
              </div>
              <div className="bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-white/[0.06] rounded-lg p-3">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  Active Meshes · Renderer
                </span>
                <span className="text-sm font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200 mt-1 block">
                  {sceneStats.totalMeshes} meshes ·{' '}
                  {isSoftwareGl ? 'Software GL' : 'Hardware WebGL'}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
