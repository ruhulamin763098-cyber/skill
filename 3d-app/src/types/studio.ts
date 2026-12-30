export type StudioNavSection =
  | 'home'
  | 'svg-to-3d'
  | 'material'
  | 'lighting'
  | 'scene'
  | 'export'
  | 'projects'
  | 'settings';

export type InspectorTab =
  | 'geometry'
  | 'edit'
  | 'material'
  | 'color'
  | 'lighting'
  | 'camera'
  | 'export';

export type GeometryQuality = 'fast' | 'balanced' | 'high';
export type ShapeResolution = 'low' | 'medium' | 'high';

export interface ExtrusionSettings {
  depth: number; // 0.1 to 100
  bevelEnabled: boolean;
  bevelThickness: number; // 0 to 10
  bevelSize: number; // 0 to 10
  bevelSegments: number; // 0 to 12
  curveSegments: number; // 1 to 24
  cornerSmoothness?: number; // 0 to 100 (%)
  qualityPreset: GeometryQuality;
  shapeResolution: ShapeResolution;
  centerAtOrigin: boolean;
  normalizeScale: boolean;
}

export type MaterialPresetId =
  | 'glossy-plastic'
  | 'matte-plastic'
  | 'metallic-gold'
  | 'metallic-silver'
  | 'chrome'
  | 'brushed-metal'
  | 'glass'
  | 'frosted-glass'
  | 'ceramic'
  | 'rubber'
  | 'wood'
  | 'custom';

export interface MaterialSettings {
  presetId: MaterialPresetId;
  metalness: number;
  roughness: number;
  opacity: number;
  transparent: boolean;
  clearcoat: number;
  clearcoatRoughness: number;
  transmission: number;
  ior: number;
  thickness: number;
}

export interface ColorSettings {
  frontColor: string;
  backColor: string;
  sideColor: string;
  bevelColor: string;
  useIndependentBackColor: boolean;
  useIndependentSideColor: boolean;
  useIndependentBevelColor: boolean;
  useOriginalSvgColors: boolean;
  gradientEnabled: boolean;
  gradientEndColor: string;
}

export interface TransformSettings {
  position: [number, number, number];
  rotation: [number, number, number]; // degrees
  scale: [number, number, number];
}

export interface SvgDiagnostic {
  severity: 'warning' | 'info' | 'error';
  code: string;
  message: string;
}

export interface SvgShapeSummary {
  id: string;
  index: number;
  color: string;
  hasFill: boolean;
  hasStroke: boolean;
  isOpenPath: boolean;
  convertedFromStroke: boolean;
  holeCount: number;
  subPathCount: number;
}

export interface SvgMetadata {
  width: number;
  height: number;
  viewBox: string | null;
  pathCount: number;
  shapeCount: number;
  holeCount: number;
  strokeOnlyCount: number;
  openPathCount: number;
  diagnostics: SvgDiagnostic[];
  shapes: SvgShapeSummary[];
}

export interface ImageTextureAsset {
  /** Edge-bleed padded full-color PNG data URL for 3D front/bevel UV mapping */
  textureDataUrl: string;
  /** Smooth perimeter-blended PNG data URL for stripe-free 3D extruded side walls */
  sideTextureDataUrl?: string;
  /** Transparent cutout PNG data URL for UI previews */
  previewDataUrl: string;
  /** Grayscale sculpted 3D relief bump map PNG data URL */
  bumpDataUrl?: string;
  /** Original uploaded image PNG/JPG data URL */
  sourceDataUrl?: string;
  /** Dominant clean outer-rim hex color used for solid non-mirrored back casing & fallbacks */
  dominantEdgeColor?: string;
  width: number;
  height: number;
  /** Normalized [0..1] crop region inside source image bounds [0..1, 0..1] */
  uvNormBounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  /** 3D icon surface style. Defaults to 'soft-3d' (gentle pillowed 3D dome with smooth rounded color-blended bevels). */
  iconStyle?: 'soft-3d' | 'flat-blend' | 'sculpted' | 'segmented-3d';
  /** Surface shape for Segmented 3D blocks: plush glossy cushions, smooth rounded blocks, or crisp bevels. */
  segmentedFinish?: 'cushion' | 'rounded' | 'crisp';
  /** Backing frame/groove core style for Segmented 3D models. */
  segmentedBaseStyle?: 'white-ring' | 'dark-groove' | 'none';
  reliefStrength: number;
  /** Compact volumetric 3D puff & recessed-cavity heightfield (0..255, 128 = neutral boundary) */
  heightField?: {
    width: number;
    height: number;
    data: number[];
  };
  foregroundPercent: number;
  holesCut: number;
}

