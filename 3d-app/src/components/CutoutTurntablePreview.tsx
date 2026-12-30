import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildSceneObject3D } from '../core/geometryEngine';
import {
  createDefaultColors,
  createDefaultExtrusion,
  createDefaultMaterial,
  createDefaultTransform,
} from '../data/presets';
import { rgbaToResizedPngDataUrl } from '../utils/browserRasterCut';
import {
  DEFAULT_EDGE_ROUNDNESS,
  computeImageExtrusionProfile,
} from '../utils/edgeRounding';
import type { TexturedCutoutResult } from '../utils/rasterVectorCut';
import type {
  Element3dLayerSpec,
  ImageTextureAsset,
  SceneObjectData,
} from '../types/studio';

interface CutoutTurntablePreviewProps {
  cutout: TexturedCutoutResult;
  name: string;
  iconStyle: 'soft-3d' | 'flat-blend' | 'sculpted' | 'segmented-3d';
  segmentedFinish?: 'cushion' | 'rounded' | 'crisp';
  segmentedBaseStyle?: 'white-ring' | 'dark-groove' | 'none';
  solidDepth?: number;
  edgeRoundness?: number;
  reliefStrength: number;
  contourSmoothness: number;
  elementLayers?: Element3dLayerSpec[];
  elementReliefEnabled?: boolean;
  elementDepthScale?: number;
}

type TurntableAngle = 'hero' | 'front' | 'side' | 'back';

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      const mats = Array.isArray(child.material)
        ? child.material
        : [child.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshPhysicalMaterial;
        std.map?.dispose();
        std.bumpMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        std.normalMap?.dispose();
        m.dispose();
      }
    }
  });
}

function getCameraOffset(angle: TurntableAngle, radius: number): THREE.Vector3 {
  // With 34° vertical FOV, sin(17°) ≈ 0.2924 => exact tangent fit is ~3.42 * radius.
  // Use 4.35 * radius so the full rotating 3D object has generous margin above the bottom controls.
  const dist = Math.max(72, radius * 4.35);
  switch (angle) {
    case 'front':
      return new THREE.Vector3(0, 0, dist);
    case 'side':
      return new THREE.Vector3(dist, 0, 0);
    case 'back':
      return new THREE.Vector3(0, 0, -dist);
    case 'hero':
    default:
      return new THREE.Vector3(0.62, 0.22, 0.82).normalize().multiplyScalar(dist);
  }
}

