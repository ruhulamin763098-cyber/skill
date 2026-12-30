import {
  ClipboardPaste,
  Download,
  Moon,
  Redo2,
  RotateCcw,
  Save,
  Sun,
  Undo2,
  Upload,
} from 'lucide-react';
import { useRef } from 'react';
import type { StudioTheme } from '../types/studio';

interface TopToolbarProps {
  projectName: string;
  onChangeProjectName: (name: string) => void;
  onUploadSvgFiles: (files: FileList) => void;
  onPasteFromClipboard: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onResetCamera: () => void;
  onSaveProject: () => void;
  onOpenExport: () => void;
  theme: StudioTheme;
  onToggleTheme: () => void;
  isSaving: boolean;
  isExporting: boolean;
}

export function TopToolbar({
  projectName,
  onChangeProjectName,
  onUploadSvgFiles,
  onPasteFromClipboard,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onResetCamera,
  onSaveProject,
  onOpenExport,
  theme,
  onToggleTheme,
  isSaving,
  isExporting,
}: TopToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDark = theme === 'dark';

  return (
    <header className="h-13 shrink-0 bg-white dark:bg-[#101319] border-b border-slate-200 dark:border-white/[0.08] px-3 sm:px-4 flex items-center justify-between gap-4 z-20 transition-colors">
      {/* Brand + Project Name */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 dark:border-white/15 flex items-center justify-center overflow-hidden p-0.5 shrink-0 shadow-xs">
            <img
              src="/WhatsApp_Image_2026-12-18_at_3.37.07_PM.jpeg"
              alt="SKILL ITBT"
              className="w-full h-full object-contain"
            />
          </div>
          <span className="font-display font-bold text-xs sm:text-sm tracking-[0.015em] text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
            SKILL ITBT
          </span>
        </div>

        <span
          className="hidden md:inline text-slate-300 dark:text-slate-600 select-none"
          aria-hidden="true"
        >
          /
        </span>

        <label htmlFor="studio-project-name" className="sr-only">
          Project name
        </label>
        <input
          id="studio-project-name"
          type="text"
          value={projectName}
          onChange={(e) => onChangeProjectName(e.target.value)}
          placeholder="Untitled 3D Vector"
          className="hidden sm:block w-44 md:w-52 bg-slate-100 dark:bg-[#171b23] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:border-cyan-600 dark:focus:border-cyan-400/60 transition-colors truncate"
        />
      </div>

      {/* Studio Quick Actions */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.jfif,image/png,image/jpeg"
          multiple
          className="hidden"
          aria-label="Upload PNG or JPG image"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onUploadSvgFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Upload or paste (Ctrl+V) a PNG or JPG image to extrude in 3D"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-600/30 dark:bg-[#1a202c] dark:hover:bg-[#232b3b] dark:text-cyan-300 dark:border-cyan-500/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Upload PNG / JPG</span>
        </button>

        <button
          type="button"
          onClick={onPasteFromClipboard}
          aria-label="Paste image from clipboard"
          title="Paste image from clipboard (Ctrl+V)"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 dark:bg-[#171b24] dark:hover:bg-[#222836] dark:text-slate-200 dark:border-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ClipboardPaste className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-300" />
          <span className="hidden md:inline">Paste</span>
        </button>

        <div className="hidden sm:flex items-center border border-slate-200 dark:border-white/[0.08] rounded-md bg-slate-100 dark:bg-[#141820] p-0.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded text-slate-600 hover:text-slate-900 hover:bg-white dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.06] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded text-slate-600 hover:text-slate-900 hover:bg-white dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.06] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          data-testid="theme-toggle-btn"
          aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-pressed={!isDark}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-200 dark:hover:text-white dark:bg-[#141820] dark:hover:bg-[#1e2430] dark:border-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isDark ? (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden md:inline">Light</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-indigo-600" />
              <span className="hidden md:inline">Dark</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onResetCamera}
          title="Reset Camera to Default Angle"
          className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-300 dark:hover:text-white dark:bg-[#141820] dark:hover:bg-[#1e2430] dark:border-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Camera</span>
        </button>

        <button
          type="button"
          onClick={onSaveProject}
          disabled={isSaving}
          title="Save Project to IndexedDB"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-200 dark:text-slate-200 dark:hover:text-white dark:bg-[#141820] dark:hover:bg-[#1e2430] dark:border-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          <span className="hidden sm:inline">
            {isSaving ? 'Saving...' : 'Save Project'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          disabled={isExporting}
          title="Open Export Center (PNG, GLB, STL)"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-cyan-600 hover:bg-cyan-700 text-white dark:bg-cyan-400 dark:hover:bg-cyan-300 dark:text-slate-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isExporting ? 'Exporting...' : 'Export'}</span>
        </button>
      </div>
    </header>
  );
}
