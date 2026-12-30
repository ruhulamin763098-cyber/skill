import {
  AlertTriangle,
  Box,
  Compass,
  Expand,
  Eye,
  Grid,
  Maximize2,
  Minimize2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  BackgroundMode,
  CameraSettings,
  CameraViewPreset,
  StudioTheme,
  ViewportOptions,
} from '../types/studio';

interface ViewportCanvasProps {
  mountRef: React.RefObject<HTMLDivElement | null>;
  webglSupported: boolean;
  contextLost: boolean;
  theme: StudioTheme;
  backgroundMode: BackgroundMode;
  camera: CameraSettings;
  viewport: ViewportOptions;
  onCameraPreset: (preset: CameraViewPreset) => void;
  onFitView: () => void;
  onToggleProjection: () => void;
  onToggleViewportOption: (key: keyof ViewportOptions) => void;
  onCycleBackground: () => void;
  onDropSvgFiles: (files: FileList) => void;
  hasObjects: boolean;
}

const VIEW_BUTTONS: { id: CameraViewPreset; label: string }[] = [
  { id: 'home', label: '3D' },
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'top', label: 'Top' },
  { id: 'side', label: 'Side' },
];

export function ViewportCanvas({
  mountRef,
  webglSupported,
  contextLost,
  theme,
  backgroundMode,
  camera,
  viewport,
  onCameraPreset,
  onFitView,
  onToggleProjection,
  onToggleViewportOption,
  onCycleBackground,
  onDropSvgFiles,
  hasObjects,
}: ViewportCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleFullscreen = async () => {
    const el = wrapperRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial inside restricted iframes
    }
  };

  const checkerColor = theme === 'light' ? '#cbd5e1' : '#1a1f28';
  const checkerBase = theme === 'light' ? '#f8fafc' : '#11151c';

  const checkerboardBg =
    backgroundMode === 'transparent'
      ? {
          backgroundImage: `linear-gradient(45deg, ${checkerColor} 25%, transparent 25%), linear-gradient(-45deg, ${checkerColor} 25%, transparent 25%), linear-gradient(45deg, transparent 75%, ${checkerColor} 75%), linear-gradient(-45deg, transparent 75%, ${checkerColor} 75%)`,
          backgroundSize: '20px 20px',
          backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
          backgroundColor: checkerBase,
        }
      : undefined;

  return (
    <div
      ref={wrapperRef}
      style={checkerboardBg}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onDropSvgFiles(e.dataTransfer.files);
        }
      }}
      className="relative flex-1 min-w-0 min-h-0 bg-slate-100 dark:bg-[#0b0d11] overflow-hidden select-none"
    >
      {/* Dedicated WebGL Canvas Container */}
      {webglSupported ? (
        <div
          ref={mountRef}
          className="w-full h-full"
          aria-label="Interactive 3D Viewport"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center p-8 text-center">
          <div className="max-w-md bg-white dark:bg-[#141820] border border-red-500/30 rounded-xl p-6 space-y-3 shadow-lg">
            <AlertTriangle className="w-8 h-8 text-amber-500 dark:text-amber-400 mx-auto" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              WebGL Is Unavailable
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              SKILL ITBT requires WebGL to render 3D extruded models. Enable
              hardware acceleration or WebGL in your browser settings and
              reload.
            </p>
          </div>
        </div>
      )}

      {/* Context Lost Overlay */}
      {contextLost && (
        <div className="absolute inset-0 bg-slate-100/90 dark:bg-[#0b0d11]/90 flex items-center justify-center z-30 p-6">
          <div className="bg-white dark:bg-[#151922] border border-amber-500/40 rounded-xl p-5 max-w-sm text-center space-y-2 shadow-lg">
            <AlertTriangle className="w-7 h-7 text-amber-500 dark:text-amber-400 mx-auto" />
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              WebGL Rendering Context Paused
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Restoring GPU resources automatically. If this persists, reload
              the studio.
            </p>
          </div>
        </div>
      )}

      {/* Empty Scene Prompt */}
      {webglSupported && !hasObjects && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6">
          <div className="bg-white/95 dark:bg-[#12161f]/95 border border-slate-200 dark:border-white/10 rounded-xl px-6 py-5 text-center max-w-sm shadow-lg">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Drop a PNG or JPG image here to create 3D
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Or press Ctrl+V to paste an image, click Upload PNG / JPG, or
              choose a starter from Home.
            </p>
          </div>
        </div>
      )}

      {/* Drag & Drop Active Overlay */}
      {isDragging && (
        <div className="absolute inset-3 rounded-xl border-2 border-dashed border-cyan-600 dark:border-cyan-400 bg-white/90 dark:bg-[#0d141d]/90 flex flex-col items-center justify-center gap-2 z-30 pointer-events-none">
          <Upload className="w-9 h-9 text-cyan-600 dark:text-cyan-400" />
          <p className="font-display text-sm font-semibold text-cyan-800 dark:text-cyan-200">
            Drop PNG or JPG Image to Create 3D
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Auto-removes backgrounds, cuts holes, and builds smooth full-color 3D
          </p>
        </div>
      )}

      {/* Top-Right Compact Viewport Utility Controls */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5 bg-white/95 dark:bg-[#12151c]/95 border border-slate-200 dark:border-white/[0.09] rounded-lg p-1 shadow-lg backdrop-blur-sm">
        <button
          type="button"
          onClick={() => onToggleViewportOption('showGrid')}
          aria-label="Toggle Grid"
          aria-pressed={viewport.showGrid}
          title="Toggle Reference Grid"
          className={`p-1.5 rounded text-xs transition-colors cursor-pointer ${
            viewport.showGrid
              ? 'bg-cyan-50 text-cyan-700 dark:bg-[#212938] dark:text-cyan-300'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <Grid className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onToggleViewportOption('showAxes')}
          aria-label="Toggle World Axes"
          aria-pressed={viewport.showAxes}
          title="Toggle RGB World Axes"
          className={`p-1.5 rounded text-xs transition-colors cursor-pointer ${
            viewport.showAxes
              ? 'bg-cyan-50 text-cyan-700 dark:bg-[#212938] dark:text-cyan-300'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onToggleViewportOption('showBoundingBox')}
          aria-label="Toggle Bounding Box"
          aria-pressed={viewport.showBoundingBox}
          title="Toggle Selection Bounding Box"
          className={`p-1.5 rounded text-xs transition-colors cursor-pointer ${
            viewport.showBoundingBox
              ? 'bg-cyan-50 text-cyan-700 dark:bg-[#212938] dark:text-cyan-300'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <Box className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onToggleViewportOption('wireframe')}
          aria-label="Toggle Wireframe"
          aria-pressed={viewport.wireframe}
          title="Toggle Geometry Wireframe"
          className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
            viewport.wireframe
              ? 'bg-violet-50 text-violet-700 dark:bg-[#212938] dark:text-violet-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          Wire
        </button>
        <div className="w-px h-4 bg-slate-200 dark:bg-white/10" />
        <button
          type="button"
          onClick={onCycleBackground}
          aria-label="Cycle Background Mode"
          title="Cycle Studio Background (Dark / Light / Transparent)"
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Eye className="w-3.5 h-3.5" />
          <span className="hidden sm:inline capitalize">
            {backgroundMode.replace('-', ' ')}
          </span>
        </button>
        <button
          type="button"
          onClick={handleFullscreen}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Preview'}
          title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Preview'}
          className="p-1.5 rounded text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Bottom-Center Compact Camera Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 bg-white/95 dark:bg-[#12151c]/95 border border-slate-200 dark:border-white/[0.09] rounded-lg p-1 shadow-lg backdrop-blur-sm max-w-[95%]">
        {VIEW_BUTTONS.map((btn) => (
          <button
            key={btn.id}
            type="button"
            onClick={() => onCameraPreset(btn.id)}
            title={`Switch to ${btn.label} camera view`}
            className="px-2.5 py-1 rounded text-[11px] font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-[#1f2634] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {btn.label}
          </button>
        ))}

        <div className="w-px h-4 bg-slate-200 dark:bg-white/10 mx-0.5" />

        <button
          type="button"
          onClick={onToggleProjection}
          title="Switch between Perspective and Orthographic camera"
          className="px-2.5 py-1 rounded text-[11px] font-medium text-cyan-700 hover:bg-slate-100 dark:text-cyan-300 dark:hover:bg-[#1f2634] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          {camera.projection === 'perspective' ? 'Perspective' : 'Ortho'}
        </button>

        <button
          type="button"
          onClick={onFitView}
          aria-label="Fit Object to View"
          title="Fit Object to View"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-100 dark:text-slate-200 dark:hover:text-white dark:hover:bg-[#1f2634] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Expand className="w-3 h-3" />
          <span className="hidden sm:inline">Fit</span>
        </button>
      </div>
    </div>
  );
}