export function CutoutTurntablePreview({
  cutout,
  name,
  iconStyle,
  segmentedFinish = 'cushion',
  segmentedBaseStyle = 'none',
  solidDepth = 14,
  edgeRoundness = DEFAULT_EDGE_ROUNDNESS,
  reliefStrength,
  contourSmoothness,
  elementLayers,
  elementReliefEnabled = true,
  elementDepthScale = 1.0,
}: CutoutTurntablePreviewProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelHolderRef = useRef<THREE.Group | null>(null);
  const radiusRef = useRef<number>(26);
  const autoSpinRef = useRef(true);
  const activeAngleRef = useRef<TurntableAngle>('hero');
  const userDraggingRef = useRef(false);

  const [autoSpin, setAutoSpin] = useState(true);
  const [activeAngle, setActiveAngle] = useState<TurntableAngle>('hero');
  const [webglError, setWebglError] = useState(false);

  useEffect(() => {
    autoSpinRef.current = autoSpin;
  }, [autoSpin]);

  useEffect(() => {
    activeAngleRef.current = activeAngle;
  }, [activeAngle]);

  // Initialize lightweight Three.js turntable once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    const width = Math.max(200, container.clientWidth || 300);
    const height = Math.max(200, container.clientHeight || 300);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.42;
    roomEnv.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight('#ffffff', '#334155', 0.54);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight('#fffdf8', 1.4);
    keyLight.position.set(36, 48, 56);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight('#e0f2fe', 0.58);
    fillLight.position.set(-42, 18, 28);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight('#bae6fd', 0.72);
    rimLight.position.set(-16, 26, -48);
    scene.add(rimLight);

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.5, 600);
    camera.position.copy(getCameraOffset('hero', radiusRef.current));
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 24;
    controls.maxDistance = 280;
    controls.addEventListener('start', () => {
      userDraggingRef.current = true;
    });
    controls.addEventListener('end', () => {
      userDraggingRef.current = false;
    });
    controlsRef.current = controls;

    const modelHolder = new THREE.Group();
    scene.add(modelHolder);
    modelHolderRef.current = modelHolder;

    let rafId = 0;
    let lastTime = performance.now();
    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      if (autoSpinRef.current && !userDraggingRef.current) {
        modelHolder.rotation.y += dt * 0.65;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    const observer = new ResizeObserver(() => {
      const w = Math.max(120, container.clientWidth);
      const h = Math.max(120, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    observer.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      controls.dispose();
      disposeObjectTree(modelHolder);
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      modelHolderRef.current = null;
    };
  }, []);

  // Rebuild preview mesh smoothly (debounced 110ms) whenever cutout or 3D style changes
  useEffect(() => {
    const holder = modelHolderRef.current;
    if (!holder || cutout.stats.layersCount === 0 || !cutout.svg) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const texUrl = rgbaToResizedPngDataUrl(
        cutout.textureRgba,
        cutout.cutWidth,
        cutout.cutHeight,
        512,
      );
      const sideUrl = rgbaToResizedPngDataUrl(
        cutout.sideTextureRgba,
        cutout.cutWidth,
        cutout.cutHeight,
        256,
      );
      const bumpUrl =
        iconStyle === 'sculpted'
          ? rgbaToResizedPngDataUrl(
              cutout.bumpRgba,
              cutout.cutWidth,
              cutout.cutHeight,
              256,
            )
          : undefined;

      const imageAsset: ImageTextureAsset = {
        textureDataUrl: texUrl,
        sideTextureDataUrl: sideUrl,
        previewDataUrl: texUrl,
        bumpDataUrl: bumpUrl,
        sourceDataUrl: texUrl,
        dominantEdgeColor: cutout.dominantEdgeColor,
        width: cutout.cutWidth,
        height: cutout.cutHeight,
        uvNormBounds: cutout.uvNormBounds,
        iconStyle,
        segmentedFinish,
        segmentedBaseStyle,
        reliefStrength:
          iconStyle === 'flat-blend' || iconStyle === 'segmented-3d'
            ? 0
            : reliefStrength / 100,
        foregroundPercent: cutout.stats.foregroundPercent,
        holesCut: cutout.stats.holesCut,
        heightField: cutout.heightField,
      };

      const isFlatBlend = iconStyle === 'flat-blend';
      const isSoft3d = iconStyle === 'soft-3d';
      const profile = computeImageExtrusionProfile({
        iconStyle,
        solidDepth,
        contourSmoothness,
        edgeRoundness,
      });
      const previewObj: SceneObjectData = {
        id: 'turntable-preview',
        name,
        fileName: `${name}.png`,
        svgSource: cutout.svg,
        visible: true,
        transform: createDefaultTransform(),
        extrusion: {
          ...createDefaultExtrusion(),
          depth: profile.depth,
          bevelEnabled: true,
          bevelSize: profile.bevelSize,
          bevelThickness: profile.bevelThickness,
          bevelSegments: profile.bevelSegments,
          curveSegments: profile.curveSegments,
          cornerSmoothness: profile.cornerSmoothness,
        },
        material: {
          ...createDefaultMaterial(),
          presetId: 'glossy-plastic',
          metalness: 0.02,
          roughness: isFlatBlend ? 0.34 : isSoft3d ? 0.40 : 0.38,
          clearcoat: isFlatBlend ? 0.26 : isSoft3d ? 0.22 : 0.2,
          clearcoatRoughness: isFlatBlend ? 0.24 : isSoft3d ? 0.28 : 0.3,
        },
        colors: {
          ...createDefaultColors('#ffffff'),
          useOriginalSvgColors: true,
          useIndependentBackColor: false,
          useIndependentSideColor: false,
          useIndependentBevelColor: false,
        },
        imageAsset,
        elementLayers,
        elementReliefEnabled,
        elementDepthScale,
        metadata: {
          width: cutout.cutWidth,
          height: cutout.cutHeight,
          viewBox: `0 0 ${cutout.cutWidth} ${cutout.cutHeight}`,
          pathCount: cutout.stats.outerContours,
          shapeCount: cutout.stats.outerContours,
          holeCount: cutout.stats.holesCut,
          strokeOnlyCount: 0,
          openPathCount: 0,
          diagnostics: [],
          shapes: [],
        },
      };

      const built = buildSceneObject3D(previewObj, false, false);
      if (cancelled) {
        disposeObjectTree(built.group);
        return;
      }

      // Clear previous preview geometry
      while (holder.children.length > 0) {
        const old = holder.children[0];
        holder.remove(old);
        disposeObjectTree(old);
      }

      // Center model at origin cleanly
      const box = new THREE.Box3().setFromObject(built.group);
      const center = new THREE.Vector3();
      const sphere = new THREE.Sphere();
      box.getCenter(center);
      box.getBoundingSphere(sphere);
      built.group.position.sub(center);
      holder.add(built.group);

      const radius = Math.max(12, sphere.radius || 24);
      radiusRef.current = radius;
      if (cameraRef.current && controlsRef.current) {
        controlsRef.current.target.set(0, 0, 0);
        if (!userDraggingRef.current) {
          cameraRef.current.position.copy(
            getCameraOffset(activeAngleRef.current, radius),
          );
        }
        controlsRef.current.update();
      }
    }, 110);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    contourSmoothness,
    cutout,
    edgeRoundness,
    elementDepthScale,
    elementLayers,
    elementReliefEnabled,
    iconStyle,
    name,
    reliefStrength,
    segmentedBaseStyle,
    segmentedFinish,
    solidDepth,
  ]);

  const handleJumpAngle = (angle: TurntableAngle) => {
    setActiveAngle(angle);
    const holder = modelHolderRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!holder || !camera || !controls) return;
    holder.rotation.set(0, 0, 0);
    camera.position.copy(getCameraOffset(angle, radiusRef.current));
    controls.target.set(0, 0, 0);
    controls.update();
    if (angle !== 'hero') {
      setAutoSpin(false);
    }
  };

  if (webglError) {
    return (
      <div className="aspect-square rounded-lg bg-slate-900/90 border border-slate-200 dark:border-white/[0.08] flex items-center justify-center p-4 text-center text-xs text-slate-400">
        3D preview unavailable in this browser context. Click Create 3D Model to open in the main viewport.
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300">
          Live 3D Turntable Preview
        </span>
        <span className="text-[10px] text-slate-500 dark:text-slate-400">
          Drag to orbit
        </span>
      </div>
      <div className="relative aspect-square rounded-lg bg-[radial-gradient(circle_at_50%_38%,#1f293b_0%,#0c1018_78%)] border border-cyan-600/35 dark:border-cyan-500/30 overflow-hidden">
        <div
          ref={mountRef}
          aria-label="Interactive 3D turntable preview"
          className="w-full h-full cursor-grab active:cursor-grabbing"
        />
        <div className="absolute bottom-2 inset-x-2 flex items-center justify-between gap-1 pointer-events-none">
          <div className="inline-flex items-center gap-0.5 rounded-md bg-slate-950/75 border border-white/10 p-0.5 pointer-events-auto backdrop-blur-xs">
            {(
              [
                { id: 'front', label: 'Front' },
                { id: 'side', label: 'Side' },
                { id: 'back', label: 'Back' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => handleJumpAngle(btn.id)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                  activeAngle === btn.id
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-md bg-slate-950/75 border border-white/10 p-0.5 pointer-events-auto backdrop-blur-xs">
            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              aria-label={autoSpin ? 'Pause 3D spin' : 'Spin 3D model'}
              className="p-1 rounded text-slate-200 hover:text-cyan-300 cursor-pointer"
            >
              {autoSpin ? (
                <Pause className="w-3 h-3" />
              ) : (
                <Play className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoSpin(true);
                handleJumpAngle('hero');
              }}
              aria-label="Reset turntable view"
              className="p-1 rounded text-slate-200 hover:text-cyan-300 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
