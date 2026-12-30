import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import type {
  BackgroundSettings,
  CameraSettings,
  CameraViewPreset,
  ExportArtboardPreset,
  ExportPngDpi,
  ExportResolution,
  ExportScope,
  ExportShadowMode,
  LightingSettings,
  PngBackgroundOption,
  SceneObjectData,
  SceneStats,
  ViewportOptions,
} from '../types/studio';
import { buildSceneObject3D, disposeObjectGroup } from './geometryEngine';
import {
  calibrateLosslessPngToTargetRange,
  ensurePngDpiChunk,
} from '../utils/pngExportSize';
import {
  computeSafeExportFov,
  resolveExportArtboardDimensions,
} from '../utils/exportArtboard';
import {
  computeDropShadowParams,
  computeGroundShadowPlacement,
  normalizeExportShadowOptions,
} from '../utils/exportShadow';

export const EXPORT_DIMENSIONS: Record<
  ExportResolution,
  { width: number; height: number }
> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '2k': { width: 2560, height: 1440 },
  '4k': { width: 3840, height: 2160 },
  '6k': { width: 5760, height: 3240 },
  '8k': { width: 7680, height: 4320 },
};

export function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function isWebGLAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const ok = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.05,
    size / 2,
    size / 2,
    size * 0.5,
  );
  grad.addColorStop(0, 'rgba(71, 85, 105, 0.28)');
  grad.addColorStop(0.28, 'rgba(71, 85, 105, 0.15)');
  grad.addColorStop(0.56, 'rgba(71, 85, 105, 0.06)');
  grad.addColorStop(0.8, 'rgba(71, 85, 105, 0.015)');
  grad.addColorStop(1, 'rgba(71, 85, 105, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class StudioEngine {
  private container: HTMLElement;
  public readonly isSoftwareGl: boolean;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;

  private envTexture: THREE.Texture;
  private modelsGroup: THREE.Group;
  private objectGroups = new Map<string, THREE.Group>();
  private objectStats: SceneStats['objectStats'] = {};

  // Lighting rig
  private ambientLight: THREE.AmbientLight;
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private pointLight: THREE.PointLight;
  private spotLight: THREE.SpotLight;

  // Helpers & floor
  private floorMesh: THREE.Mesh;
  private exportShadowCatcher: THREE.Mesh;
  private contactShadowMesh: THREE.Mesh;
  private contactShadowTex: THREE.CanvasTexture;
  private gridHelper: THREE.GridHelper;
  private axesHelper: THREE.AxesHelper;
  private boxHelper: THREE.Box3Helper;
  private selectionBox = new THREE.Box3();
  private elementBoxHelper: THREE.Box3Helper;
  private elementBox = new THREE.Box3();
  private selectedElementId: string | null = null;
  private highlightElementEnabled = false;

  // Render loop & smooth transitions
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private disposed = false;
  private autoRotateEnabled = false;
  private lastTickTime = performance.now();

  private cameraAnim: {
    active: boolean;
    targetPos: THREE.Vector3;
    targetLook: THREE.Vector3;
  } = {
    active: false,
    targetPos: new THREE.Vector3(),
    targetLook: new THREE.Vector3(),
  };

  // Scratch vectors to avoid GC in animation frames
  private readonly _vecA = new THREE.Vector3();
  private readonly _vecB = new THREE.Vector3();
  private readonly _sphere = new THREE.Sphere();
  private readonly _box = new THREE.Box3();

  // Callbacks
  private onContextLostCb?: (lost: boolean) => void;
  private onSelectObjectCb?: (
    id: string | null,
    elementId?: string | null,
  ) => void;

  // Raycaster for clicking 3D objects in viewport
  private raycaster = new THREE.Raycaster();
  private pointerDownPos = { x: 0, y: 0 };
  private currentFloorY = -24;
  private currentBgState: BackgroundSettings = {
    mode: 'dark-gray',
    customColor: '#12151c',
    showFloor: true,
    showContactShadow: true,
    floorColor: '#11141b',
  };
  private currentViewportOpts: ViewportOptions = {
    showGrid: true,
    showAxes: false,
    showBoundingBox: false,
    wireframe: false,
  };
  private selectedId: string | null = null;
  private currentShadowQuality: LightingSettings['shadowQuality'] = 'medium';

  constructor(
    container: HTMLElement,
    callbacks?: {
      onContextLost?: (lost: boolean) => void;
      onSelectObject?: (id: string | null, elementId?: string | null) => void;
    },
  ) {
    this.container = container;
    this.onContextLostCb = callbacks?.onContextLost;
    this.onSelectObjectCb = callbacks?.onSelectObject;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.setPixelRatio(
      this.isSoftwareGl
        ? 1
        : Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2),
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'studio-webgl-canvas');
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // Procedural Studio Reflection Environment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTexture = pmrem.fromScene(roomEnv, 0.04).texture;
    this.scene.environment = this.envTexture;
    // Three.js r187 ignores material.envMapIntensity when material.envMap is null
    // and reads scene.environmentIntensity directly; keep it balanced so RoomEnvironment
    // HDR panels never wash out saturated gradients.
    this.scene.environmentIntensity = 0.34;
    roomEnv.dispose();
    pmrem.dispose();

    // Cameras
    this.perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.2, 1200);
    this.perspCamera.position.set(42, 24, 72);

    const frustum = 65;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.2,
      1200,
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera = this.perspCamera;

    // OrbitControls
    this.controls = new OrbitControls(
      this.activeCamera,
      this.renderer.domElement,
    );
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 420;
    this.controls.target.set(0, 0, 0);

    this.controls.addEventListener('change', () => {
      this.requestRender();
    });
    this.controls.addEventListener('start', () => {
      this.cameraAnim.active = false;
    });

    // Models root
    this.modelsGroup = new THREE.Group();
    this.modelsGroup.name = 'SkillItbtLogoModels';
    this.scene.add(this.modelsGroup);

    // Lighting rig
    this.ambientLight = new THREE.AmbientLight('#f8fafc', 0.4);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight('#ffffff', '#cbd5e1', 0.28);
    this.hemiLight.position.set(0, 80, 0);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fffdf9', 1.05);
    this.keyLight.position.set(35, 55, 45);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 5;
    this.keyLight.shadow.camera.far = 220;
    const d = 55;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.05;
    this.keyLight.shadow.radius = 8;
    this.scene.add(this.keyLight);

    this.pointLight = new THREE.PointLight('#e0f4ff', 0.55, 240, 1.5);
    this.pointLight.position.set(-40, 25, 30);
    this.scene.add(this.pointLight);

    this.spotLight = new THREE.SpotLight(
      '#c4b5fd',
      1.4,
      260,
      Math.PI / 5,
      0.55,
      1.4,
    );
    this.spotLight.position.set(0, 65, -35);
    this.spotLight.visible = false;
    this.scene.add(this.spotLight);

    // Studio floor & contact shadow
    const floorGeo = new THREE.CircleGeometry(140, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#11141b',
      roughness: 0.88,
      metalness: 0.08,
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.position.y = this.currentFloorY;
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    const catcherGeo = new THREE.PlaneGeometry(260, 260);
    catcherGeo.rotateX(-Math.PI / 2);
    const catcherMat = new THREE.ShadowMaterial({
      color: 0x475569,
      opacity: 0.16,
      transparent: true,
      depthWrite: false,
    });
    this.exportShadowCatcher = new THREE.Mesh(catcherGeo, catcherMat);
    this.exportShadowCatcher.position.y = this.currentFloorY + 0.01;
    this.exportShadowCatcher.receiveShadow = true;
    this.exportShadowCatcher.visible = false;
    this.scene.add(this.exportShadowCatcher);

    this.contactShadowTex = createContactShadowTexture();
    const shadowPlaneGeo = new THREE.PlaneGeometry(76, 76);
    shadowPlaneGeo.rotateX(-Math.PI / 2);
    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.28,
    });
    this.contactShadowMesh = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    this.contactShadowMesh.position.y = this.currentFloorY + 0.04;
    this.scene.add(this.contactShadowMesh);

    // Helpers
    this.gridHelper = new THREE.GridHelper(160, 32, '#2b3648', '#1b2230');
    this.gridHelper.position.y = this.currentFloorY + 0.02;
    (this.gridHelper.material as THREE.Material).transparent = true;
    (this.gridHelper.material as THREE.Material).opacity = 0.65;
    this.scene.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(36);
    this.axesHelper.visible = false;
    this.scene.add(this.axesHelper);

    this.boxHelper = new THREE.Box3Helper(this.selectionBox, '#22d3ee');
    this.boxHelper.visible = false;
    this.scene.add(this.boxHelper);

    this.elementBoxHelper = new THREE.Box3Helper(this.elementBox, '#f43f5e');
    this.elementBoxHelper.visible = false;
    this.scene.add(this.elementBoxHelper);

    this.bindCanvasEvents();
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.activeCamera);
    }
    this.requestRender();
  }

  private bindCanvasEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('webglcontextlost', this.handleContextLost);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerup', this.handlePointerUp);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.onContextLostCb?.(true);
  };

  private handleContextRestored = (): void => {
    this.onContextLostCb?.(false);
    this.requestRender();
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent): void => {
    // Only trigger selection click if user didn't drag-orbit
    const moved = Math.hypot(
      e.clientX - this.pointerDownPos.x,
      e.clientY - this.pointerDownPos.y,
    );
    if (moved > 5 || e.button !== 0) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );

    this.raycaster.setFromCamera(mouse, this.activeCamera);
    const hits = this.raycaster.intersectObjects(this.modelsGroup.children, true);
    if (hits.length > 0) {
      const hitElementId =
        typeof hits[0].object.userData.elementId === 'string'
          ? hits[0].object.userData.elementId
          : null;
      let curr: THREE.Object3D | null = hits[0].object;
      while (curr && !curr.userData.objectId) {
        curr = curr.parent;
      }
      if (curr?.userData.objectId) {
        this.onSelectObjectCb?.(
          String(curr.userData.objectId),
          hitElementId,
        );
      }
    }
  };

  public resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const frustum = 65;
    this.orthoCamera.left = (-frustum * aspect) / 2;
    this.orthoCamera.right = (frustum * aspect) / 2;
    this.orthoCamera.top = frustum / 2;
    this.orthoCamera.bottom = -frustum / 2;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setPixelRatio(
      this.isSoftwareGl
        ? 1
        : Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2),
    );
    this.renderer.setSize(width, height);
    this.requestRender();
  }

  public syncObjects(
    objects: SceneObjectData[],
    selectedObjectId: string | null,
    wireframe: boolean,
  ): SceneStats {
    this.selectedId = selectedObjectId;
    const incomingIds = new Set(objects.map((o) => o.id));

    // Remove deleted objects
    for (const [id, group] of this.objectGroups.entries()) {
      if (!incomingIds.has(id)) {
        this.modelsGroup.remove(group);
        disposeObjectGroup(group);
        this.objectGroups.delete(id);
        delete this.objectStats[id];
      }
    }

    // Rebuild or add objects
    for (const obj of objects) {
      const existing = this.objectGroups.get(obj.id);
      if (existing) {
        this.modelsGroup.remove(existing);
        disposeObjectGroup(existing);
      }

      const built = buildSceneObject3D(
        obj,
        this.isSoftwareGl,
        wireframe,
        () => this.requestRender(),
      );
      this.objectGroups.set(obj.id, built.group);
      this.objectStats[obj.id] = built.stats;
      this.modelsGroup.add(built.group);
    }

    // Keep metallic presets gleaming while preventing HDR RoomEnvironment from
    // washing out saturated gradients on non-metallic logos/icons.
    let maxMetalness = 0;
    for (const obj of objects) {
      if (!obj.visible) continue;
      if (obj.material.metalness > maxMetalness) {
        maxMetalness = obj.material.metalness;
      }
      if (obj.elementLayers) {
        for (const layer of obj.elementLayers) {
          if (layer.visible !== false && layer.metalness > maxMetalness) {
            maxMetalness = layer.metalness;
          }
        }
      }
      if (obj.primitives) {
        for (const prim of obj.primitives) {
          if (prim.visible !== false && prim.metalness > maxMetalness) {
            maxMetalness = prim.metalness;
          }
        }
      }
      if (obj.aiLayers) {
        for (const layer of obj.aiLayers) {
          if (layer.visible !== false && layer.metalness > maxMetalness) {
            maxMetalness = layer.metalness;
          }
        }
      }
      if (obj.shapeOverrides) {
        for (const ov of Object.values(obj.shapeOverrides)) {
          if (
            ov.visible !== false &&
            ov.metalness !== undefined &&
            ov.metalness > maxMetalness
          ) {
            maxMetalness = ov.metalness;
          }
        }
      }
    }
    this.scene.environmentIntensity = maxMetalness > 0.5 ? 0.72 : 0.28;

    this.updateFloorAndBoundingBox();
    this.updateElementHighlight();
    this.requestRender();

    return this.getSceneStats();
  }

  public setSelectedElement(
    objectId: string | null,
    elementId: string | null,
    enabled: boolean,
  ): void {
    this.selectedId = objectId;
    this.selectedElementId = elementId;
    this.highlightElementEnabled = enabled;
    this.updateElementHighlight();
    this.requestRender();
  }

  private updateElementHighlight(): void {
    this.elementBox.makeEmpty();
    if (
      !this.highlightElementEnabled ||
      !this.selectedId ||
      !this.selectedElementId ||
      this.selectedElementId === 'base-body'
    ) {
      this.elementBoxHelper.visible = false;
      return;
    }

    const group = this.objectGroups.get(this.selectedId);
    if (!group || !group.visible) {
      this.elementBoxHelper.visible = false;
      return;
    }

    group.updateMatrixWorld(true);
    const partBox = new THREE.Box3();
    group.traverse((child) => {
      if (
        child instanceof THREE.Mesh &&
        child.visible &&
        child.userData.elementId === this.selectedElementId
      ) {
        partBox.setFromObject(child);
        if (!partBox.isEmpty()) {
          this.elementBox.union(partBox);
        }
      }
    });

    if (this.elementBox.isEmpty()) {
      this.elementBoxHelper.visible = false;
      return;
    }

    this.elementBox.expandByScalar(0.22);
    this.elementBoxHelper.box.copy(this.elementBox);
    this.elementBoxHelper.visible = true;
  }

  private updateFloorAndBoundingBox(): void {
    this._box.makeEmpty();
    this.modelsGroup.updateMatrixWorld(true);

    let hasVisibleGeometry = false;
    this.objectGroups.forEach((group) => {
      if (!group.visible) return;
      const gBox = new THREE.Box3().setFromObject(group);
      if (!gBox.isEmpty()) {
        this._box.union(gBox);
        hasVisibleGeometry = true;
      }
    });

    if (hasVisibleGeometry && !this._box.isEmpty()) {
      const minY = this._box.min.y;
      const size = this._box.getSize(this._vecA);
      const maxXZ = Math.max(size.x, size.z, 25);

      this.currentFloorY = minY - 2.5;
      this.floorMesh.position.y = this.currentFloorY;
      this.exportShadowCatcher.position.y = this.currentFloorY + 0.01;
      this.gridHelper.position.y = this.currentFloorY + 0.02;
      this.contactShadowMesh.position.y = this.currentFloorY + 0.04;
      this.contactShadowMesh.scale.setScalar(maxXZ / 44);
    }

    // Update bounding box helper for selected object or whole scene
    this.selectionBox.makeEmpty();
    const targetGroup = this.selectedId
      ? this.objectGroups.get(this.selectedId)
      : undefined;
    if (targetGroup && targetGroup.visible) {
      this.selectionBox.setFromObject(targetGroup);
    } else if (hasVisibleGeometry) {
      this.selectionBox.copy(this._box);
    }
    this.boxHelper.visible =
      this.currentViewportOpts.showBoundingBox && !this.selectionBox.isEmpty();
    if (this.boxHelper.visible) {
      this.boxHelper.box.copy(this.selectionBox);
    }
  }

  public getSceneStats(): SceneStats {
    let totalVertices = 0;
    let totalTriangles = 0;
    let totalMeshes = 0;

    Object.values(this.objectStats).forEach((s) => {
      totalVertices += s.vertices;
      totalTriangles += s.triangles;
      totalMeshes += s.meshes;
    });

    const bBox = new THREE.Box3().setFromObject(this.modelsGroup);
    const size = new THREE.Vector3();
    if (!bBox.isEmpty()) {
      bBox.getSize(size);
    }

    return {
      totalVertices,
      totalTriangles,
      totalMeshes,
      boundsSize: [
        Number(size.x.toFixed(2)),
        Number(size.y.toFixed(2)),
        Number(size.z.toFixed(2)),
      ],
      objectStats: { ...this.objectStats },
    };
  }

  public applyLighting(lighting: LightingSettings): void {
    this.ambientLight.color.set(lighting.ambientColor);
    this.ambientLight.intensity = lighting.ambientIntensity;
    this.hemiLight.intensity = Math.max(0.24, lighting.ambientIntensity * 0.6);

    this.keyLight.color.set(lighting.directionalColor);
    this.keyLight.intensity = lighting.directionalIntensity;
    this.keyLight.position.set(...lighting.directionalPosition);
    this.keyLight.castShadow = !this.isSoftwareGl && lighting.shadowsEnabled;
    this.keyLight.shadow.radius = Math.max(5.5, lighting.shadowSoftness * 1.8);

    if (
      !this.isSoftwareGl &&
      this.currentShadowQuality !== lighting.shadowQuality
    ) {
      this.currentShadowQuality = lighting.shadowQuality;
      const mapSize =
        lighting.shadowQuality === 'high'
          ? 2048
          : lighting.shadowQuality === 'medium'
            ? 1024
            : 512;
      this.keyLight.shadow.mapSize.set(mapSize, mapSize);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }

    this.pointLight.visible = lighting.pointEnabled;
    this.pointLight.color.set(lighting.pointColor);
    this.pointLight.intensity = lighting.pointIntensity;
    this.pointLight.position.set(...lighting.pointPosition);

    this.spotLight.visible = lighting.spotEnabled;
    this.spotLight.color.set(lighting.spotColor);
    this.spotLight.intensity = lighting.spotIntensity;
    this.spotLight.position.set(...lighting.spotPosition);

    this.requestRender();
  }

  public applyBackground(bg: BackgroundSettings): void {
    this.currentBgState = bg;
    this.scene.backgroundBlurriness = 0;

    switch (bg.mode) {
      case 'pure-white':
        this.scene.background = new THREE.Color('#ffffff');
        break;
      case 'pure-black':
        this.scene.background = new THREE.Color('#000000');
        break;
      case 'light-gray':
        this.scene.background = new THREE.Color('#d8dde6');
        break;
      case 'dark-gray':
        this.scene.background = new THREE.Color('#11141c');
        break;
      case 'custom':
        this.scene.background = new THREE.Color(bg.customColor);
        break;
      case 'transparent':
        this.scene.background = null;
        break;
      case 'studio-env':
        this.scene.background = this.envTexture;
        this.scene.backgroundBlurriness = 0.55;
        break;
    }

    const isLightBackdrop =
      bg.mode === 'light-gray' || bg.mode === 'pure-white';
    const effectiveFloorColor =
      isLightBackdrop && bg.floorColor.toLowerCase() === '#11141b'
        ? bg.mode === 'pure-white'
          ? '#edf1f7'
          : '#cfd6e2'
        : bg.floorColor;

    (this.floorMesh.material as THREE.MeshStandardMaterial).color.set(
      effectiveFloorColor,
    );
    this.floorMesh.visible = bg.showFloor && bg.mode !== 'transparent';
    this.contactShadowMesh.visible =
      bg.showContactShadow && bg.mode !== 'transparent';

    this.requestRender();
  }

  public applyCameraSettings(settings: CameraSettings): void {
    const prevCamera = this.activeCamera;
    const nextCamera =
      settings.projection === 'orthographic'
        ? this.orthoCamera
        : this.perspCamera;

    if (prevCamera !== nextCamera) {
      nextCamera.position.copy(prevCamera.position);
      nextCamera.quaternion.copy(prevCamera.quaternion);

      if (nextCamera === this.orthoCamera) {
        const dist = prevCamera.position.distanceTo(this.controls.target);
        const halfH = Math.max(
          15,
          Math.tan(THREE.MathUtils.degToRad(this.perspCamera.fov / 2)) * dist,
        );
        const aspect = this.perspCamera.aspect;
        this.orthoCamera.left = -halfH * aspect;
        this.orthoCamera.right = halfH * aspect;
        this.orthoCamera.top = halfH;
        this.orthoCamera.bottom = -halfH;
        this.orthoCamera.zoom = 1;
        this.orthoCamera.updateProjectionMatrix();
      }

      this.activeCamera = nextCamera;
      this.controls.object = nextCamera;
      this.controls.update();
    }

    if (this.perspCamera.fov !== settings.fov) {
      this.perspCamera.fov = settings.fov;
      this.perspCamera.updateProjectionMatrix();
    }

    this.autoRotateEnabled = !this.isSoftwareGl && settings.autoRotate;
    this.controls.autoRotate = this.autoRotateEnabled;
    this.controls.autoRotateSpeed = settings.autoRotateSpeed;

    this.requestRender();
  }

  public applyViewportOptions(opts: ViewportOptions): void {
    this.currentViewportOpts = opts;
    this.gridHelper.visible = opts.showGrid;
    this.axesHelper.visible = opts.showAxes;
    this.boxHelper.visible =
      opts.showBoundingBox && !this.selectionBox.isEmpty();
    this.requestRender();
  }

  public setCameraPreset(preset: CameraViewPreset): void {
    const center = new THREE.Vector3(0, 0, 0);
    let radius = 32;

    this._box.setFromObject(this.modelsGroup);
    if (!this._box.isEmpty()) {
      this._box.getBoundingSphere(this._sphere);
      center.copy(this._sphere.center);
      radius = Math.max(18, this._sphere.radius);
    }

    const fovRad = THREE.MathUtils.degToRad(this.perspCamera.fov);
    const fitDist = (radius / Math.sin(fovRad / 2)) * 1.15;
    const targetPos = new THREE.Vector3();

    switch (preset) {
      case 'front':
        targetPos.set(center.x, center.y, center.z + fitDist);
        break;
      case 'back':
        targetPos.set(center.x, center.y, center.z - fitDist);
        break;
      case 'top':
        targetPos.set(center.x, center.y + fitDist, center.z + 0.01);
        break;
      case 'side':
        targetPos.set(center.x + fitDist, center.y, center.z);
        break;
      case 'home':
      default:
        targetPos.set(
          center.x + fitDist * 0.45,
          center.y + fitDist * 0.25,
          center.z + fitDist * 0.85,
        );
        break;
    }

    if (this.isSoftwareGl) {
      this.activeCamera.position.copy(targetPos);
      this.controls.target.copy(center);
      this.controls.update();
      this.requestRender();
    } else {
      this.cameraAnim.active = true;
      this.cameraAnim.targetPos.copy(targetPos);
      this.cameraAnim.targetLook.copy(center);
      this.requestRender();
    }
  }

  public fitObjectToView(selectedOnly = false): void {
    const box = new THREE.Box3();
    const targetObj =
      selectedOnly && this.selectedId
        ? this.objectGroups.get(this.selectedId)
        : undefined;
    if (targetObj && targetObj.visible) {
      box.setFromObject(targetObj);
    } else {
      box.setFromObject(this.modelsGroup);
    }

    if (box.isEmpty()) {
      this.setCameraPreset('home');
      return;
    }

    box.getBoundingSphere(this._sphere);
    const center = this._sphere.center.clone();
    const radius = Math.max(12, this._sphere.radius);
    const fovRad = THREE.MathUtils.degToRad(this.perspCamera.fov);
    const dist = (radius / Math.sin(fovRad / 2)) * 1.18;

    const dir = this._vecB
      .copy(this.activeCamera.position)
      .sub(this.controls.target);
    if (dir.lengthSq() < 0.001) {
      dir.set(0.4, 0.2, 0.9);
    }
    dir.normalize();

    const targetPos = center.clone().addScaledVector(dir, dist);

    if (this.activeCamera === this.orthoCamera) {
      const aspect = this.perspCamera.aspect;
      const halfH = radius * 1.25;
      this.orthoCamera.left = -halfH * aspect;
      this.orthoCamera.right = halfH * aspect;
      this.orthoCamera.top = halfH;
      this.orthoCamera.bottom = -halfH;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();
    }

    if (this.isSoftwareGl) {
      this.activeCamera.position.copy(targetPos);
      this.controls.target.copy(center);
      this.controls.update();
      this.requestRender();
    } else {
      this.cameraAnim.active = true;
      this.cameraAnim.targetPos.copy(targetPos);
      this.cameraAnim.targetLook.copy(center);
      this.requestRender();
    }
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }

    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) return;
      this.renderDirty = false;

      const now = performance.now();
      const delta = Math.min(0.1, Math.max(0.001, (now - this.lastTickTime) / 1000));
      this.lastTickTime = now;

      let keepAnimating = this.autoRotateEnabled;

      if (this.cameraAnim.active) {
        const lambda = 9;
        this.activeCamera.position.x = THREE.MathUtils.damp(
          this.activeCamera.position.x,
          this.cameraAnim.targetPos.x,
          lambda,
          delta,
        );
        this.activeCamera.position.y = THREE.MathUtils.damp(
          this.activeCamera.position.y,
          this.cameraAnim.targetPos.y,
          lambda,
          delta,
        );
        this.activeCamera.position.z = THREE.MathUtils.damp(
          this.activeCamera.position.z,
          this.cameraAnim.targetPos.z,
          lambda,
          delta,
        );

        this.controls.target.x = THREE.MathUtils.damp(
          this.controls.target.x,
          this.cameraAnim.targetLook.x,
          lambda,
          delta,
        );
        this.controls.target.y = THREE.MathUtils.damp(
          this.controls.target.y,
          this.cameraAnim.targetLook.y,
          lambda,
          delta,
        );
        this.controls.target.z = THREE.MathUtils.damp(
          this.controls.target.z,
          this.cameraAnim.targetLook.z,
          lambda,
          delta,
        );

        const posDist = this.activeCamera.position.distanceTo(
          this.cameraAnim.targetPos,
        );
        const lookDist = this.controls.target.distanceTo(
          this.cameraAnim.targetLook,
        );
        if (posDist < 0.05 && lookDist < 0.05) {
          this.activeCamera.position.copy(this.cameraAnim.targetPos);
          this.controls.target.copy(this.cameraAnim.targetLook);
          this.cameraAnim.active = false;
        } else {
          keepAnimating = true;
        }
      }

      this.controls.update();
      this.renderer.render(this.scene, this.activeCamera);

      const finish = () => {
        this.renderBusy = false;
        if (this.renderDirty || keepAnimating) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(finish);
      } else {
        finish();
      }
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private async canvasToPngUint8Array(
    canvas: HTMLCanvasElement,
  ): Promise<Uint8Array> {
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result && result.size > 0) {
          resolve(result);
        } else {
          reject(new Error('Canvas failed to generate PNG image data.'));
        }
      }, 'image/png');
    });
    return new Uint8Array(await blob.arrayBuffer());
  }

  private async renderTargetDimensionsToPngBytes(dims: {
    width: number;
    height: number;
  }): Promise<Uint8Array> {
    const frustum = 65;
    const viewportAspect = Math.max(
      0.2,
      Math.max(1, this.container.clientWidth) /
        Math.max(1, this.container.clientHeight),
    );
    const exportAspect = dims.width / dims.height;
    this.perspCamera.fov = computeSafeExportFov(
      this.perspCamera.fov,
      viewportAspect,
      exportAspect,
    );
    this.perspCamera.aspect = exportAspect;
    this.perspCamera.updateProjectionMatrix();

    const orthoScale = exportAspect < viewportAspect ? viewportAspect / exportAspect : 1;
    const effectiveFrustum = frustum * orthoScale;
    this.orthoCamera.left = (-effectiveFrustum * exportAspect) / 2;
    this.orthoCamera.right = (effectiveFrustum * exportAspect) / 2;
    this.orthoCamera.top = effectiveFrustum / 2;
    this.orthoCamera.bottom = -effectiveFrustum / 2;
    this.orthoCamera.updateProjectionMatrix();

    const maxTileW = 1920;
    const maxTileH = 1080;

    if (dims.width <= maxTileW && dims.height <= maxTileH) {
      this.activeCamera.clearViewOffset();
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(dims.width, dims.height, false);
      this.renderer.render(this.scene, this.activeCamera);
      return this.canvasToPngUint8Array(this.renderer.domElement);
    }

    const tilesX = Math.ceil(dims.width / maxTileW);
    const tilesY = Math.ceil(dims.height / maxTileH);
    const tileW = Math.ceil(dims.width / tilesX);
    const tileH = Math.ceil(dims.height / tilesY);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = dims.width;
    outCanvas.height = dims.height;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D context unavailable for high-resolution PNG assembly.');
    }

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(tileW, tileH, false);

    try {
      for (let ty = 0; ty < tilesY; ty++) {
        for (let tx = 0; tx < tilesX; tx++) {
          const offsetX = tx * tileW;
          const offsetY = ty * tileH;
          const drawW = Math.min(tileW, dims.width - offsetX);
          const drawH = Math.min(tileH, dims.height - offsetY);

          this.activeCamera.setViewOffset(
            dims.width,
            dims.height,
            offsetX,
            offsetY,
            tileW,
            tileH,
          );
          this.renderer.render(this.scene, this.activeCamera);
          ctx.drawImage(
            this.renderer.domElement,
            0,
            0,
            drawW,
            drawH,
            offsetX,
            offsetY,
            drawW,
            drawH,
          );
        }
      }
    } finally {
      this.activeCamera.clearViewOffset();
    }

    return this.canvasToPngUint8Array(outCanvas);
  }

  private async compositeDropShadowOntoPng(
    foregroundPngBytes: Uint8Array,
    pngBackground: PngBackgroundOption,
    customColor: string,
    shadowIntensity: number,
    silhouettePngBytes?: Uint8Array,
  ): Promise<Uint8Array> {
    const fgBlob = new Blob([foregroundPngBytes as unknown as BlobPart], {
      type: 'image/png',
    });
    const fgBitmap = await createImageBitmap(fgBlob);
    const silBitmap = silhouettePngBytes
      ? await createImageBitmap(
          new Blob([silhouettePngBytes as unknown as BlobPart], {
            type: 'image/png',
          }),
        )
      : fgBitmap;
    try {
      const w = fgBitmap.width;
      const h = fgBitmap.height;
      const params = computeDropShadowParams(
        w,
        h,
        [
          this.keyLight.position.x,
          this.keyLight.position.y,
          this.keyLight.position.z,
        ],
        shadowIntensity,
      );

      // Build blurred soft cool-slate silhouette strictly from the 3D object
      // (never re-shadowing the floor cast shadow or contact blob).
      const shadowScale = Math.min(1, 1024 / Math.max(w, h));
      const sw = Math.max(64, Math.round(w * shadowScale));
      const sh = Math.max(64, Math.round(h * shadowScale));

      const silCanvas = document.createElement('canvas');
      silCanvas.width = sw;
      silCanvas.height = sh;
      const sCtx = silCanvas.getContext('2d');
      if (!sCtx) return foregroundPngBytes;

      sCtx.drawImage(silBitmap, 0, 0, sw, sh);
      sCtx.globalCompositeOperation = 'source-in';
      sCtx.fillStyle = `rgba(71, 85, 105, ${params.alpha})`;
      sCtx.fillRect(0, 0, sw, sh);
      sCtx.globalCompositeOperation = 'source-over';

      const blurCanvas = document.createElement('canvas');
      blurCanvas.width = sw;
      blurCanvas.height = sh;
      const bCtx = blurCanvas.getContext('2d');
      if (!bCtx) return foregroundPngBytes;

      const scaledBlur = Math.max(4, Math.round(params.blurPx * shadowScale));
      bCtx.filter = `blur(${scaledBlur}px)`;
      bCtx.drawImage(
        silCanvas,
        params.offsetX * shadowScale,
        params.offsetY * shadowScale,
      );
      bCtx.filter = 'none';

      const outCanvas = document.createElement('canvas');
      outCanvas.width = w;
      outCanvas.height = h;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) return foregroundPngBytes;

      if (pngBackground === 'white') {
        outCtx.fillStyle = '#ffffff';
        outCtx.fillRect(0, 0, w, h);
      } else if (pngBackground === 'custom') {
        outCtx.fillStyle = customColor;
        outCtx.fillRect(0, 0, w, h);
      }

      outCtx.drawImage(blurCanvas, 0, 0, w, h);
      outCtx.drawImage(fgBitmap, 0, 0, w, h);

      return await this.canvasToPngUint8Array(outCanvas);
    } finally {
      if (silBitmap !== fgBitmap) {
        silBitmap.close();
      }
      fgBitmap.close();
    }
  }

  public async renderPngBlob(options: {
    resolution: ExportResolution;
    pngBackground: PngBackgroundOption;
    customColor: string;
    scope: ExportScope;
    selectedObjectId: string | null;
    highQuality10to20Mb?: boolean;
    artboardPreset?: ExportArtboardPreset;
    sourceWidth?: number;
    sourceHeight?: number;
    pngDpi?: ExportPngDpi;
    includeShadow?: boolean;
    shadowIntensity?: number;
    shadowMode?: ExportShadowMode;
  }): Promise<Blob> {
    const prevWidth = Math.max(1, this.container.clientWidth);
    const prevHeight = Math.max(1, this.container.clientHeight);
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevFov = this.perspCamera.fov;

    const prevBackground = this.scene.background;
    const prevBlurriness = this.scene.backgroundBlurriness;
    const prevGridVis = this.gridHelper.visible;
    const prevAxesVis = this.axesHelper.visible;
    const prevBoxVis = this.boxHelper.visible;
    const prevElemBoxVis = this.elementBoxHelper.visible;
    const prevFloorVis = this.floorMesh.visible;
    const prevCatcherVis = this.exportShadowCatcher.visible;
    const prevCatcherOpacity = (
      this.exportShadowCatcher.material as THREE.ShadowMaterial
    ).opacity;
    const prevContactVis = this.contactShadowMesh.visible;
    const prevContactOpacity = (
      this.contactShadowMesh.material as THREE.MeshBasicMaterial
    ).opacity;
    const prevContactPos = this.contactShadowMesh.position.clone();
    const prevContactScale = this.contactShadowMesh.scale.clone();
    const prevCastShadow = this.keyLight.castShadow;
    const prevClearAlpha = this.renderer.getClearAlpha();

    const shadowOpts = normalizeExportShadowOptions({
      includeShadow: options.includeShadow,
      shadowIntensity: options.shadowIntensity,
      shadowMode: options.shadowMode,
    });
    const useFloorShadow =
      shadowOpts.includeShadow &&
      (shadowOpts.shadowMode === 'floor' || shadowOpts.shadowMode === 'both');
    const useDropShadow =
      shadowOpts.includeShadow &&
      (shadowOpts.shadowMode === 'drop' || shadowOpts.shadowMode === 'both') &&
      options.pngBackground !== 'current';

    const visibilityCache = new Map<string, boolean>();
    if (options.scope === 'selected' && options.selectedObjectId) {
      this.objectGroups.forEach((grp, id) => {
        visibilityCache.set(id, grp.visible);
        grp.visible = id === options.selectedObjectId && grp.visible;
      });
    }

    const frustum = 65;

    try {
      // Never include editor helpers in PNG exports
      this.gridHelper.visible = false;
      this.axesHelper.visible = false;
      this.boxHelper.visible = false;
      this.elementBoxHelper.visible = false;

      // Align contact shadow smoothly beneath the exported target(s)
      if (useFloorShadow) {
        const targetBox = new THREE.Box3();
        this.objectGroups.forEach((grp) => {
          if (grp.visible) {
            targetBox.union(new THREE.Box3().setFromObject(grp));
          }
        });
        if (!targetBox.isEmpty()) {
          const size = targetBox.getSize(new THREE.Vector3());
          const center = targetBox.getCenter(new THREE.Vector3());
          const placement = computeGroundShadowPlacement(
            this.currentFloorY + 0.08,
            center.x,
            center.z,
            size.x,
            size.z,
            [
              this.keyLight.position.x,
              this.keyLight.position.y,
              this.keyLight.position.z,
            ],
            0.04,
          );
          this.contactShadowMesh.position.set(
            placement.position[0],
            this.currentFloorY + 0.04,
            placement.position[2],
          );
          const baseScaleX = (placement.scaleX / 76) * 1.18;
          const baseScaleZ = (placement.scaleZ / 76) * 1.18;
          this.contactShadowMesh.scale.set(
            Math.max(0.4, baseScaleX),
            1,
            Math.max(0.4, baseScaleZ),
          );
        }
        (
          this.contactShadowMesh.material as THREE.MeshBasicMaterial
        ).opacity = Math.min(0.28, 0.03 + shadowOpts.shadowIntensity * 0.2);
        this.contactShadowMesh.visible = true;
        this.keyLight.castShadow = !this.isSoftwareGl;
        (this.exportShadowCatcher.material as THREE.ShadowMaterial).opacity =
          Math.min(0.24, 0.03 + shadowOpts.shadowIntensity * 0.18);
      } else {
        this.contactShadowMesh.visible = false;
        this.exportShadowCatcher.visible = false;
        if (!shadowOpts.includeShadow) {
          this.keyLight.castShadow = false;
        }
      }

      if (useDropShadow) {
        // Render foreground + optional floor shadows on transparent canvas first so
        // the blurred silhouette drop shadow sits cleanly behind the 3D object.
        this.scene.background = null;
        this.floorMesh.visible = false;
        this.exportShadowCatcher.visible = useFloorShadow;
        this.renderer.setClearColor(0x000000, 0);
      } else if (options.pngBackground === 'transparent') {
        this.scene.background = null;
        this.floorMesh.visible = false;
        this.exportShadowCatcher.visible = useFloorShadow;
        this.renderer.setClearColor(0x000000, 0);
      } else if (options.pngBackground === 'white') {
        this.scene.background = new THREE.Color('#ffffff');
        this.scene.backgroundBlurriness = 0;
        this.floorMesh.visible = false;
        this.exportShadowCatcher.visible = useFloorShadow;
        this.renderer.setClearColor(0xffffff, 1);
      } else if (options.pngBackground === 'custom') {
        this.scene.background = new THREE.Color(options.customColor);
        this.scene.backgroundBlurriness = 0;
        this.floorMesh.visible = false;
        this.exportShadowCatcher.visible = useFloorShadow;
        this.renderer.setClearColor(new THREE.Color(options.customColor), 1);
      } else {
        this.exportShadowCatcher.visible = false;
      }

      const targetDims = resolveExportArtboardDimensions({
        preset: options.artboardPreset,
        resolution: options.resolution,
        sourceWidth: options.sourceWidth,
        sourceHeight: options.sourceHeight,
      });
      const targetDpi: ExportPngDpi = options.pngDpi === 300 ? 300 : 72;

      const renderFrame = async (dims: { width: number; height: number }) => {
        const fgBytes = await this.renderTargetDimensionsToPngBytes(dims);
        if (useDropShadow) {
          let silBytes: Uint8Array | undefined;
          if (useFloorShadow) {
            // Capture pure 3D object silhouette without floor/contact shadows
            // so the drop shadow never double-darkens the cast floor shadow.
            const wasCatcherVis = this.exportShadowCatcher.visible;
            const wasContactVis = this.contactShadowMesh.visible;
            const wasCastShadow = this.keyLight.castShadow;
            this.exportShadowCatcher.visible = false;
            this.contactShadowMesh.visible = false;
            this.keyLight.castShadow = false;
            try {
              silBytes = await this.renderTargetDimensionsToPngBytes(dims);
            } finally {
              this.exportShadowCatcher.visible = wasCatcherVis;
              this.contactShadowMesh.visible = wasContactVis;
              this.keyLight.castShadow = wasCastShadow;
            }
          }
          return await this.compositeDropShadowOntoPng(
            fgBytes,
            options.pngBackground,
            options.customColor,
            shadowOpts.shadowIntensity,
            silBytes,
          );
        }
        return fgBytes;
      };

      const target10to20 = options.highQuality10to20Mb ?? true;
      const renderedBytes = await renderFrame(targetDims);
      if (!target10to20) {
        const finalBytes = ensurePngDpiChunk(renderedBytes, targetDpi);
        return new Blob([finalBytes as unknown as BlobPart], {
          type: 'image/png',
        });
      }

      // Calibrate losslessly strictly at the exact requested artboard dimensions (zero silent downscale!)
      const minBytes = Math.round(10.5 * 1024 * 1024);
      const maxBytes = Math.round(19.5 * 1024 * 1024);
      const targetBytes = Math.round(14.5 * 1024 * 1024);
      const calibrated = await calibrateLosslessPngToTargetRange(renderedBytes, {
        minBytes,
        maxBytes,
        targetBytes,
        dpi: targetDpi,
      });

      if (!calibrated || calibrated.length === 0) {
        throw new Error('Failed to generate high-quality PNG export.');
      }

      return new Blob([calibrated as unknown as BlobPart], {
        type: 'image/png',
      });
    } finally {
      // Restore full interactive viewport state
      this.activeCamera.clearViewOffset();
      visibilityCache.forEach((vis, id) => {
        const grp = this.objectGroups.get(id);
        if (grp) grp.visible = vis;
      });

      this.scene.background = prevBackground;
      this.scene.backgroundBlurriness = prevBlurriness;
      this.gridHelper.visible = prevGridVis;
      this.axesHelper.visible = prevAxesVis;
      this.boxHelper.visible = prevBoxVis;
      this.elementBoxHelper.visible = prevElemBoxVis;
      this.floorMesh.visible = prevFloorVis;
      this.exportShadowCatcher.visible = prevCatcherVis;
      (this.exportShadowCatcher.material as THREE.ShadowMaterial).opacity =
        prevCatcherOpacity;
      this.contactShadowMesh.visible = prevContactVis;
      (this.contactShadowMesh.material as THREE.MeshBasicMaterial).opacity =
        prevContactOpacity;
      this.contactShadowMesh.position.copy(prevContactPos);
      this.contactShadowMesh.scale.copy(prevContactScale);
      this.keyLight.castShadow = prevCastShadow;
      this.renderer.setClearAlpha(prevClearAlpha);

      const restoreAspect = prevWidth / prevHeight;
      this.perspCamera.fov = prevFov;
      this.perspCamera.aspect = restoreAspect;
      this.perspCamera.updateProjectionMatrix();
      this.orthoCamera.left = (-frustum * restoreAspect) / 2;
      this.orthoCamera.right = (frustum * restoreAspect) / 2;
      this.orthoCamera.top = frustum / 2;
      this.orthoCamera.bottom = -frustum / 2;
      this.orthoCamera.updateProjectionMatrix();

      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(prevWidth, prevHeight, false);
      this.applyBackground(this.currentBgState);
      this.requestRender();
    }
  }

  private getExportTargetRoot(
    scope: ExportScope,
    selectedObjectId: string | null,
  ): THREE.Object3D {
    if (scope === 'selected' && selectedObjectId) {
      const selected = this.objectGroups.get(selectedObjectId);
      if (!selected) {
        throw new Error('No active 3D object selected for export.');
      }
      return selected;
    }

    const exportGroup = new THREE.Group();
    exportGroup.name = 'SkillItbtLogo_Scene';
    this.objectGroups.forEach((grp) => {
      if (grp.visible) {
        exportGroup.add(grp.clone(true));
      }
    });
    if (exportGroup.children.length === 0) {
      throw new Error('No visible 3D objects in scene to export.');
    }
    return exportGroup;
  }

  public async exportGlbBlob(
    scope: ExportScope,
    selectedObjectId: string | null,
    shadowOptions?: {
      includeShadow?: boolean;
      shadowIntensity?: number;
    },
  ): Promise<Blob> {
    const baseTarget = this.getExportTargetRoot(scope, selectedObjectId);
    const includeShadow = shadowOptions?.includeShadow ?? false;
    const shadowIntensity = Math.max(
      0,
      Math.min(1, shadowOptions?.shadowIntensity ?? 0.35),
    );

    let exportTarget: THREE.Object3D = baseTarget;
    let tempShadowGeo: THREE.PlaneGeometry | null = null;
    let tempShadowMat: THREE.MeshBasicMaterial | null = null;
    let tempShadowTex: THREE.CanvasTexture | null = null;

    try {
      if (includeShadow) {
        const wrapper = new THREE.Group();
        wrapper.name = 'SkillItbtExportWithShadow';
        const clonedTarget = baseTarget.clone(true);
        wrapper.add(clonedTarget);
        wrapper.updateMatrixWorld(true);

        const bounds = new THREE.Box3().setFromObject(clonedTarget);
        if (!bounds.isEmpty()) {
          const size = bounds.getSize(new THREE.Vector3());
          const center = bounds.getCenter(new THREE.Vector3());
          const placement = computeGroundShadowPlacement(
            bounds.min.y,
            center.x,
            center.z,
            size.x,
            size.z,
            [
              this.keyLight.position.x,
              this.keyLight.position.y,
              this.keyLight.position.z,
            ],
            Math.max(0.25, size.y * 0.04),
          );

          tempShadowTex = createContactShadowTexture();
          tempShadowGeo = new THREE.PlaneGeometry(
            placement.scaleX,
            placement.scaleZ,
          );
          tempShadowGeo.rotateX(-Math.PI / 2);
          tempShadowMat = new THREE.MeshBasicMaterial({
            map: tempShadowTex,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            opacity: Math.min(0.32, 0.05 + shadowIntensity * 0.24),
          });
          const shadowPlane = new THREE.Mesh(tempShadowGeo, tempShadowMat);
          shadowPlane.name = 'GroundContactShadow';
          shadowPlane.position.set(
            placement.position[0],
            placement.position[1],
            placement.position[2],
          );
          wrapper.add(shadowPlane);
          exportTarget = wrapper;
        }
      }

      const exporter = new GLTFExporter();
      const arrayBuffer = await exporter.parseAsync(exportTarget, {
        binary: true,
      });
      if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength === 0) {
        throw new Error('GLB exporter produced an empty buffer.');
      }
      return new Blob([arrayBuffer], { type: 'model/gltf-binary' });
    } finally {
      tempShadowGeo?.dispose();
      tempShadowMat?.dispose();
      tempShadowTex?.dispose();
    }
  }

  public exportStlBlob(
    scope: ExportScope,
    selectedObjectId: string | null,
    binary: boolean,
  ): Blob {
    const target = this.getExportTargetRoot(scope, selectedObjectId);
    const exporter = new STLExporter();
    const result = exporter.parse(target, { binary });
    if (binary) {
      const dataView = result as DataView;
      if (!dataView || dataView.byteLength === 0) {
        throw new Error('Binary STL exporter produced empty geometry.');
      }
      return new Blob([dataView.buffer as ArrayBuffer], {
        type: 'application/octet-stream',
      });
    }
    const text = String(result ?? '');
    if (!text.trim()) {
      throw new Error('ASCII STL exporter produced empty geometry.');
    }
    return new Blob([text], { type: 'model/stl' });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerup', this.handlePointerUp);

    this.objectGroups.forEach((grp) => disposeObjectGroup(grp));
    this.objectGroups.clear();

    this.floorMesh.geometry.dispose();
    (this.floorMesh.material as THREE.Material).dispose();
    this.exportShadowCatcher.geometry.dispose();
    (this.exportShadowCatcher.material as THREE.Material).dispose();
    this.contactShadowMesh.geometry.dispose();
    (this.contactShadowMesh.material as THREE.Material).dispose();
    this.contactShadowTex.dispose();
    this.gridHelper.dispose();
    this.axesHelper.dispose();
    this.boxHelper.dispose();
    this.elementBoxHelper.dispose();
    this.envTexture.dispose();

    this.controls.dispose();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