export type Ai3dStylePreset =
  | 'pro-glossy'
  | 'soft-clay'
  | 'metallic'
  | 'frosted-glass';

export type Ai3dLayerRole =
  | 'body'
  | 'bezel'
  | 'dial'
  | 'accent'
  | 'detail'
  | 'cutout-frame';

export type ElementBlendMode =
  | 'normal'
  | 'multiply'
  | 'overlay'
  | 'screen'
  | 'hue'
  | 'color';

export interface BaseColorBlendSettings {
  enabled: boolean;
  mode: ElementBlendMode;
  strength: number; // 0 to 1
  useGradient: boolean;
  colorA: string;
  colorB: string;
  angle: number; // 0 to 360 deg
  hueShift: number; // -180 to 180 deg
  saturation: number; // 0 to 2
  brightness: number; // 0.3 to 1.8
}

export interface ShapeOverrideSpec {
  color?: string;
  visible?: boolean;
  deleted?: boolean;
  gradientEnabled?: boolean;
  gradientEndColor?: string;
  gradientAngle?: number;
  blendMode?: ElementBlendMode;
  blendStrength?: number;
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
}

export interface Ai3dLayerSpec {
  id: string;
  name: string;
  svgPathD: string;
  fill: string;
  gradientEnd?: string;
  zOffset: number;
  depth: number;
  bevelSize: number;
  bevelThickness: number;
  puffAmount: number;
  roughness: number;
  metalness: number;
  clearcoat: number;
  role: Ai3dLayerRole;
  visible?: boolean;
  gradientEnabled?: boolean;
  gradientAngle?: number;
  blendMode?: ElementBlendMode;
  blendStrength?: number;
  originalFill?: string;
}

export type Primitive3dKind =
  | 'sphere'
  | 'hemisphere'
  | 'torus'
  | 'cylinder'
  | 'capsule'
  | 'roundedBox'
  | 'cone'
  | 'tube';

export interface Primitive3dSpec {
  id: string;
  name: string;
  kind: Primitive3dKind;
  position: [number, number, number];
  /** Rotation in degrees [rx, ry, rz] */
  rotation: [number, number, number];
  scale: [number, number, number];
  /** Primary hex color (#rrggbb) */
  color: string;
  /** Optional secondary hex color for smooth gradient shading */
  gradientEnd?: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  opacity: number;
  visible?: boolean;
  gradientEnabled?: boolean;
  gradientAngle?: number;
  blendMode?: ElementBlendMode;
  blendStrength?: number;
  originalColor?: string;
  // Kind-specific geometric dimensions
  radius?: number;
  radiusTop?: number;
  radiusBottom?: number;
  tubeRadius?: number;
  height?: number;
  width?: number;
  depth?: number;
  cornerRadius?: number;
  arcDeg?: number;
  /** 3D curve control points for kind === 'tube' */
  points?: Array<[number, number, number]>;
  closed?: boolean;
}

export interface Element3dLayerSpec {
  id: string;
  name: string;
  role: 'outer-rim' | 'outer-part' | 'inner-panel' | 'inner-detail';
  svgPathD: string;
  color: string;
  /** Offset relative to base front face in world depth scale (0 = flush on front face) */
  zOffset: number;
  /** Extruded 3D thickness of this element layer in world units */
  depth: number;
  bevelSize: number;
  bevelThickness: number;
  metalness: number;
  roughness: number;
  clearcoat: number;
  areaRatio: number;
  visible?: boolean;
  gradientEnabled?: boolean;
  gradientEndColor?: string;
  gradientAngle?: number;
  blendMode?: ElementBlendMode;
  blendStrength?: number;
  originalColor?: string;
}

