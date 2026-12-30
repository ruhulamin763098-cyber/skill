import {
  FileJson,
  FolderOpen,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef } from 'react';
import { SVG_SAMPLES, type SvgSamplePreset } from '../data/samples';
import type {
  GeometryQuality,
  StudioPreferences,
  StudioProject,
  StudioTheme,
} from '../types/studio';

interface HomeModalProps {
  onClose: () => void;
  onSelectSample: (sample: SvgSamplePreset, replaceScene: boolean) => void;
  onUploadFiles: (files: FileList) => void;
  onNewBlankProject: () => void;
}

export function HomeModal({
  onClose,
  onSelectSample,
  onUploadFiles,
  onNewBlankProject,
}: HomeModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-modal-title"
      className="fixed inset-0 z-40 bg-slate-950/60 dark:bg-black/75 flex items-center justify-center p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-[#12161f] border border-slate-200 dark:border-white/[0.1] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 dark:border-white/15 flex items-center justify-center overflow-hidden p-0.5 shrink-0 shadow-xs">
              <img
                src="/WhatsApp_Image_2026-12-18_at_3.37.07_PM.jpeg"
                alt="SKILL ITBT"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <h2
                id="home-modal-title"
                className="font-display text-base font-bold text-slate-900 dark:text-white"
              >
                SKILL ITBT
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Transform PNG and JPG artwork into smooth, full-color 3D models —
                or pick a curated 3D starter.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Home dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={inputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.jfif,image/png,image/jpeg"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onUploadFiles(e.target.files);
                  e.target.value = '';
                  onClose();
                }
              }}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white dark:bg-cyan-400 dark:hover:bg-cyan-300 dark:text-slate-950 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Upload PNG / JPG</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onNewBlankProject();
                onClose();
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 dark:bg-[#1a202c] dark:hover:bg-[#232b3b] dark:text-slate-200 dark:border-white/10 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Empty Scene</span>
            </button>
          </div>

          {/* Sample Gallery */}
          <div className="space-y-2.5">
            <h3 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
              Built-In 3D Starters
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {SVG_SAMPLES.map((sample) => (
                <div
                  key={sample.id}
                  className="bg-slate-50 dark:bg-[#171c27] border border-slate-200 dark:border-white/[0.08] rounded-lg p-3 flex flex-col gap-2.5"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded bg-white dark:bg-[#0d1016] border border-slate-200 dark:border-white/10 p-1.5 flex items-center justify-center shrink-0">
                      <img
                        src={`data:image/svg+xml;utf8,${encodeURIComponent(
                          sample.svg,
                        )}`}
                        alt={sample.name}
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {sample.name}
                      </p>
                      <p className="text-[11px] text-cyan-700 dark:text-cyan-400">
                        {sample.category}
                      </p>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug flex-1">
                    {sample.description}
                  </p>
                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSample(sample, true);
                        onClose();
                      }}
                      className="flex-1 py-1.5 px-2 rounded text-[11px] font-medium bg-slate-200/80 hover:bg-slate-200 text-slate-900 dark:bg-[#222a38] dark:hover:bg-[#2b3547] dark:text-slate-100 cursor-pointer"
                    >
                      Open Starter
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSample(sample, false);
                        onClose();
                      }}
                      className="py-1.5 px-2.5 rounded text-[11px] font-medium bg-white hover:bg-cyan-50 text-cyan-700 border border-slate-200 dark:bg-[#131720] dark:hover:bg-[#1e2432] dark:text-cyan-300 dark:border-white/10 cursor-pointer"
                    >
                      + Add
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ProjectsModalProps {
  projects: StudioProject[];
  currentProjectId: string;
  onClose: () => void;
  onLoadProject: (project: StudioProject) => void;
  onDeleteProject: (id: string) => void;
  onSaveAsCopy: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
}

export function ProjectsModal({
  projects,
  currentProjectId,
  onClose,
  onLoadProject,
  onDeleteProject,
  onSaveAsCopy,
  onExportJson,
  onImportJson,
}: ProjectsModalProps) {
  const jsonInputRef = useRef<HTMLInputElement>(null);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="projects-modal-title"
      className="fixed inset-0 z-40 bg-slate-950/60 dark:bg-black/75 flex items-center justify-center p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#12161f] border border-slate-200 dark:border-white/[0.1] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-4">
          <div>
            <h2
              id="projects-modal-title"
              className="font-display text-base font-bold text-slate-900 dark:text-white"
            >
              Recent Projects & Configuration
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Saved locally in IndexedDB with artwork textures and 3D scene
              settings.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Recent Projects dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSaveAsCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-600 hover:bg-cyan-700 text-white dark:bg-cyan-400 dark:hover:bg-cyan-300 dark:text-slate-950 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Save As New Copy</span>
            </button>

            <button
              type="button"
              onClick={onExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 dark:bg-[#1a202c] dark:hover:bg-[#232b3b] dark:text-slate-200 dark:border-white/10 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>Export Project JSON</span>
            </button>

            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportJson(file);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 dark:bg-[#1a202c] dark:hover:bg-[#232b3b] dark:text-slate-200 dark:border-white/10 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Import Project JSON</span>
            </button>
          </div>

          <div className="space-y-2">
            {projects.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center bg-slate-50 dark:bg-[#161a24] rounded-lg border border-slate-200 dark:border-white/[0.06]">
                No saved projects in IndexedDB yet. Click Save Project in the
                toolbar to store your current scene.
              </p>
            ) : (
              projects.map((proj) => {
                const isCurrent = proj.id === currentProjectId;
                return (
                  <div
                    key={proj.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${
                      isCurrent
                        ? 'bg-cyan-50 border-cyan-600/35 dark:bg-[#1a2230] dark:border-cyan-500/40'
                        : 'bg-slate-50 border-slate-200 dark:bg-[#161a24] dark:border-white/[0.07]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {proj.name}
                        {isCurrent && (
                          <span className="text-cyan-700 dark:text-cyan-400 font-normal ml-2">
                            · Current
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums mt-0.5">
                        {proj.objects.length} object(s) · Updated{' '}
                        {new Date(proj.updatedAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onLoadProject(proj);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-medium bg-white hover:bg-slate-100 text-slate-900 border border-slate-200 dark:bg-[#222a38] dark:hover:bg-[#2d3749] dark:text-slate-100 dark:border-transparent cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Open</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(proj.id)}
                        aria-label={`Delete project ${proj.name}`}
                        className="p-1.5 rounded text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-white/[0.05] cursor-pointer"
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
      </div>
    </div>
  );
}

interface SettingsModalProps {
  preferences: StudioPreferences;
  isSoftwareGl: boolean;
  onClose: () => void;
  onUpdatePreferences: (patch: Partial<StudioPreferences>) => void;
}

export function SettingsModal({
  preferences,
  isSoftwareGl,
  onClose,
  onUpdatePreferences,
}: SettingsModalProps) {
  const activeTheme: StudioTheme = preferences.theme === 'light' ? 'light' : 'dark';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-40 bg-slate-950/60 dark:bg-black/75 flex items-center justify-center p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md bg-white dark:bg-[#12161f] border border-slate-200 dark:border-white/[0.1] rounded-xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-4">
          <h2
            id="settings-modal-title"
            className="font-display text-base font-bold text-slate-900 dark:text-white"
          >
            Studio Preferences
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
              Appearance Theme
            </span>
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-[#161a22] p-1 rounded-lg border border-slate-200 dark:border-white/[0.06]">
              <button
                type="button"
                onClick={() => onUpdatePreferences({ theme: 'dark' })}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeTheme === 'dark'
                    ? 'bg-white text-cyan-700 shadow-xs border border-cyan-600/30 dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Dark Mode</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdatePreferences({ theme: 'light' })}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  activeTheme === 'light'
                    ? 'bg-white text-cyan-700 shadow-xs border border-cyan-600/30 dark:bg-[#222a38] dark:text-cyan-300 dark:border-cyan-500/30'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Light Mode</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pref-quality"
              className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
            >
              Default Geometry Quality on Import
            </label>
            <select
              id="pref-quality"
              value={preferences.defaultQuality}
              onChange={(e) =>
                onUpdatePreferences({
                  defaultQuality: e.target.value as GeometryQuality,
                })
              }
              className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs text-slate-900 dark:text-slate-200"
            >
              <option value="fast">Fast Preview (Best for Detailed Artwork)</option>
              <option value="balanced">Balanced (Recommended)</option>
              <option value="high">High Quality (Maximum Smoothness)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pref-debounce"
              className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
            >
              Geometry Slider Debounce ({preferences.debounceMs} ms)
            </label>
            <input
              id="pref-debounce"
              type="range"
              min={0}
              max={200}
              step={10}
              value={preferences.debounceMs}
              onChange={(e) =>
                onUpdatePreferences({
                  debounceMs: parseInt(e.target.value, 10),
                })
              }
              className="studio-slider"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pref-max-kb"
              className="text-xs font-medium text-slate-700 dark:text-slate-300 block"
            >
              Large Import Warning Threshold (KB)
            </label>
            <input
              id="pref-max-kb"
              type="number"
              min={64}
              max={8192}
              step={64}
              value={preferences.maxImportKb}
              onChange={(e) =>
                onUpdatePreferences({
                  maxImportKb: Math.max(64, parseInt(e.target.value, 10) || 512),
                })
              }
              className="w-full bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-200"
            />
          </div>

          <div className="bg-slate-50 dark:bg-[#161a24] border border-slate-200 dark:border-white/[0.07] rounded-lg p-3 text-xs text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-medium text-slate-900 dark:text-slate-200">
              Rendering Pipeline
            </p>
            <p>
              Active WebGL mode:{' '}
              <span className="text-cyan-700 dark:text-cyan-300 font-mono">
                {isSoftwareGl ? 'Software WebGL (Paced)' : 'Hardware Accelerated'}
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
