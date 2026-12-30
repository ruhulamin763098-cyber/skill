import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomPanel } from './components/BottomPanel';
import { LeftSidebar } from './components/LeftSidebar';
import {
  HomeModal,
  ProjectsModal,
  SettingsModal,
} from './components/ModalViews';
import {
  ImageCutModal,
  type AppliedCutImagePayload,
} from './components/ImageCutModal';
import { RightInspector } from './components/RightInspector';
import { ToastList } from './components/ToastList';
import { TopToolbar } from './components/TopToolbar';
import { ViewportCanvas } from './components/ViewportCanvas';
import { StudioEngine, isWebGLAvailable } from './core/studioEngine';
import {
  requestAi3dPrimitives,
  requestAiBrainCutSvg,
  requestAiPro3dReconstruct,
  requestAiSmoothSvg,
  requestSmartCutSvg,
  requestVectorSmoothCorners,
} from './core/cornerApiClient';
import { parseSvgToVectorEntries } from './core/svgImporter';
import {
  decodeImageFileForCutting,
  rasterizeSvgToPngBase64,
  type DecodedRasterImage,
} from './utils/browserRasterCut';
import { computeImageExtrusionProfile } from './utils/edgeRounding';
import {
  LIGHTING_PRESETS,
  MATERIAL_PRESETS,
  createDefaultBackground,
  createDefaultCamera,
  createDefaultColors,
  createDefaultExportSettings,
  createDefaultExtrusion,
  createDefaultLighting,
  createDefaultMaterial,
  createDefaultPreferences,
  createDefaultTransform,
  createDefaultViewport,
} from './data/presets';
import { SVG_SAMPLES, type SvgSamplePreset } from './data/samples';
import { formatByteSize, triggerBlobDownload } from './modules/exportManager';
import {
  type HistoryState,
  canRedo,
  canUndo,
  cloneSnapshot,
  createHistoryState,
  pushHistoryState,
  redoHistory,
  undoHistory,
} from './modules/historyManager';
import {
  deleteProjectFromDb,
  exportProjectConfigJson,
  listProjectsFromDb,
  loadPreferencesFromDb,
  loadProjectFromDb,
  parseImportedProjectJson,
  savePreferencesToDb,
  saveProjectToDb,
} from './modules/projectManager';
import type {
  Ai3dLayerSpec,
  Ai3dStylePreset,
  BackgroundMode,
  BackgroundSettings,
  BaseColorBlendSettings,
  CameraSettings,
  CameraViewPreset,
  ColorSettings,
  Element3dLayerSpec,
  ExportSettings,
  ExtrusionSettings,
  InspectorTab,
  LightingPresetId,
  LightingSettings,
  MaterialPresetId,
  MaterialSettings,
  Primitive3dSpec,
  ProjectSnapshot,
  SceneObjectData,
  SceneStats,
  ShapeOverrideSpec,
  StudioNavSection,
  StudioPreferences,
  StudioProject,
  StudioTheme,
  ToastMessage,
  TransformSettings,
  ViewportOptions,
} from './types/studio';
import {
  DEFAULT_COLOR_BLEND,
  blendDataUrlWithSettings,
  blendHexColors,
} from './utils/colorBlend';
import {
  dataUrlToBlob,
  extractDataImageUrlFromText,
  isLikelyImageFile,
  isTextEditableTarget,
  normalizePastedImageToFile,
  readImageFromAsyncClipboard,
} from './utils/clipboardImage';
import {
  deleteElementFromObject,
  isElementIdDeletable,
} from './utils/elementOps';
import {
  THEME_STORAGE_KEY,
  harmonizeBackgroundForTheme,
  normalizeStudioTheme,
  toggleStudioTheme,
} from './utils/themeUtils';
import {
  QUALITY_PRESET_SEGMENTS,
  clampExtrusionSettings,
  validateSvgFileSize,
} from './utils/validation';

const LAST_PROJECT_ID_KEY = 'ruhulpro_last_project_id';