export interface SceneObjectData {
  id: string;
  name: string;
  fileName: string;
  visible: boolean;
  svgSource: string;
  imageAsset?: ImageTextureAsset;
  /** Optional non-destructive color/gradient blend tool applied to the base 3D body */
  colorBlend?: BaseColorBlendSettings;
  /** Optional per-shape color/blend/visibility overrides for vector SVG shapes */
  shapeOverrides?: Record<number, ShapeOverrideSpec>;
  /** Optional locally extracted separate 3D elements (outer rims/parts + inner shapes/details) */
  elementLayers?: Element3dLayerSpec[];
  /** Toggle rendering of separate raised 3D elements on Solid 3D objects */
  elementReliefEnabled?: boolean;
  /** Multiplier for raised 3D element height (0.4..2.0, default 1.0) */
  elementDepthScale?: number;
  /** Optional straightened multi-layer 3D parts reconstructed by Gemini AI Pro 3D */
  aiLayers?: Ai3dLayerSpec[];
  /** Optional true volumetric 3D primitives (spheres, toruses, domes, tubes, capsules, etc.) */
  primitives?: Primitive3dSpec[];
  aiStylePreset?: Ai3dStylePreset;
  aiNotes?: string;
  extrusion: ExtrusionSettings;
  material: MaterialSettings;
  colors: ColorSettings;
  transform: TransformSettings;
  metadata: SvgMetadata;
}

export type LightingPresetId =
  | 'studio'
  | 'soft-product'
  | 'dramatic'
  | 'metallic-showcase'
  | 'bright-white'
  | 'dark-cinematic';

export type ShadowQuality = 'low' | 'medium' | 'high';

export interface LightingSettings {
  presetId: LightingPresetId;
  ambientIntensity: number;
  ambientColor: string;
  directionalIntensity: number;
  directionalColor: string;
  directionalPosition: [number, number, number];
  pointEnabled: boolean;
  pointIntensity: number;
  pointColor: string;
  pointPosition: [number, number, number];
  spotEnabled: boolean;
  spotIntensity: number;
  spotColor: string;
  spotPosition: [number, number, number];
  shadowsEnabled: boolean;
  shadowQuality: ShadowQuality;
  shadowSoftness: number;
}

export type BackgroundMode =
  | 'dark-gray'
  | 'light-gray'
  | 'pure-black'
  | 'pure-white'
  | 'custom'
  | 'transparent'
  | 'studio-env';

export interface BackgroundSettings {
  mode: BackgroundMode;
  customColor: string;
  showFloor: boolean;
  showContactShadow: boolean;
  floorColor: string;
}

export type CameraViewPreset = 'home' | 'front' | 'back' | 'top' | 'side';

export interface CameraSettings {
  projection: 'perspective' | 'orthographic';
  fov: number;
  autoRotate: boolean;
  autoRotateSpeed: number;
}

export interface ViewportOptions {
  showGrid: boolean;
  showAxes: boolean;
  showBoundingBox: boolean;
  wireframe: boolean;
}

export type ExportResolution = '720p' | '1080p' | '2k' | '4k' | '6k' | '8k';
export type ExportFormat = 'png' | 'glb' | 'stl';
export type ExportScope = 'scene' | 'selected';
export type PngBackgroundOption = 'current' | 'transparent' | 'white' | 'custom';
export type ExportShadowMode = 'floor' | 'drop' | 'both';
export type ExportPngDpi = 72 | 300;
export type ExportArtboardPreset =
  | 'resolution'
  | 'match-source'
  | 'square-1080'
  | 'square-2000'
  | 'square-3000'
  | 'square-4000'
  | 'square-4500'
  | 'hd-1920x1080'
  | 'uhd-3840x2160'
  | 'uhd-7680x4320';

export interface ExportSettings {
  fileName: string;
  format: ExportFormat;
  resolution: ExportResolution;
  scope: ExportScope;
  pngBackground: PngBackgroundOption;
  pngCustomColor: string;
  binaryStl: boolean;
  highQuality10to20Mb?: boolean;
  artboardPreset?: ExportArtboardPreset;
  pngDpi?: ExportPngDpi;
  includeShadow?: boolean;
  shadowIntensity?: number;
  shadowMode?: ExportShadowMode;
}

export type StudioTheme = 'dark' | 'light';

export interface StudioPreferences {
  theme?: StudioTheme;
  debounceMs: number;
  maxImportKb: number;
  defaultQuality: GeometryQuality;
  recentColors: string[];
}

export interface ProjectSnapshot {
  objects: SceneObjectData[];
  selectedObjectId: string | null;
  lighting: LightingSettings;
  background: BackgroundSettings;
  camera: CameraSettings;
  viewport: ViewportOptions;
}

export interface StudioProject extends ProjectSnapshot {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface SceneStats {
  totalVertices: number;
  totalTriangles: number;
  totalMeshes: number;
  boundsSize: [number, number, number];
  objectStats: Record<
    string,
    {
      vertices: number;
      triangles: number;
      meshes: number;
      size: [number, number, number];
    }
  >;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info';
  title: string;
  description?: string;
}