function readInitialTheme(): StudioTheme {
  try {
    return normalizeStudioTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

function buildSceneObjectFromSvg(
  svgRaw: string,
  name: string,
  fileName: string,
  prefs: StudioPreferences,
  offsetIndex = 0,
): { object: SceneObjectData | null; error?: string } {
  const parsed = parseSvgToVectorEntries(svgRaw);
  if (!parsed.valid) {
    return { object: null, error: parsed.error ?? 'Invalid SVG vector file.' };
  }

  const extrusion = createDefaultExtrusion();
  extrusion.qualityPreset = prefs.defaultQuality;
  extrusion.curveSegments =
    QUALITY_PRESET_SEGMENTS[prefs.defaultQuality].curveSegments;
  extrusion.bevelSegments =
    QUALITY_PRESET_SEGMENTS[prefs.defaultQuality].bevelSegments;

  const firstColor = parsed.metadata.shapes[0]?.color ?? '#22d3ee';
  const transform = createDefaultTransform();
  if (offsetIndex > 0) {
    transform.position = [offsetIndex * 18, 0, offsetIndex * -4];
  }

  return {
    object: {
      id: `obj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      fileName,
      visible: true,
      svgSource: parsed.sanitizedSvg,
      extrusion,
      material: createDefaultMaterial(),
      colors: createDefaultColors(firstColor),
      transform,
      metadata: parsed.metadata,
    },
  };
}

function createInitialProject(prefs: StudioPreferences): StudioProject {
  const starter = SVG_SAMPLES[0];
  const built = buildSceneObjectFromSvg(
    starter.svg,
    starter.name,
    `${starter.id}.svg`,
    prefs,
    0,
  );
  const now = Date.now();
  const initialTheme = normalizeStudioTheme(prefs.theme);
  return {
    id: `proj-${now}`,
    name: 'Prism Crest Emblem 3D',
    createdAt: now,
    updatedAt: now,
    objects: built.object ? [built.object] : [],
    selectedObjectId: built.object?.id ?? null,
    lighting: createDefaultLighting(),
    background: harmonizeBackgroundForTheme(
      createDefaultBackground(),
      initialTheme,
    ),
    camera: createDefaultCamera(),
    viewport: createDefaultViewport(),
  };
}

export default function App() {
  const [preferences, setPreferences] = useState<StudioPreferences>(() => ({
    ...createDefaultPreferences(),
    theme: readInitialTheme(),
  }));
  const initialProject = useMemo(
    () =>
      createInitialProject({
        ...createDefaultPreferences(),
        theme: readInitialTheme(),
      }),
    [],
  );

  const activeTheme: StudioTheme = normalizeStudioTheme(preferences.theme);

  const [projectId, setProjectId] = useState(initialProject.id);
  const [projectName, setProjectName] = useState(initialProject.name);
  const [createdAt, setCreatedAt] = useState(initialProject.createdAt);

  const [history, setHistory] = useState<HistoryState>(() =>
    createHistoryState({
      objects: initialProject.objects,
      selectedObjectId: initialProject.selectedObjectId,
      lighting: initialProject.lighting,
      background: initialProject.background,
      camera: initialProject.camera,
      viewport: initialProject.viewport,
    }),
  );

  const scene = history.present;
  const selectedObject = useMemo(
    () =>
      scene.objects.find((o) => o.id === scene.selectedObjectId) ??
      scene.objects[0] ??
      null,
    [scene.objects, scene.selectedObjectId],
  );

  // Navigation & UI state
  const [activeNav, setActiveNav] = useState<StudioNavSection>('svg-to-3d');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('geometry');
  const [selectedElementId, setSelectedElementId] = useState<string>('base-body');
  const [partPickedInViewport, setPartPickedInViewport] = useState(false);
  const [blendedAssetUrls, setBlendedAssetUrls] = useState<
    Record<
      string,
      {
        key: string;
        textureDataUrl: string;
        sideTextureDataUrl?: string;
        dominantEdgeColor?: string;
      }
    >
  >({});
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState<
    'home' | 'projects' | 'settings' | null
  >(null);
  const [savedProjects, setSavedProjects] = useState<StudioProject[]>([]);
  const [exportSettings, setExportSettings] = useState<ExportSettings>(() =>
    createDefaultExportSettings(),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isApiSmoothing, setIsApiSmoothing] = useState(false);
  const [pendingCutImage, setPendingCutImage] =
    useState<DecodedRasterImage | null>(null);
  const [lastExportSummary, setLastExportSummary] = useState<string | null>(
    null,
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // WebGL & Engine refs
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StudioEngine | null>(null);
  const [webglSupported] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [isSoftwareGl, setIsSoftwareGl] = useState(false);
  const [sceneStats, setSceneStats] = useState<SceneStats>({
    totalVertices: 0,
    totalTriangles: 0,
    totalMeshes: 0,
    boundsSize: [0, 0, 0],
    objectStats: {},
  });

  const pushToast = useCallback(
    (
      type: ToastMessage['type'],
      title: string,
      description?: string,
    ) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-1), { id, type, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const commitSnapshot = useCallback(
    (updater: (prev: ProjectSnapshot) => ProjectSnapshot) => {
      setHistory((prev) => {
        const next = updater(cloneSnapshot(prev.present));
        return pushHistoryState(prev, next);
      });
    },
    [],
  );

  const selectObjectDirect = useCallback((id: string | null) => {
    setHistory((prev) => ({
      ...prev,
      present: { ...prev.present, selectedObjectId: id },
    }));
  }, []);

  // Mount Three.js StudioEngine once
  useEffect(() => {
    if (!webglSupported || !mountRef.current) return;
    const container = mountRef.current;

    const engine = new StudioEngine(container, {
      onContextLost: (lost) => setContextLost(lost),
      onSelectObject: (id, elementId) => {
        selectObjectDirect(id);
        if (elementId) {
          setSelectedElementId(elementId);
          setPartPickedInViewport(elementId !== 'base-body');
        } else {
          setPartPickedInViewport(false);
        }
      },
    });
    engineRef.current = engine;
    setIsSoftwareGl(engine.isSoftwareGl);

    const resizeObserver = new ResizeObserver(() => {
      engine.resize();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
  }, [webglSupported, selectObjectDirect]);

  // Apply dark/light class to <html> and persist fast-boot theme key
  useEffect(() => {
    document.documentElement.classList.toggle('dark', activeTheme === 'dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
    } catch {
      // Ignore storage denial in restricted frames
    }
  }, [activeTheme]);

  // Load saved preferences and restore last IndexedDB project on startup
  useEffect(() => {
    let mounted = true;
    (async () => {
      const loadedPrefs = await loadPreferencesFromDb();
      if (!mounted) return;
      let storedTheme: StudioTheme | null = null;
      try {
        const raw = localStorage.getItem(THEME_STORAGE_KEY);
        if (raw === 'light' || raw === 'dark') storedTheme = raw;
      } catch {
        // Ignore storage errors
      }
      setPreferences({
        ...loadedPrefs,
        theme: storedTheme ?? normalizeStudioTheme(loadedPrefs.theme),
      });

      try {
        const lastId = localStorage.getItem(LAST_PROJECT_ID_KEY);
        if (lastId) {
          const restored = await loadProjectFromDb(lastId);
          if (mounted && restored && restored.objects.length > 0) {
            setProjectId(restored.id);
            setProjectName(restored.name);
            setCreatedAt(restored.createdAt);
            setHistory(
              createHistoryState({
                objects: restored.objects,
                selectedObjectId: restored.selectedObjectId,
                lighting: restored.lighting,
                background: restored.background,
                camera: restored.camera,
                viewport: restored.viewport,
              }),
            );
          }
        }
      } catch {
        // Ignore IndexedDB unavailability in restricted contexts
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // Reset selectedElementId safely when active object changes
  useEffect(() => {
    if (!selectedObject) return;
    if (selectedObject.imageAsset) {
      const validIds = new Set([
        'base-body',
        ...(selectedObject.elementLayers?.map((l) => l.id) ?? []),
      ]);
      if (!validIds.has(selectedElementId)) {
        setSelectedElementId('base-body');
      }
    } else if (selectedObject.primitives && selectedObject.primitives.length > 0) {
      const validIds = new Set(selectedObject.primitives.map((p) => p.id));
      if (!validIds.has(selectedElementId)) {
        setSelectedElementId(selectedObject.primitives[0].id);
      }
    } else if (selectedObject.aiLayers && selectedObject.aiLayers.length > 0) {
      const validIds = new Set(selectedObject.aiLayers.map((l) => l.id));
      if (!validIds.has(selectedElementId)) {
        setSelectedElementId(selectedObject.aiLayers[0].id);
      }
    } else if (selectedObject.metadata.shapes.length > 0) {
      const remaining = selectedObject.metadata.shapes.filter(
        (s) => !selectedObject.shapeOverrides?.[s.index]?.deleted,
      );
      const validIds = new Set(remaining.map((s) => `shape-${s.index}`));
      if (!validIds.has(selectedElementId) && remaining.length > 0) {
        setSelectedElementId(`shape-${remaining[0].index}`);
      }
    }
  }, [selectedObject, selectedElementId]);

  // Highlight the selected 3D sub-part in the viewport when editing or clicked directly
  useEffect(() => {
    engineRef.current?.setSelectedElement(
      selectedObject?.id ?? null,
      selectedElementId,
      inspectorTab === 'edit' || partPickedInViewport,
    );
  }, [selectedObject?.id, selectedElementId, inspectorTab, partPickedInViewport]);

  // Compute non-destructive blended textures for image-backed 3D objects
  useEffect(() => {
    let cancelled = false;
    const targets = scene.objects.filter(
      (obj) => obj.imageAsset && obj.colorBlend?.enabled,
    );
    if (targets.length === 0) return;

    const makeKey = (obj: SceneObjectData) => {
      const b = { ...DEFAULT_COLOR_BLEND, ...obj.colorBlend };
      return `${obj.imageAsset!.textureDataUrl.length}|${b.mode}|${b.strength.toFixed(3)}|${b.useGradient ? 1 : 0}|${b.colorA}|${b.colorB}|${Math.round(b.angle)}|${Math.round(b.hueShift)}|${b.saturation.toFixed(2)}|${b.brightness.toFixed(2)}`;
    };

    for (const obj of targets) {
      const key = makeKey(obj);
      if (blendedAssetUrls[obj.id]?.key === key) continue;
      const blend: BaseColorBlendSettings = {
        ...DEFAULT_COLOR_BLEND,
        ...obj.colorBlend,
        enabled: true,
      };
      const frontSrc = obj.imageAsset!.textureDataUrl;
      const sideSrc = obj.imageAsset!.sideTextureDataUrl;
      const baseEdge = obj.imageAsset!.dominantEdgeColor;
      const blendedEdge = baseEdge
        ? blendHexColors(
            baseEdge,
            blend.colorA,
            blend.mode,
            Math.min(1, blend.strength),
          )
        : undefined;

      Promise.all([
        blendDataUrlWithSettings(frontSrc, blend, 768),
        sideSrc
          ? blendDataUrlWithSettings(sideSrc, blend, 512)
          : Promise.resolve(undefined),
      ]).then(([frontOut, sideOut]) => {
        if (cancelled) return;
        setBlendedAssetUrls((prev) => ({
          ...prev,
          [obj.id]: {
            key,
            textureDataUrl: frontOut,
            sideTextureDataUrl: sideOut,
            dominantEdgeColor: blendedEdge,
          },
        }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, [scene.objects, blendedAssetUrls]);

  // Build display objects substituting blended texture URLs without mutating originals
  const renderObjects = useMemo(() => {
    return scene.objects.map((obj) => {
      if (!obj.imageAsset || !obj.colorBlend?.enabled) return obj;
      const entry = blendedAssetUrls[obj.id];
      if (!entry) return obj;
      return {
        ...obj,
        imageAsset: {
          ...obj.imageAsset,
          textureDataUrl: entry.textureDataUrl,
          sideTextureDataUrl:
            entry.sideTextureDataUrl ?? obj.imageAsset.sideTextureDataUrl,
          dominantEdgeColor:
            entry.dominantEdgeColor ?? obj.imageAsset.dominantEdgeColor,
        },
      };
    });
  }, [scene.objects, blendedAssetUrls]);

  // Sync objects & wireframe to StudioEngine
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const stats = engine.syncObjects(
      renderObjects,
      scene.selectedObjectId,
      scene.viewport.wireframe,
    );
    setSceneStats(stats);
  }, [renderObjects, scene.selectedObjectId, scene.viewport.wireframe]);

  // Sync lighting, background, camera, and viewport options
  useEffect(() => {
    engineRef.current?.applyLighting(scene.lighting);
  }, [scene.lighting]);

  useEffect(() => {
    engineRef.current?.applyBackground(scene.background);
  }, [scene.background]);

  useEffect(() => {
    engineRef.current?.applyCameraSettings(scene.camera);
  }, [scene.camera]);

  useEffect(() => {
    engineRef.current?.applyViewportOptions(scene.viewport);
  }, [scene.viewport]);

  // Track recent custom colors
  const rememberColor = useCallback((hex: string) => {
    const norm = hex.toLowerCase();
    setPreferences((prev) => {
      const filtered = prev.recentColors.filter((c) => c.toLowerCase() !== norm);
      const next = { ...prev, recentColors: [norm, ...filtered].slice(0, 10) };
      savePreferencesToDb(next).catch(() => {});
      return next;
    });
  }, []);

  // Strict PNG / JPG Upload Handler
  const handleUploadSvgFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files);

      for (let i = 0; i < fileArray.length; i++) {
        const file = fileArray[i];
        const lowerName = file.name.toLowerCase();
        const isPngOrJpg =
          /\.(png|jpe?g|jfif)$/i.test(lowerName) ||
          file.type === 'image/png' ||
          file.type === 'image/jpeg';

        if (!isPngOrJpg) {
          pushToast(
            'error',
            `Only PNG and JPG images are supported.`,
            `"${file.name}" was skipped. Please upload a .png or .jpg/.jpeg image.`,
          );
          continue;
        }

        const sizeCheck = validateSvgFileSize(
          file.size,
          preferences.maxImportKb,
        );
        if (!sizeCheck.ok) {
          pushToast('error', `Cannot import ${file.name}`, sizeCheck.error);
          continue;
        }

        try {
          const decoded = await decodeImageFileForCutting(file);
          setPendingCutImage(decoded);
          setModalOpen(null);
          break;
        } catch (err) {
          pushToast(
            'error',
            `Cannot decode ${file.name}`,
            err instanceof Error ? err.message : 'Unsupported image format.',
          );
        }
      }
    },
    [preferences.maxImportKb, pushToast],
  );

  // Sample Starter Handler
  const handleSelectSample = useCallback(
    (sample: SvgSamplePreset, replaceScene: boolean) => {
      const built = buildSceneObjectFromSvg(
        sample.svg,
        sample.name,
        `${sample.id}.svg`,
        preferences,
        replaceScene ? 0 : scene.objects.length,
      );
      if (!built.object) {
        pushToast('error', 'Failed to load sample SVG', built.error);
        return;
      }

      commitSnapshot((prev) => ({
        ...prev,
        objects: replaceScene
          ? [built.object!]
          : [...prev.objects, built.object!],
        selectedObjectId: built.object!.id,
      }));
      if (replaceScene) {
        setProjectName(`${sample.name} 3D`);
      }
      setActiveNav('svg-to-3d');
      setInspectorTab('geometry');
      pushToast('success', `Loaded ${sample.name}`);
      window.setTimeout(() => {
        engineRef.current?.fitObjectToView(false);
      }, 50);
    },
    [commitSnapshot, preferences, pushToast, scene.objects.length],
  );

  // Project Save / Load
  const buildCurrentProjectObject = useCallback(
    (overrideId?: string, overrideName?: string): StudioProject => ({
      id: overrideId ?? projectId,
      name: overrideName ?? (projectName.trim() || 'Untitled 3D Vector'),
      createdAt,
      updatedAt: Date.now(),
      objects: cloneSnapshot(scene).objects,
      selectedObjectId: scene.selectedObjectId,
      lighting: cloneSnapshot(scene).lighting,
      background: cloneSnapshot(scene).background,
      camera: cloneSnapshot(scene).camera,
      viewport: cloneSnapshot(scene).viewport,
    }),
    [createdAt, projectId, projectName, scene],
  );

  const handleSaveProject = useCallback(async () => {
    setIsSaving(true);
    try {
      const proj = buildCurrentProjectObject();
      await saveProjectToDb(proj);
      localStorage.setItem(LAST_PROJECT_ID_KEY, proj.id);
      const list = await listProjectsFromDb();
      setSavedProjects(list);
      pushToast(
        'success',
        'Project Saved',
        `"${proj.name}" stored locally in IndexedDB.`,
      );
    } catch (err) {
      pushToast(
        'error',
        'Save Failed',
        err instanceof Error ? err.message : 'IndexedDB error.',
      );
    } finally {
      setIsSaving(false);
    }
  }, [buildCurrentProjectObject, pushToast]);

  const handleSaveAsCopy = useCallback(async () => {
    const newId = `proj-${Date.now()}`;
    const copyName = `${projectName.trim() || 'Project'} Copy`;
    const proj = buildCurrentProjectObject(newId, copyName);
    try {
      await saveProjectToDb(proj);
      setProjectId(newId);
      setProjectName(copyName);
      localStorage.setItem(LAST_PROJECT_ID_KEY, newId);
      setSavedProjects(await listProjectsFromDb());
      pushToast('success', 'Saved New Project Copy', copyName);
    } catch {
      pushToast('error', 'Failed to save project copy');
    }
  }, [buildCurrentProjectObject, projectName, pushToast]);

  const handleLoadProject = useCallback(
    (proj: StudioProject) => {
      setProjectId(proj.id);
      setProjectName(proj.name);
      setCreatedAt(proj.createdAt);
      localStorage.setItem(LAST_PROJECT_ID_KEY, proj.id);
      setHistory(
        createHistoryState({
          objects: proj.objects,
          selectedObjectId: proj.selectedObjectId,
          lighting: proj.lighting,
          background: proj.background,
          camera: proj.camera,
          viewport: proj.viewport,
        }),
      );
      pushToast('success', 'Project Opened', proj.name);
      window.setTimeout(() => engineRef.current?.fitObjectToView(false), 60);
    },
    [pushToast],
  );

  // Undo / Redo + Keyboard shortcuts
  const handleUndo = useCallback(() => {
    setHistory((prev) => undoHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => redoHistory(prev));
  }, []);

  const handleDeleteElement = useCallback(
    (elementId: string) => {
      if (!selectedObject) return;
      const outcome = deleteElementFromObject(selectedObject, elementId);
      if (!outcome.ok) {
        if (outcome.reason === 'not-deletable') {
          pushToast(
            'info',
            'Select a sub-part to remove',
            'Use the trash icon in Objects to delete the whole 3D model.',
          );
        } else if (outcome.reason === 'last-part') {
          pushToast(
            'info',
            'Cannot remove last part',
            'Use the trash icon in Objects to delete the whole 3D model.',
          );
        }
        return;
      }

      const { object: nextObj, deletedName, nextElementId } = outcome.result;
      commitSnapshot((prev) => ({
        ...prev,
        objects: prev.objects.map((o) => (o.id === nextObj.id ? nextObj : o)),
      }));
      if (nextElementId) {
        setSelectedElementId(nextElementId);
        if (nextElementId === 'base-body') {
          setPartPickedInViewport(false);
        }
      } else {
        setPartPickedInViewport(false);
      }
      pushToast('info', `Removed ${deletedName}`, 'Press Ctrl+Z to undo.');
    },
    [commitSnapshot, pushToast, selectedObject],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveProject();
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !modalOpen &&
        !pendingCutImage &&
        selectedObject &&
        (inspectorTab === 'edit' || partPickedInViewport)
      ) {
        e.preventDefault();
        if (
          selectedElementId === 'base-body' ||
          !isElementIdDeletable(selectedObject, selectedElementId)
        ) {
          if (inspectorTab === 'edit') {
            handleDeleteElement(selectedElementId);
          }
          return;
        }
        handleDeleteElement(selectedElementId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleDeleteElement,
    handleRedo,
    handleSaveProject,
    handleUndo,
    inspectorTab,
    modalOpen,
    partPickedInViewport,
    pendingCutImage,
    selectedElementId,
    selectedObject,
  ]);

  const handlePasteFromClipboard = useCallback(async () => {
    const res = await readImageFromAsyncClipboard();
    if (res.ok) {
      pushToast(
        'info',
        'Image pasted from clipboard',
        `Opening "${res.file.name}" in Smooth 3D Cutter.`,
      );
      await handleUploadSvgFiles([res.file]);
      return;
    }

    if (res.reason === 'denied') {
      pushToast(
        'info',
        'Clipboard access blocked',
        'Click the canvas and press Ctrl+V, or use Upload PNG / JPG.',
      );
    } else if (res.reason === 'unsupported') {
      pushToast(
        'info',
        'Use Ctrl+V to paste',
        'Click the canvas and press Ctrl+V, or use Upload PNG / JPG.',
      );
    } else {
      pushToast(
        'info',
        'No image found in clipboard',
        'Right-click an image and choose "Copy image", or take a screenshot first.',
      );
    }
  }, [handleUploadSvgFiles, pushToast]);

  // Global Ctrl+V / Cmd+V clipboard image paste -> open directly in 3D cutter modal
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as (HTMLElement & { type?: string }) | null;
      // Only let real text inputs consume paste; sliders, checkboxes & color pickers must allow image paste
      if (isTextEditableTarget(target)) return;

      const clipboard = e.clipboardData;
      const rawImages: File[] = [];

      if (clipboard?.items && clipboard.items.length > 0) {
        for (let i = 0; i < clipboard.items.length; i++) {
          const item = clipboard.items[i];
          if (item.kind === 'file') {
            const file = item.getAsFile();
            if (file && isLikelyImageFile(file)) {
              rawImages.push(file);
            }
          }
        }
      }
      if (rawImages.length === 0 && clipboard?.files && clipboard.files.length > 0) {
        for (let i = 0; i < clipboard.files.length; i++) {
          const file = clipboard.files[i];
          if (isLikelyImageFile(file)) {
            rawImages.push(file);
          }
        }
      }

      // Some browsers/apps place copied images inside text/html (<img src="data:image/...">) or text/plain data URIs
      let htmlDataUrl: string | null = null;
      if (rawImages.length === 0 && clipboard) {
        htmlDataUrl =
          extractDataImageUrlFromText(clipboard.getData('text/html')) ??
          extractDataImageUrlFromText(clipboard.getData('text/plain'));
      }

      let readyFile: File | null = null;
      if (rawImages.length > 0) {
        e.preventDefault();
        readyFile = await normalizePastedImageToFile(
          rawImages[0],
          rawImages[0].name,
        );
      } else if (htmlDataUrl) {
        e.preventDefault();
        const blob = dataUrlToBlob(htmlDataUrl);
        if (blob) {
          readyFile = await normalizePastedImageToFile(blob);
        }
      } else {
        // Fallback for embedded iframes / Chromium quirks where e.clipboardData lacks image items
        const asyncRes = await readImageFromAsyncClipboard();
        if (asyncRes.ok) {
          e.preventDefault();
          readyFile = asyncRes.file;
        } else {
          // Only notify when user pasted a non-empty non-image clipboard outside text fields
          const hasText = Boolean(
            clipboard?.getData('text/plain')?.trim() ||
              clipboard?.getData('text/html')?.trim(),
          );
          if (hasText) {
            pushToast(
              'info',
              'No image found in clipboard',
              'Copy an image (not its link or text), or click Upload PNG / JPG.',
            );
          }
          return;
        }
      }

      if (!readyFile) {
        pushToast(
          'error',
          'Cannot paste image',
          'Could not decode clipboard image. Please copy a PNG/JPG image or use Upload PNG / JPG.',
        );
        return;
      }

      pushToast(
        'info',
        'Image pasted from clipboard',
        `Opening "${readyFile.name}" in Smooth 3D Cutter.`,
      );
      await handleUploadSvgFiles([readyFile]);
    };

    // Capture phase ensures nested viewport/panel widgets don't swallow Ctrl+V
    document.addEventListener('paste', onPaste, true);
    return () => document.removeEventListener('paste', onPaste, true);
  }, [handleUploadSvgFiles, pushToast]);

  // Object mutation helpers
  const updateSelectedObject = useCallback(
    (updater: (obj: SceneObjectData) => SceneObjectData) => {
      if (!selectedObject) return;
      commitSnapshot((prev) => ({
        ...prev,
        objects: prev.objects.map((o) =>
          o.id === selectedObject.id ? updater(o) : o,
        ),
      }));
    },
    [commitSnapshot, selectedObject],
  );

  const handleUpdateExtrusion = useCallback(
    (patch: Partial<ExtrusionSettings>) => {
      updateSelectedObject((obj) => ({
        ...obj,
        extrusion: clampExtrusionSettings({ ...obj.extrusion, ...patch }),
      }));
    },
    [updateSelectedObject],
  );

  const handleUpdateIconStyle = useCallback(
    (iconStyle: 'soft-3d' | 'flat-blend' | 'sculpted' | 'segmented-3d') => {
      updateSelectedObject((obj) => {
        if (!obj.imageAsset) return obj;
        const nextRelief =
          iconStyle === 'sculpted'
            ? Math.max(0.7, obj.imageAsset.reliefStrength || 0.8)
            : iconStyle === 'soft-3d'
              ? Math.max(0.65, obj.imageAsset.reliefStrength || 0.8)
              : 0;
        const nextExtrusion =
          iconStyle === 'flat-blend'
            ? clampExtrusionSettings({
                ...obj.extrusion,
                depth: Math.max(obj.extrusion.depth, 14.0),
                bevelEnabled: true,
                bevelSize: Math.max(0.65, Math.min(obj.extrusion.bevelSize, 1.8)),
                bevelThickness: Math.max(
                  1.25,
                  Math.min(obj.extrusion.bevelThickness, 2.8),
                ),
                bevelSegments: Math.max(obj.extrusion.bevelSegments, 12),
              })
            : iconStyle === 'segmented-3d'
              ? clampExtrusionSettings({
                  ...obj.extrusion,
                  depth: Math.max(obj.extrusion.depth, 13.0),
                  bevelEnabled: true,
                  bevelSize: Math.max(0.85, Math.min(obj.extrusion.bevelSize, 2.0)),
                  bevelThickness: Math.max(
                    1.6,
                    Math.min(obj.extrusion.bevelThickness, 2.9),
                  ),
                  bevelSegments: Math.max(obj.extrusion.bevelSegments, 12),
                })
              : iconStyle === 'sculpted'
                ? clampExtrusionSettings({
                    ...obj.extrusion,
                    depth: Math.max(obj.extrusion.depth, 12.5),
                    bevelEnabled: true,
                    bevelSize: Math.max(
                      0.68,
                      Math.min(obj.extrusion.bevelSize, 1.9),
                    ),
                    bevelThickness: Math.max(
                      1.4,
                      Math.min(obj.extrusion.bevelThickness, 2.8),
                    ),
                    bevelSegments: Math.max(obj.extrusion.bevelSegments, 12),
                  })
                : clampExtrusionSettings({
                    ...obj.extrusion,
                    depth: Math.max(obj.extrusion.depth, 11.0),
                    bevelEnabled: true,
                    bevelSize: Math.max(
                      0.68,
                      Math.min(obj.extrusion.bevelSize, 2.1),
                    ),
                    bevelThickness: Math.max(obj.extrusion.bevelThickness, 2.4),
                    bevelSegments: Math.max(obj.extrusion.bevelSegments, 12),
                  });
        return {
          ...obj,
          extrusion: nextExtrusion,
          imageAsset: {
            ...obj.imageAsset,
            iconStyle,
            reliefStrength: nextRelief,
          },
        };
      });
    },
    [updateSelectedObject],
  );

  const handleUpdateReliefDepth = useCallback(
    (relief01: number) => {
      updateSelectedObject((obj) =>
        obj.imageAsset
          ? {
              ...obj,
              imageAsset: {
                ...obj.imageAsset,
                reliefStrength: Math.max(0, Math.min(1, relief01)),
              },
            }
          : obj,
      );
    },
    [updateSelectedObject],
  );

  const handleUpdateElementRelief = useCallback(
    (patch: { enabled?: boolean; depthScale?: number }) => {
      updateSelectedObject((obj) => ({
        ...obj,
        elementReliefEnabled:
          patch.enabled !== undefined ? patch.enabled : obj.elementReliefEnabled,
        elementDepthScale:
          patch.depthScale !== undefined
            ? Math.max(0.4, Math.min(2.0, patch.depthScale))
            : obj.elementDepthScale,
      }));
    },
    [updateSelectedObject],
  );

  const handleUpdateSegmentedOptions = useCallback(
    (patch: {
      segmentedFinish?: 'cushion' | 'rounded' | 'crisp';
      segmentedBaseStyle?: 'white-ring' | 'dark-groove' | 'none';
    }) => {
      updateSelectedObject((obj) =>
        obj.imageAsset
          ? {
              ...obj,
              imageAsset: {
                ...obj.imageAsset,
                ...patch,
              },
            }
          : obj,
      );
    },
    [updateSelectedObject],
  );

  const handleResetObjectToDefault = useCallback(() => {
    updateSelectedObject((obj) => ({
      ...obj,
      colorBlend: undefined,
      shapeOverrides: undefined,
      elementLayers: obj.elementLayers?.map((l) => ({
        ...l,
        color: l.originalColor ?? l.color,
        visible: true,
        gradientEnabled: false,
        blendMode: 'normal',
        blendStrength: 1,
      })),
      extrusion: createDefaultExtrusion(),
      material: createDefaultMaterial(),
      colors: obj.imageAsset
        ? {
            ...createDefaultColors('#ffffff'),
            useOriginalSvgColors: true,
            useIndependentBackColor: false,
            useIndependentSideColor: false,
            useIndependentBevelColor: false,
          }
        : createDefaultColors(obj.metadata.shapes[0]?.color ?? '#22d3ee'),
      transform: createDefaultTransform(),
    }));
    pushToast('info', 'Reset Selected Object to Defaults');
  }, [pushToast, updateSelectedObject]);

  // Per-element Edit & Blend Tool handlers
  const handleUpdateColorBlend = useCallback(
    (patch: Partial<BaseColorBlendSettings>) => {
      if (patch.colorA) rememberColor(patch.colorA);
      if (patch.colorB) rememberColor(patch.colorB);
      updateSelectedObject((obj) => ({
        ...obj,
        colorBlend: {
          ...DEFAULT_COLOR_BLEND,
          ...obj.colorBlend,
          ...patch,
        },
      }));
    },
    [rememberColor, updateSelectedObject],
  );

  const handleResetColorBlend = useCallback(() => {
    updateSelectedObject((obj) => ({
      ...obj,
      colorBlend: undefined,
    }));
    pushToast('info', 'Reset Base Blend');
  }, [pushToast, updateSelectedObject]);

  const handleUpdateElementLayer = useCallback(
    (layerId: string, patch: Partial<Element3dLayerSpec>) => {
      if (patch.color) rememberColor(patch.color);
      if (patch.gradientEndColor) rememberColor(patch.gradientEndColor);
      updateSelectedObject((obj) => ({
        ...obj,
        elementLayers: obj.elementLayers?.map((layer) =>
          layer.id === layerId
            ? {
                ...layer,
                originalColor: layer.originalColor ?? layer.color,
                ...patch,
              }
            : layer,
        ),
      }));
    },
    [rememberColor, updateSelectedObject],
  );

  const handleResetElementLayer = useCallback(
    (layerId: string) => {
      updateSelectedObject((obj) => ({
        ...obj,
        elementLayers: obj.elementLayers?.map((layer) =>
          layer.id === layerId
            ? {
                ...layer,
                color: layer.originalColor ?? layer.color,
                visible: true,
                gradientEnabled: false,
                blendMode: 'normal',
                blendStrength: 1,
                zOffset: 0,
              }
            : layer,
        ),
      }));
    },
    [updateSelectedObject],
  );

  const handleUpdatePrimitive = useCallback(
    (primId: string, patch: Partial<Primitive3dSpec>) => {
      if (patch.color) rememberColor(patch.color);
      if (patch.gradientEnd) rememberColor(patch.gradientEnd);
      updateSelectedObject((obj) => ({
        ...obj,
        primitives: obj.primitives?.map((prim) =>
          prim.id === primId
            ? {
                ...prim,
                originalColor: prim.originalColor ?? prim.color,
                ...patch,
              }
            : prim,
        ),
      }));
    },
    [rememberColor, updateSelectedObject],
  );

  const handleResetPrimitive = useCallback(
    (primId: string) => {
      updateSelectedObject((obj) => ({
        ...obj,
        primitives: obj.primitives?.map((prim) =>
          prim.id === primId
            ? {
                ...prim,
                color: prim.originalColor ?? prim.color,
                visible: true,
                gradientEnabled: false,
                gradientEnd: undefined,
                blendMode: 'normal',
                blendStrength: 1,
              }
            : prim,
        ),
      }));
    },
    [updateSelectedObject],
  );

  const handleUpdateAiLayer = useCallback(
    (layerId: string, patch: Partial<Ai3dLayerSpec>) => {
      if (patch.fill) rememberColor(patch.fill);
      if (patch.gradientEnd) rememberColor(patch.gradientEnd);
      updateSelectedObject((obj) => ({
        ...obj,
        aiLayers: obj.aiLayers?.map((layer) =>
          layer.id === layerId
            ? {
                ...layer,
                originalFill: layer.originalFill ?? layer.fill,
                ...patch,
              }
            : layer,
        ),
      }));
    },
    [rememberColor, updateSelectedObject],
  );

  const handleResetAiLayer = useCallback(
    (layerId: string) => {
      updateSelectedObject((obj) => ({
        ...obj,
        aiLayers: obj.aiLayers?.map((layer) =>
          layer.id === layerId
            ? {
                ...layer,
                fill: layer.originalFill ?? layer.fill,
                visible: true,
                gradientEnabled: false,
                blendMode: 'normal',
                blendStrength: 1,
              }
            : layer,
        ),
      }));
    },
    [updateSelectedObject],
  );

  const handleUpdateShapeOverride = useCallback(
    (shapeIndex: number, patch: Partial<ShapeOverrideSpec>) => {
      if (patch.color) rememberColor(patch.color);
      if (patch.gradientEndColor) rememberColor(patch.gradientEndColor);
      updateSelectedObject((obj) => {
        const nextOverrides = { ...(obj.shapeOverrides ?? {}) };
        nextOverrides[shapeIndex] = {
          ...(nextOverrides[shapeIndex] ?? {}),
          ...patch,
        };
        return {
          ...obj,
          shapeOverrides: nextOverrides,
        };
      });
    },
    [rememberColor, updateSelectedObject],
  );

  const handleResetShapeOverride = useCallback(
    (shapeIndex: number) => {
      updateSelectedObject((obj) => {
        const nextOverrides = { ...(obj.shapeOverrides ?? {}) };
        delete nextOverrides[shapeIndex];
        return {
          ...obj,
          shapeOverrides:
            Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
        };
      });
    },
    [updateSelectedObject],
  );

  const handleResetAllEdits = useCallback(() => {
    updateSelectedObject((obj) => ({
      ...obj,
      colorBlend: undefined,
      shapeOverrides: undefined,
      elementLayers: obj.elementLayers?.map((l) => ({
        ...l,
        color: l.originalColor ?? l.color,
        visible: true,
        gradientEnabled: false,
        blendMode: 'normal',
        blendStrength: 1,
        zOffset: 0,
      })),
      primitives: obj.primitives?.map((p) => ({
        ...p,
        color: p.originalColor ?? p.color,
        visible: true,
        gradientEnabled: false,
        blendMode: 'normal',
        blendStrength: 1,
      })),
      aiLayers: obj.aiLayers?.map((l) => ({
        ...l,
        fill: l.originalFill ?? l.fill,
        visible: true,
        gradientEnabled: false,
        blendMode: 'normal',
        blendStrength: 1,
      })),
    }));
    pushToast('info', 'Reset All Element Edits');
  }, [pushToast, updateSelectedObject]);

  const handleApiSmoothCorners = useCallback(async () => {
    if (!selectedObject || isApiSmoothing) return;
    setIsApiSmoothing(true);
    try {
      const smoothness = Math.max(25, selectedObject.extrusion.cornerSmoothness ?? 65);
      const { smoothedSvg, stats } = await requestVectorSmoothCorners(
        selectedObject.svgSource,
        smoothness,
      );
      const parsed = parseSvgToVectorEntries(smoothedSvg);
      if (!parsed.valid) {
        throw new Error(parsed.error ?? 'Smoothed SVG produced no valid shapes.');
      }
      updateSelectedObject((obj) => ({
        ...obj,
        svgSource: parsed.sanitizedSvg,
        metadata: parsed.metadata,
        extrusion: clampExtrusionSettings({
          ...obj.extrusion,
          cornerSmoothness: Math.max(obj.extrusion.cornerSmoothness ?? 55, 60),
        }),
      }));
      pushToast(
        'success',
        'Corners Smoothed via API',
        `Rebuilt ${stats.subpathsSmoothed} contour(s) with smooth cubic Bezier curves.`,
      );
    } catch (err) {
      pushToast(
        'error',
        'Corner Smoothing API Failed',
        err instanceof Error ? err.message : 'Unable to smooth SVG corners.',
      );
    } finally {
      setIsApiSmoothing(false);
    }
  }, [isApiSmoothing, pushToast, selectedObject, updateSelectedObject]);

  const handleApiAiSmoothCorners = useCallback(async () => {
    if (!selectedObject || isApiSmoothing) return;
    setIsApiSmoothing(true);
    try {
      const smoothness = Math.max(30, selectedObject.extrusion.cornerSmoothness ?? 65);
      const { smoothedSvg, notes } = await requestAiSmoothSvg(
        selectedObject.svgSource,
        smoothness,
      );
      const parsed = parseSvgToVectorEntries(smoothedSvg);
      if (!parsed.valid) {
        throw new Error(parsed.error ?? 'AI output contained no valid vector shapes.');
      }
      updateSelectedObject((obj) => ({
        ...obj,
        svgSource: parsed.sanitizedSvg,
        metadata: parsed.metadata,
      }));
      pushToast('success', 'AI Corner Smoothing Applied', notes);
    } catch (err) {
      pushToast(
        'error',
        'AI Smooth API Unavailable',
        err instanceof Error ? err.message : 'Unable to refine SVG with AI API.',
      );
    } finally {
      setIsApiSmoothing(false);
    }
  }, [isApiSmoothing, pushToast, selectedObject, updateSelectedObject]);

  const handleApplyCutImage = useCallback(
    (payload: AppliedCutImagePayload) => {
      const shouldReplaceInitialStarter =
        scene.objects.length === 1 &&
        scene.objects[0].fileName === 'ruhul-emblem.svg' &&
        !scene.objects[0].imageAsset;

      const built = buildSceneObjectFromSvg(
        payload.svgSource,
        payload.name,
        payload.fileName,
        preferences,
        shouldReplaceInitialStarter ? 0 : scene.objects.length,
      );
      if (!built.object) {
        pushToast(
          'error',
          '3D Cutout Failed',
          built.error ?? 'Cutout preview produced no valid silhouette.',
        );
        return;
      }

      const hasPrimitives = Boolean(payload.primitives && payload.primitives.length > 0);
      const hasAiPro3d = !hasPrimitives && Boolean(payload.aiLayers && payload.aiLayers.length > 0);
      built.object.primitives = hasPrimitives ? payload.primitives : undefined;
      built.object.imageAsset = hasPrimitives || hasAiPro3d ? undefined : payload.imageAsset;
      built.object.aiLayers = hasAiPro3d ? payload.aiLayers : undefined;
      built.object.aiStylePreset =
        hasPrimitives || hasAiPro3d
          ? (payload.aiStylePreset ?? 'pro-glossy')
          : undefined;
      built.object.aiNotes =
        hasPrimitives || hasAiPro3d ? payload.aiNotes : undefined;
      built.object.elementLayers =
        payload.elementLayers && payload.elementLayers.length > 0
          ? payload.elementLayers
          : undefined;
      built.object.elementReliefEnabled = payload.elementReliefEnabled ?? true;
      built.object.elementDepthScale = payload.elementDepthScale ?? 1.0;

      const activeStyle = payload.imageAsset?.iconStyle ?? 'flat-blend';
      const isFlatBlend =
        Boolean(payload.imageAsset) && activeStyle === 'flat-blend';
      const isSegmented =
        Boolean(payload.imageAsset) && activeStyle === 'segmented-3d';
      const isSoft3d =
        Boolean(payload.imageAsset) && activeStyle === 'soft-3d';
      const imageProfile = payload.imageAsset
        ? computeImageExtrusionProfile({
            iconStyle: activeStyle,
            solidDepth: payload.solidDepth,
            contourSmoothness: payload.contourSmoothness ?? 64,
            edgeRoundness: payload.edgeRoundness,
          })
        : null;
      built.object.extrusion = clampExtrusionSettings({
        ...built.object.extrusion,
        depth: hasPrimitives || hasAiPro3d
          ? 8.5
          : imageProfile
            ? imageProfile.depth
            : 8.5,
        bevelEnabled: true,
        bevelSize: hasPrimitives || hasAiPro3d
          ? 1.45
          : imageProfile
            ? imageProfile.bevelSize
            : 1.45,
        bevelThickness: hasPrimitives || hasAiPro3d
          ? 1.75
          : imageProfile
            ? imageProfile.bevelThickness
            : 1.75,
        bevelSegments: imageProfile ? imageProfile.bevelSegments : 10,
        curveSegments: 32,
        cornerSmoothness: hasPrimitives || hasAiPro3d
          ? 68
          : imageProfile
            ? imageProfile.cornerSmoothness
            : 68,
      });
      if (hasPrimitives || hasAiPro3d || payload.imageAsset) {
        built.object.colors = {
          ...createDefaultColors('#ffffff'),
          useOriginalSvgColors: true,
          useIndependentBackColor: false,
          useIndependentSideColor: false,
          useIndependentBevelColor: false,
        };
        built.object.material = hasPrimitives || hasAiPro3d
          ? {
              ...built.object.material,
              presetId:
                payload.aiStylePreset === 'metallic'
                  ? 'metallic-silver'
                  : payload.aiStylePreset === 'soft-clay'
                    ? 'matte-plastic'
                    : 'glossy-plastic',
              metalness: payload.aiStylePreset === 'metallic' ? 0.86 : 0.08,
              roughness:
                payload.aiStylePreset === 'soft-clay'
                  ? 0.68
                  : payload.aiStylePreset === 'metallic'
                    ? 0.22
                    : 0.28,
              clearcoat: payload.aiStylePreset === 'soft-clay' ? 0.08 : 0.62,
              clearcoatRoughness: 0.22,
            }
          : {
              ...built.object.material,
              metalness: 0.02,
              roughness: isFlatBlend ? 0.34 : isSoft3d ? 0.40 : 0.38,
              clearcoat: isFlatBlend ? 0.26 : isSoft3d ? 0.22 : 0.2,
              clearcoatRoughness: isFlatBlend ? 0.24 : isSoft3d ? 0.28 : 0.3,
            };
      }

      commitSnapshot((prev) => ({
        ...prev,
        objects: shouldReplaceInitialStarter
          ? [built.object!]
          : [...prev.objects, built.object!],
        selectedObjectId: built.object!.id,
      }));
      if (shouldReplaceInitialStarter) {
        setProjectName(`${payload.name} 3D`);
      }
      setPendingCutImage(null);
      setInspectorTab('geometry');
      setActiveNav('svg-to-3d');
      pushToast(
        'success',
        hasPrimitives
          ? `Built Original 3D ${payload.name}`
          : hasAiPro3d
            ? `Created Pro 3D ${payload.name}`
            : isSegmented
              ? `Created Segmented 3D ${payload.name}`
              : isFlatBlend
                ? `Created Solid 3D ${payload.name}`
                : isSoft3d
                  ? `Created Pillow 3D ${payload.name}`
                  : `Created Relief 3D ${payload.name}`,
        hasPrimitives
          ? payload.aiNotes ??
              `Assembled ${payload.primitives!.length} real volumetric 3D elements.`
          : hasAiPro3d
            ? payload.aiNotes ??
                `Straightened ${payload.aiLayers!.length} multi-layer 3D parts with Gemini AI.`
            : payload.imageAsset
              ? isSegmented
                ? `Built ${payload.elementLayers?.length ?? 0} full-depth rounded 3D parts separated by clean grooves.`
                : isFlatBlend
                  ? 'Strong solid 3D extrusion with crisp beveled edges, flat distortion-free face, and solid back.'
                  : isSoft3d
                    ? 'Smooth pillowed 3D depth with crisp artwork and rounded color-blended edges.'
                    : 'Raised rims and recessed details on straight solid 3D walls.'
              : 'Clean local cutout extruded into smooth 3D.',
      );
      window.setTimeout(() => {
        engineRef.current?.fitObjectToView(false);
      }, 60);
    },
    [commitSnapshot, preferences, pushToast, scene.objects],
  );

  const handleApiSmartCutBackground = useCallback(async () => {
    if (!selectedObject || isApiSmoothing) return;
    setIsApiSmoothing(true);
    try {
      const { cutSvg, stats } = await requestSmartCutSvg(selectedObject.svgSource);
      const parsed = parseSvgToVectorEntries(cutSvg);
      if (!parsed.valid) {
        throw new Error(parsed.error ?? 'No foreground shapes remained after cutting.');
      }
      updateSelectedObject((obj) => ({
        ...obj,
        svgSource: parsed.sanitizedSvg,
        metadata: parsed.metadata,
        primitives: undefined,
        aiLayers: undefined,
      }));
      const removed = stats.backgroundLayersRemoved + stats.microShardsRemoved;
      pushToast(
        removed > 0 ? 'success' : 'info',
        removed > 0
          ? 'Smart Cut Removed Background & Shards'
          : 'No Background Plate Detected',
        removed > 0
          ? `Stripped ${stats.backgroundLayersRemoved} backdrop layer(s) and ${stats.microShardsRemoved} confetti shard(s).`
          : 'Try AI Brain Cut to cleanly reconstruct complex raster-traced SVGs.',
      );
      window.setTimeout(() => {
        engineRef.current?.fitObjectToView(false);
      }, 60);
    } catch (err) {
      pushToast(
        'error',
        'Smart Cut API Failed',
        err instanceof Error ? err.message : 'Unable to cut SVG background.',
      );
    } finally {
      setIsApiSmoothing(false);
    }
  }, [isApiSmoothing, pushToast, selectedObject, updateSelectedObject]);

  const handleApiAiBrainCut = useCallback(async () => {
    if (!selectedObject || isApiSmoothing) return;
    setIsApiSmoothing(true);
    try {
      const sourceUrl = selectedObject.imageAsset?.sourceDataUrl;
      const imageBase64 =
        sourceUrl && sourceUrl.includes(',')
          ? sourceUrl.split(',')[1]
          : await rasterizeSvgToPngBase64(selectedObject.svgSource, 512);
      const { cutSvg, notes } = await requestAiBrainCutSvg({
        imageBase64,
        mimeType: 'image/png',
        svgSource: selectedObject.svgSource,
        layerMode: 'color-layers',
      });
      const parsed = parseSvgToVectorEntries(cutSvg);
      if (!parsed.valid) {
        throw new Error(parsed.error ?? 'AI Brain Cut produced no valid foreground shapes.');
      }
      updateSelectedObject((obj) => ({
        ...obj,
        svgSource: parsed.sanitizedSvg,
        metadata: parsed.metadata,
        imageAsset: undefined,
        primitives: undefined,
        aiLayers: undefined,
      }));
      pushToast('success', 'AI Brain Cut Applied', notes);
      window.setTimeout(() => {
        engineRef.current?.fitObjectToView(false);
      }, 60);
    } catch (err) {
      pushToast(
        'error',
        'AI Brain Cut API Unavailable',
        err instanceof Error ? err.message : 'Unable to run AI Brain Cut.',
      );
    } finally {
      setIsApiSmoothing(false);
    }
  }, [isApiSmoothing, pushToast, selectedObject, updateSelectedObject]);

  const handleApiAiPro3dReconstruct = useCallback(
    async (stylePreset: Ai3dStylePreset) => {
      if (!selectedObject || isApiSmoothing) return;
      setIsApiSmoothing(true);
      try {
        const sourceUrl = selectedObject.imageAsset?.sourceDataUrl;
        const imageBase64 =
          sourceUrl && sourceUrl.includes(',')
            ? sourceUrl.split(',')[1]
            : await rasterizeSvgToPngBase64(selectedObject.svgSource, 512);
        const res = await requestAiPro3dReconstruct({
          imageBase64,
          mimeType: 'image/png',
          svgSource: selectedObject.svgSource,
          stylePreset,
        });
        const parsed = parseSvgToVectorEntries(res.combinedSvg);
        if (!parsed.valid) {
          throw new Error(
            parsed.error ?? 'Gemini AI Pro 3D returned no valid shapes.',
          );
        }
        updateSelectedObject((obj) => ({
          ...obj,
          svgSource: parsed.sanitizedSvg,
          metadata: parsed.metadata,
          imageAsset: undefined,
          primitives: undefined,
          aiLayers: res.layers,
          aiStylePreset: res.stylePreset,
          aiNotes: res.notes,
          extrusion: clampExtrusionSettings({
            ...obj.extrusion,
            depth: 8.5,
            bevelEnabled: true,
            bevelSize: 1.15,
            bevelThickness: 1.35,
            bevelSegments: 12,
            cornerSmoothness: 60,
          }),
          colors: {
            ...createDefaultColors('#ffffff'),
            useOriginalSvgColors: true,
            useIndependentBackColor: false,
            useIndependentSideColor: false,
            useIndependentBevelColor: false,
          },
          material: {
            ...obj.material,
            presetId:
              res.stylePreset === 'metallic'
                ? 'metallic-silver'
                : res.stylePreset === 'soft-clay'
                  ? 'matte-plastic'
                  : 'glossy-plastic',
            metalness: res.stylePreset === 'metallic' ? 0.86 : 0.08,
            roughness:
              res.stylePreset === 'soft-clay'
                ? 0.68
                : res.stylePreset === 'metallic'
                  ? 0.22
                  : 0.28,
            clearcoat: res.stylePreset === 'soft-clay' ? 0.08 : 0.62,
            clearcoatRoughness: 0.22,
          },
        }));
        pushToast(
          'success',
          `Gemini AI Pro 3D (${res.layers.length} Layers)`,
          res.notes,
        );
        window.setTimeout(() => {
          engineRef.current?.fitObjectToView(false);
        }, 60);
      } catch (err) {
        pushToast(
          'error',
          'Gemini AI Pro 3D Unavailable',
          err instanceof Error
            ? err.message
            : 'Unable to run Gemini AI Pro 3D reconstruction.',
        );
      } finally {
        setIsApiSmoothing(false);
      }
    },
    [isApiSmoothing, pushToast, selectedObject, updateSelectedObject],
  );

  const handleApiAi3dPrimitives = useCallback(
    async (
      stylePreset: Ai3dStylePreset,
      prompt?: string,
      qualityMode: 'pro' | 'fast' = 'fast',
    ) => {
      if (!selectedObject || isApiSmoothing) return;
      setIsApiSmoothing(true);
      try {
        const sourceUrl = selectedObject.imageAsset?.sourceDataUrl;
        const imageBase64 =
          sourceUrl && sourceUrl.includes(',')
            ? sourceUrl.split(',')[1]
            : await rasterizeSvgToPngBase64(selectedObject.svgSource, 512);
        const res = await requestAi3dPrimitives({
          imageBase64,
          mimeType: 'image/png',
          svgSource: selectedObject.svgSource,
          stylePreset,
          prompt,
          qualityMode,
        });
        const parsed = parseSvgToVectorEntries(res.thumbnailSvg);
        updateSelectedObject((obj) => ({
          ...obj,
          svgSource: parsed.valid ? parsed.sanitizedSvg : obj.svgSource,
          metadata: parsed.valid ? parsed.metadata : obj.metadata,
          imageAsset: undefined,
          aiLayers: undefined,
          primitives: res.primitives,
          aiStylePreset: res.stylePreset,
          aiNotes: res.notes,
          name: prompt ? res.title : obj.name,
          colors: {
            ...createDefaultColors('#ffffff'),
            useOriginalSvgColors: true,
            useIndependentBackColor: false,
            useIndependentSideColor: false,
            useIndependentBevelColor: false,
          },
          material: {
            ...obj.material,
            presetId:
              res.stylePreset === 'metallic'
                ? 'metallic-silver'
                : res.stylePreset === 'soft-clay'
                  ? 'matte-plastic'
                  : 'glossy-plastic',
            metalness: res.stylePreset === 'metallic' ? 0.86 : 0.08,
            roughness:
              res.stylePreset === 'soft-clay'
                ? 0.68
                : res.stylePreset === 'metallic'
                  ? 0.22
                  : 0.28,
            clearcoat: res.stylePreset === 'soft-clay' ? 0.08 : 0.62,
            clearcoatRoughness: 0.22,
          },
        }));
        pushToast(
          'success',
          `Original 3D Elements (${res.primitives.length} Parts)`,
          res.notes,
        );
        window.setTimeout(() => {
          engineRef.current?.fitObjectToView(false);
        }, 60);
      } catch (err) {
        pushToast(
          'error',
          'Original 3D Elements Unavailable',
          err instanceof Error
            ? err.message
            : 'Unable to build Original 3D Elements.',
        );
      } finally {
        setIsApiSmoothing(false);
      }
    },
    [isApiSmoothing, pushToast, selectedObject, updateSelectedObject],
  );

  const handleApplyMaterialPreset = useCallback(
    (presetId: MaterialPresetId) => {
      const found = MATERIAL_PRESETS.find((p) => p.id === presetId);
      if (!found) return;
      updateSelectedObject((obj) => {
        const nextColors = { ...obj.colors };
        if (found.suggestedFrontColor) {
          nextColors.frontColor = found.suggestedFrontColor;
          nextColors.useOriginalSvgColors = false;
        }
        if (found.suggestedSideColor) {
          nextColors.sideColor = found.suggestedSideColor;
          nextColors.useIndependentSideColor = true;
        }
        return {
          ...obj,
          material: { ...found.settings },
          colors: nextColors,
        };
      });
    },
    [updateSelectedObject],
  );

  const handleUpdateMaterial = useCallback(
    (patch: Partial<MaterialSettings>) => {
      updateSelectedObject((obj) => ({
        ...obj,
        material: { ...obj.material, ...patch },
      }));
    },
    [updateSelectedObject],
  );

  const handleUpdateColors = useCallback(
    (patch: Partial<ColorSettings>) => {
      if (patch.frontColor) rememberColor(patch.frontColor);
      if (patch.sideColor) rememberColor(patch.sideColor);
      if (patch.backColor) rememberColor(patch.backColor);
      if (patch.bevelColor) rememberColor(patch.bevelColor);
      updateSelectedObject((obj) => ({
        ...obj,
        colors: { ...obj.colors, ...patch },
      }));
    },
    [rememberColor, updateSelectedObject],
  );

  const handleApplyLightingPreset = useCallback(
    (presetId: LightingPresetId) => {
      const found = LIGHTING_PRESETS.find((p) => p.id === presetId);
      if (!found) return;
      commitSnapshot((prev) => ({
        ...prev,
        lighting: structuredClone(found.settings),
      }));
    },
    [commitSnapshot],
  );

  const handleUpdateLighting = useCallback(
    (patch: Partial<LightingSettings>) => {
      commitSnapshot((prev) => ({
        ...prev,
        lighting: { ...prev.lighting, ...patch },
      }));
    },
    [commitSnapshot],
  );

  const handleUpdateBackground = useCallback(
    (patch: Partial<BackgroundSettings>) => {
      commitSnapshot((prev) => ({
        ...prev,
        background: { ...prev.background, ...patch },
      }));
    },
    [commitSnapshot],
  );

  const handleUpdateCamera = useCallback(
    (patch: Partial<CameraSettings>) => {
      commitSnapshot((prev) => ({
        ...prev,
        camera: { ...prev.camera, ...patch },
      }));
    },
    [commitSnapshot],
  );

  const handleToggleViewportOption = useCallback(
    (key: keyof ViewportOptions) => {
      commitSnapshot((prev) => ({
        ...prev,
        viewport: { ...prev.viewport, [key]: !prev.viewport[key] },
      }));
    },
    [commitSnapshot],
  );

  const handleSetTheme = useCallback((nextTheme: StudioTheme) => {
    setPreferences((prev) => {
      const next = { ...prev, theme: nextTheme };
      savePreferencesToDb(next).catch(() => {});
      return next;
    });
    setHistory((prev) => {
      const nextBg = harmonizeBackgroundForTheme(
        prev.present.background,
        nextTheme,
      );
      if (nextBg === prev.present.background) return prev;
      return {
        ...prev,
        present: {
          ...prev.present,
          background: nextBg,
        },
      };
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    handleSetTheme(toggleStudioTheme(activeTheme));
  }, [activeTheme, handleSetTheme]);

  const handleCycleBackground = useCallback(() => {
    const order: BackgroundMode[] = [
      activeTheme === 'light' ? 'light-gray' : 'dark-gray',
      'pure-white',
      'transparent',
    ];
    const idx = order.indexOf(scene.background.mode);
    const nextMode = order[(idx + 1) % order.length];
    handleUpdateBackground({ mode: nextMode });
  }, [activeTheme, handleUpdateBackground, scene.background.mode]);

  // Execute Real Export (PNG / GLB / STL)
  const handleExecuteExport = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) {
      pushToast('error', 'Export Unavailable', '3D renderer is not initialized.');
      return;
    }

    setIsExporting(true);
    setLastExportSummary(null);

    try {
      let blob: Blob;
      let ext: string;

      if (exportSettings.format === 'png') {
        const srcObj =
          scene.objects.find((o) => o.id === scene.selectedObjectId) ??
          scene.objects.find((o) => o.visible) ??
          null;
        const sourceWidth =
          srcObj?.imageAsset?.width ?? srcObj?.metadata.width ?? undefined;
        const sourceHeight =
          srcObj?.imageAsset?.height ?? srcObj?.metadata.height ?? undefined;
        blob = await engine.renderPngBlob({
          resolution: exportSettings.resolution,
          pngBackground: exportSettings.pngBackground,
          customColor: exportSettings.pngCustomColor,
          scope: exportSettings.scope,
          selectedObjectId: scene.selectedObjectId,
          highQuality10to20Mb: exportSettings.highQuality10to20Mb ?? true,
          artboardPreset: exportSettings.artboardPreset ?? 'resolution',
          sourceWidth,
          sourceHeight,
          pngDpi: exportSettings.pngDpi ?? 72,
          includeShadow: exportSettings.includeShadow ?? false,
          shadowIntensity: exportSettings.shadowIntensity ?? 0.35,
          shadowMode: exportSettings.shadowMode ?? 'both',
        });
        ext = 'png';
      } else if (exportSettings.format === 'glb') {
        blob = await engine.exportGlbBlob(
          exportSettings.scope,
          scene.selectedObjectId,
          {
            includeShadow: exportSettings.includeShadow ?? false,
            shadowIntensity: exportSettings.shadowIntensity ?? 0.35,
          },
        );
        ext = 'glb';
      } else {
        blob = engine.exportStlBlob(
          exportSettings.scope,
          scene.selectedObjectId,
          exportSettings.binaryStl,
        );
        ext = 'stl';
      }

      const result = triggerBlobDownload(blob, exportSettings.fileName, ext);
      const summary = `Downloaded ${result.fileName} (${formatByteSize(result.bytes)})`;
      setLastExportSummary(summary);
      pushToast('success', 'Export Complete', summary);
    } catch (err) {
      pushToast(
        'error',
        'Export Failed',
        err instanceof Error ? err.message : 'Unable to generate file.',
      );
    } finally {
      setIsExporting(false);
    }
  }, [exportSettings, pushToast, scene.selectedObjectId]);

  // Sidebar navigation synchronization
  const handleSelectNavSection = useCallback(
    async (section: StudioNavSection) => {
      setActiveNav(section);
      switch (section) {
        case 'home':
          setModalOpen('home');
          break;
        case 'svg-to-3d':
          setModalOpen(null);
          setInspectorTab('geometry');
          setMobileInspectorOpen(true);
          break;
        case 'material':
          setModalOpen(null);
          setInspectorTab('material');
          setMobileInspectorOpen(true);
          break;
        case 'lighting':
          setModalOpen(null);
          setInspectorTab('lighting');
          setMobileInspectorOpen(true);
          break;
        case 'scene':
          setModalOpen(null);
          setInspectorTab('camera');
          setMobileInspectorOpen(true);
          break;
        case 'export':
          setModalOpen(null);
          setInspectorTab('export');
          setMobileInspectorOpen(true);
          break;
        case 'projects':
          try {
            setSavedProjects(await listProjectsFromDb());
          } catch {
            setSavedProjects([]);
          }
          setModalOpen('projects');
          break;
        case 'settings':
          setModalOpen('settings');
          break;
      }
    },
    [],
  );

  return (
    <div
      data-state={scene.objects.length > 0 ? 'ready' : 'empty'}
      data-theme={activeTheme}
      className="h-screen w-screen flex flex-col bg-slate-100 text-slate-900 dark:bg-[#0b0d11] dark:text-slate-100 overflow-hidden transition-colors"
    >
      <TopToolbar
        projectName={projectName}
        onChangeProjectName={setProjectName}
        onUploadSvgFiles={handleUploadSvgFiles}
        onPasteFromClipboard={handlePasteFromClipboard}
        canUndo={canUndo(history)}
        canRedo={canRedo(history)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onResetCamera={() => engineRef.current?.setCameraPreset('home')}
        onSaveProject={handleSaveProject}
        onOpenExport={() => {
          setActiveNav('export');
          setInspectorTab('export');
          setMobileInspectorOpen(true);
          setModalOpen(null);
        }}
        theme={activeTheme}
        onToggleTheme={handleToggleTheme}
        isSaving={isSaving}
        isExporting={isExporting}
      />

      {/* Main Studio Body */}
      <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
        <LeftSidebar
          activeSection={activeNav}
          onSelectSection={handleSelectNavSection}
        />

        {/* Center Workspace: Viewport + Bottom Panel */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <ViewportCanvas
            mountRef={mountRef}
            webglSupported={webglSupported}
            contextLost={contextLost}
            theme={activeTheme}
            backgroundMode={scene.background.mode}
            camera={scene.camera}
            viewport={scene.viewport}
            onCameraPreset={(preset: CameraViewPreset) =>
              engineRef.current?.setCameraPreset(preset)
            }
            onFitView={() => engineRef.current?.fitObjectToView(false)}
            onToggleProjection={() =>
              handleUpdateCamera({
                projection:
                  scene.camera.projection === 'perspective'
                    ? 'orthographic'
                    : 'perspective',
              })
            }
            onToggleViewportOption={handleToggleViewportOption}
            onCycleBackground={handleCycleBackground}
            onDropSvgFiles={handleUploadSvgFiles}
            hasObjects={scene.objects.length > 0}
          />

          <BottomPanel
            objects={scene.objects}
            selectedObjectId={selectedObject?.id ?? null}
            sceneStats={sceneStats}
            isSoftwareGl={isSoftwareGl}
            onSelectObject={(id) => {
              selectObjectDirect(id);
              setPartPickedInViewport(false);
            }}
            onEditObject={(id) => {
              selectObjectDirect(id);
              setPartPickedInViewport(false);
              setInspectorTab('edit');
              if (window.innerWidth < 1024) {
                setMobileInspectorOpen(true);
              }
            }}
            onToggleVisibility={(id) =>
              commitSnapshot((prev) => ({
                ...prev,
                objects: prev.objects.map((o) =>
                  o.id === id ? { ...o, visible: !o.visible } : o,
                ),
              }))
            }
            onRenameObject={(id, name) =>
              commitSnapshot((prev) => ({
                ...prev,
                objects: prev.objects.map((o) =>
                  o.id === id ? { ...o, name } : o,
                ),
              }))
            }
            onDuplicateObject={(id) => {
              const src = scene.objects.find((o) => o.id === id);
              if (!src) return;
              const copy: SceneObjectData = {
                ...structuredClone(src),
                id: `obj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: `${src.name} Copy`,
                transform: {
                  ...src.transform,
                  position: [
                    src.transform.position[0] + 14,
                    src.transform.position[1],
                    src.transform.position[2],
                  ],
                },
              };
              commitSnapshot((prev) => ({
                ...prev,
                objects: [...prev.objects, copy],
                selectedObjectId: copy.id,
              }));
              pushToast('success', 'Object Duplicated', copy.name);
            }}
            onDeleteObject={(id) => {
              const target = scene.objects.find((o) => o.id === id);
              commitSnapshot((prev) => {
                const remaining = prev.objects.filter((o) => o.id !== id);
                return {
                  ...prev,
                  objects: remaining,
                  selectedObjectId:
                    prev.selectedObjectId === id
                      ? remaining[0]?.id ?? null
                      : prev.selectedObjectId,
                };
              });
              if (target) pushToast('info', 'Removed Object', target.name);
            }}
            onUpdateTransform={(id, transform: TransformSettings) =>
              commitSnapshot((prev) => ({
                ...prev,
                objects: prev.objects.map((o) =>
                  o.id === id ? { ...o, transform } : o,
                ),
              }))
            }
            onOpenSamplePicker={() => setModalOpen('home')}
          />
        </main>

        {/* Right Inspector Panel */}
        <RightInspector
          activeTab={inspectorTab}
          mobileOpen={mobileInspectorOpen}
          onCloseMobile={() => setMobileInspectorOpen(false)}
          onChangeTab={(tab) => {
            setInspectorTab(tab);
            if (tab === 'geometry' || tab === 'edit') setActiveNav('svg-to-3d');
            else if (tab === 'material' || tab === 'color')
              setActiveNav('material');
            else if (tab === 'lighting') setActiveNav('lighting');
            else if (tab === 'camera') setActiveNav('scene');
            else if (tab === 'export') setActiveNav('export');
          }}
          selectedObject={selectedObject}
          lighting={scene.lighting}
          background={scene.background}
          camera={scene.camera}
          exportSettings={exportSettings}
          recentColors={preferences.recentColors}
          debounceMs={preferences.debounceMs}
          isExporting={isExporting}
          isApiSmoothing={isApiSmoothing}
          lastExportSummary={lastExportSummary}
          onUpdateExtrusion={handleUpdateExtrusion}
          onUpdateIconStyle={handleUpdateIconStyle}
          onUpdateReliefDepth={handleUpdateReliefDepth}
          onUpdateElementRelief={handleUpdateElementRelief}
          onUpdateSegmentedOptions={handleUpdateSegmentedOptions}
          onApiSmoothCorners={handleApiSmoothCorners}
          onApiSmartCutBackground={handleApiSmartCutBackground}
          onApiAiPro3dReconstruct={handleApiAiPro3dReconstruct}
          onApiAi3dPrimitives={handleApiAi3dPrimitives}
          onResetObjectToDefault={handleResetObjectToDefault}
          onApplyMaterialPreset={handleApplyMaterialPreset}
          onUpdateMaterial={handleUpdateMaterial}
          onUpdateColors={handleUpdateColors}
          onApplyLightingPreset={handleApplyLightingPreset}
          onUpdateLighting={handleUpdateLighting}
          onUpdateBackground={handleUpdateBackground}
          onUpdateCamera={handleUpdateCamera}
          onUpdateExportSettings={(patch) =>
            setExportSettings((prev) => ({ ...prev, ...patch }))
          }
          onExecuteExport={handleExecuteExport}
          selectedElementId={selectedElementId}
          onSelectElement={setSelectedElementId}
          onUpdateColorBlend={handleUpdateColorBlend}
          onResetColorBlend={handleResetColorBlend}
          onUpdateElementLayer={handleUpdateElementLayer}
          onResetElementLayer={handleResetElementLayer}
          onUpdatePrimitive={handleUpdatePrimitive}
          onResetPrimitive={handleResetPrimitive}
          onUpdateAiLayer={handleUpdateAiLayer}
          onResetAiLayer={handleResetAiLayer}
          onUpdateShapeOverride={handleUpdateShapeOverride}
          onResetShapeOverride={handleResetShapeOverride}
          onDeleteElement={handleDeleteElement}
          onResetAllEdits={handleResetAllEdits}
        />
      </div>

      {/* Modals */}
      {modalOpen === 'home' && (
        <HomeModal
          onClose={() => setModalOpen(null)}
          onSelectSample={handleSelectSample}
          onUploadFiles={handleUploadSvgFiles}
          onNewBlankProject={() => {
            const now = Date.now();
            setProjectId(`proj-${now}`);
            setProjectName('Untitled 3D Vector');
            setCreatedAt(now);
            commitSnapshot((prev) => ({
              ...prev,
              objects: [],
              selectedObjectId: null,
            }));
            pushToast('info', 'Started New Empty Scene');
          }}
        />
      )}

      {modalOpen === 'projects' && (
        <ProjectsModal
          projects={savedProjects}
          currentProjectId={projectId}
          onClose={() => setModalOpen(null)}
          onLoadProject={handleLoadProject}
          onDeleteProject={async (id) => {
            await deleteProjectFromDb(id);
            setSavedProjects(await listProjectsFromDb());
            pushToast('info', 'Deleted Saved Project');
          }}
          onSaveAsCopy={handleSaveAsCopy}
          onExportJson={() => {
            const proj = buildCurrentProjectObject();
            const blob = exportProjectConfigJson(proj);
            triggerBlobDownload(blob, proj.name, 'skill3d.json');
            pushToast('success', 'Exported Project Configuration JSON');
          }}
          onImportJson={async (file) => {
            try {
              const text = await file.text();
              const parsed = parseImportedProjectJson(text);
              handleLoadProject(parsed);
            } catch (err) {
              pushToast(
                'error',
                'Import Failed',
                err instanceof Error ? err.message : 'Invalid JSON file.',
              );
            }
          }}
        />
      )}

      {modalOpen === 'settings' && (
        <SettingsModal
          preferences={preferences}
          isSoftwareGl={isSoftwareGl}
          onClose={() => setModalOpen(null)}
          onUpdatePreferences={(patch) => {
            if (patch.theme) {
              handleSetTheme(patch.theme);
              const { theme: _t, ...rest } = patch;
              if (Object.keys(rest).length === 0) return;
              setPreferences((prev) => {
                const next = { ...prev, ...rest };
                savePreferencesToDb(next).catch(() => {});
                return next;
              });
              return;
            }
            setPreferences((prev) => {
              const next = { ...prev, ...patch };
              savePreferencesToDb(next).catch(() => {});
              return next;
            });
          }}
        />
      )}

      {pendingCutImage && (
        <ImageCutModal
          image={pendingCutImage}
          onClose={() => setPendingCutImage(null)}
          onApplyCutImage={handleApplyCutImage}
        />
      )}

      <ToastList toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
