import type {
  BackgroundSettings,
  CameraSettings,
  ColorSettings,
  ExportSettings,
  ExtrusionSettings,
  LightingPresetId,
  LightingSettings,
  MaterialPresetId,
  MaterialSettings,
  StudioPreferences,
  TransformSettings,
  ViewportOptions,
} from '../types/studio';

export interface MaterialPresetDefinition {
  id: MaterialPresetId;
  label: string;
  description: string;
  previewColor: string;
  settings: MaterialSettings;
  suggestedFrontColor?: string;
  suggestedSideColor?: string;
}

export const MATERIAL_PRESETS: MaterialPresetDefinition[] = [
  {
    id: 'glossy-plastic',
    label: 'Glossy Plastic',
    description: 'High-gloss acrylic finish with crisp clearcoat highlights',
    previewColor: '#22d3ee',
    settings: {
      presetId: 'glossy-plastic',
      metalness: 0.04,
      roughness: 0.16,
      opacity: 1,
      transparent: false,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      transmission: 0,
      ior: 1.49,
      thickness: 0.5,
    },
  },
  {
    id: 'matte-plastic',
    label: 'Matte Plastic',
    description: 'Satin-matte architectural polymer with soft diffuse scatter',
    previewColor: '#64748b',
    settings: {
      presetId: 'matte-plastic',
      metalness: 0.0,
      roughness: 0.68,
      opacity: 1,
      transparent: false,
      clearcoat: 0.0,
      clearcoatRoughness: 0.4,
      transmission: 0,
      ior: 1.45,
      thickness: 0.5,
    },
  },
  {
    id: 'metallic-gold',
    label: 'Metallic Gold',
    description: 'Warm 24k bullion gold with rich studio reflections',
    previewColor: '#f5b942',
    settings: {
      presetId: 'metallic-gold',
      metalness: 0.96,
      roughness: 0.18,
      opacity: 1,
      transparent: false,
      clearcoat: 0.25,
      clearcoatRoughness: 0.12,
      transmission: 0,
      ior: 1.5,
      thickness: 0.5,
    },
    suggestedFrontColor: '#f3be4b',
    suggestedSideColor: '#c98e27',
  },
  {
    id: 'metallic-silver',
    label: 'Metallic Silver',
    description: 'Satin sterling silver with balanced specular sheen',
    previewColor: '#cbd5e1',
    settings: {
      presetId: 'metallic-silver',
      metalness: 0.94,
      roughness: 0.22,
      opacity: 1,
      transparent: false,
      clearcoat: 0.15,
      clearcoatRoughness: 0.15,
      transmission: 0,
      ior: 1.5,
      thickness: 0.5,
    },
    suggestedFrontColor: '#dce3ec',
    suggestedSideColor: '#9aa7b8',
  },
  {
    id: 'chrome',
    label: 'Chrome',
    description: 'Mirror-polished electroplated chrome',
    previewColor: '#e2e8f0',
    settings: {
      presetId: 'chrome',
      metalness: 1.0,
      roughness: 0.05,
      opacity: 1,
      transparent: false,
      clearcoat: 0.6,
      clearcoatRoughness: 0.04,
      transmission: 0,
      ior: 1.5,
      thickness: 0.5,
    },
    suggestedFrontColor: '#eef2f7',
    suggestedSideColor: '#cfd8e3',
  },
  {
    id: 'brushed-metal',
    label: 'Brushed Metal',
    description: 'Anisotropic machined aluminum with fine directional grain',
    previewColor: '#94a3b8',
    settings: {
      presetId: 'brushed-metal',
      metalness: 0.92,
      roughness: 0.34,
      opacity: 1,
      transparent: false,
      clearcoat: 0.1,
      clearcoatRoughness: 0.25,
      transmission: 0,
      ior: 1.5,
      thickness: 0.5,
    },
    suggestedFrontColor: '#aeb9c7',
    suggestedSideColor: '#768293',
  },
  {
    id: 'glass',
    label: 'Glass',
    description: 'Optical crystal glass with physical refraction and specular glint',
    previewColor: '#a5f3fc',
    settings: {
      presetId: 'glass',
      metalness: 0.0,
      roughness: 0.04,
      opacity: 0.96,
      transparent: true,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transmission: 0.92,
      ior: 1.52,
      thickness: 2.2,
    },
    suggestedFrontColor: '#e0f7fa',
    suggestedSideColor: '#80deea',
  },
  {
    id: 'frosted-glass',
    label: 'Frosted Glass',
    description: 'Sandblasted translucent glass with diffused refraction',
    previewColor: '#bae6fd',
    settings: {
      presetId: 'frosted-glass',
      metalness: 0.0,
      roughness: 0.38,
      opacity: 0.9,
      transparent: true,
      clearcoat: 0.35,
      clearcoatRoughness: 0.28,
      transmission: 0.78,
      ior: 1.48,
      thickness: 2.0,
    },
    suggestedFrontColor: '#e2f1ff',
    suggestedSideColor: '#a8cbe8',
  },
  {
    id: 'ceramic',
    label: 'Ceramic',
    description: 'Glazed porcelain ceramic with deep clearcoat glaze',
    previewColor: '#f8fafc',
    settings: {
      presetId: 'ceramic',
      metalness: 0.0,
      roughness: 0.24,
      opacity: 1,
      transparent: false,
      clearcoat: 0.95,
      clearcoatRoughness: 0.06,
      transmission: 0,
      ior: 1.54,
      thickness: 0.5,
    },
  },
  {
    id: 'rubber',
    label: 'Rubber',
    description: 'Soft-touch matte elastomer with high surface micro-roughness',
    previewColor: '#334155',
    settings: {
      presetId: 'rubber',
      metalness: 0.0,
      roughness: 0.92,
      opacity: 1,
      transparent: false,
      clearcoat: 0.0,
      clearcoatRoughness: 0.6,
      transmission: 0,
      ior: 1.4,
      thickness: 0.5,
    },
  },
  {
    id: 'wood',
    label: 'Wooden Appearance',
    description: 'Procedural carved hardwood grain with warm satin finish',
    previewColor: '#b47848',
    settings: {
      presetId: 'wood',
      metalness: 0.0,
      roughness: 0.62,
      opacity: 1,
      transparent: false,
      clearcoat: 0.18,
      clearcoatRoughness: 0.35,
      transmission: 0,
      ior: 1.46,
      thickness: 0.5,
    },
    suggestedFrontColor: '#c88d55',
    suggestedSideColor: '#8d5b32',
  },
  {
    id: 'custom',
    label: 'Custom Material',
    description: 'Fully unlocked physical shader parameters',
    previewColor: '#a78bfa',
    settings: {
      presetId: 'custom',
      metalness: 0.35,
      roughness: 0.32,
      opacity: 1,
      transparent: false,
      clearcoat: 0.4,
      clearcoatRoughness: 0.15,
      transmission: 0,
      ior: 1.5,
      thickness: 1.0,
    },
  },
];

export interface LightingPresetDefinition {
  id: LightingPresetId;
  label: string;
  description: string;
  settings: LightingSettings;
}

export const LIGHTING_PRESETS: LightingPresetDefinition[] = [
  {
    id: 'studio',
    label: 'Studio Lighting',
    description: 'Balanced 3-point product rig with clean warm key & cool fill',
    settings: {
      presetId: 'studio',
      ambientIntensity: 0.4,
      ambientColor: '#f8fafc',
      directionalIntensity: 1.14,
      directionalColor: '#fffdfa',
      directionalPosition: [35, 55, 45],
      pointEnabled: true,
      pointIntensity: 0.64,
      pointColor: '#eef6ff',
      pointPosition: [-40, 25, 30],
      spotEnabled: true,
      spotIntensity: 0.72,
      spotColor: '#f0f9ff',
      spotPosition: [0, 58, -38],
      shadowsEnabled: true,
      shadowQuality: 'medium',
      shadowSoftness: 6,
    },
  },
  {
    id: 'soft-product',
    label: 'Soft Product Lighting',
    description: 'Diffused commercial sweep lighting with gentle shadow falloff',
    settings: {
      presetId: 'soft-product',
      ambientIntensity: 0.95,
      ambientColor: '#f8fafc',
      directionalIntensity: 1.55,
      directionalColor: '#ffffff',
      directionalPosition: [25, 60, 50],
      pointEnabled: true,
      pointIntensity: 0.85,
      pointColor: '#e0f2fe',
      pointPosition: [-45, 30, 35],
      spotEnabled: true,
      spotIntensity: 0.8,
      spotColor: '#f5f3ff',
      spotPosition: [0, 55, -40],
      shadowsEnabled: true,
      shadowQuality: 'high',
      shadowSoftness: 5,
    },
  },
  {
    id: 'dramatic',
    label: 'Dramatic Lighting',
    description: 'High-contrast directional rim key with moody shadow depth',
    settings: {
      presetId: 'dramatic',
      ambientIntensity: 0.25,
      ambientColor: '#94a3b8',
      directionalIntensity: 2.8,
      directionalColor: '#ffedd5',
      directionalPosition: [55, 45, 25],
      pointEnabled: false,
      pointIntensity: 0.5,
      pointColor: '#38bdf8',
      pointPosition: [-40, 15, 25],
      spotEnabled: true,
      spotIntensity: 2.4,
      spotColor: '#a78bfa',
      spotPosition: [-35, 55, -40],
      shadowsEnabled: true,
      shadowQuality: 'high',
      shadowSoftness: 2,
    },
  },
  {
    id: 'metallic-showcase',
    label: 'Metallic Showcase',
    description: 'Multi-angle grazing highlights tailored for chrome & gold bevels',
    settings: {
      presetId: 'metallic-showcase',
      ambientIntensity: 0.5,
      ambientColor: '#e2e8f0',
      directionalIntensity: 2.4,
      directionalColor: '#fffbeb',
      directionalPosition: [45, 50, 40],
      pointEnabled: true,
      pointIntensity: 1.7,
      pointColor: '#38bdf8',
      pointPosition: [-48, 22, 32],
      spotEnabled: true,
      spotIntensity: 1.9,
      spotColor: '#f472b6',
      spotPosition: [25, 45, -50],
      shadowsEnabled: true,
      shadowQuality: 'high',
      shadowSoftness: 3,
    },
  },
  {
    id: 'bright-white',
    label: 'Bright White Studio',
    description: 'High-key daylight studio illumination for clean white renders',
    settings: {
      presetId: 'bright-white',
      ambientIntensity: 1.25,
      ambientColor: '#ffffff',
      directionalIntensity: 1.9,
      directionalColor: '#ffffff',
      directionalPosition: [30, 65, 50],
      pointEnabled: true,
      pointIntensity: 0.9,
      pointColor: '#f8fafc',
      pointPosition: [-35, 35, 40],
      spotEnabled: false,
      spotIntensity: 1.0,
      spotColor: '#ffffff',
      spotPosition: [0, 60, -30],
      shadowsEnabled: true,
      shadowQuality: 'medium',
      shadowSoftness: 4,
    },
  },
  {
    id: 'dark-cinematic',
    label: 'Dark Cinematic Studio',
    description: 'Deep obsidian atmosphere with cool cyan/violet edge rim lights',
    settings: {
      presetId: 'dark-cinematic',
      ambientIntensity: 0.22,
      ambientColor: '#64748b',
      directionalIntensity: 1.8,
      directionalColor: '#e2e8f0',
      directionalPosition: [35, 50, 35],
      pointEnabled: true,
      pointIntensity: 1.9,
      pointColor: '#22d3ee',
      pointPosition: [-45, 20, 28],
      spotEnabled: true,
      spotIntensity: 2.2,
      spotColor: '#8b5cf6',
      spotPosition: [30, 50, -45],
      shadowsEnabled: true,
      shadowQuality: 'high',
      shadowSoftness: 3,
    },
  },
];

export const COLOR_PALETTES: { name: string; colors: string[] }[] = [
  {
    name: 'Studio Accents',
    colors: ['#22d3ee', '#8b5cf6', '#3b82f6', '#ec4899', '#10b981', '#f59e0b'],
  },
  {
    name: 'Precious Metals',
    colors: ['#f3be4b', '#d99b26', '#dce3ec', '#94a3b8', '#d97757', '#78716c'],
  },
  {
    name: 'Architectural Neutrals',
    colors: ['#f8fafc', '#cbd5e1', '#475569', '#1e293b', '#0f172a', '#ffffff'],
  },
];

export function createDefaultExtrusion(): ExtrusionSettings {
  return {
    depth: 10,
    bevelEnabled: true,
    bevelThickness: 1.75,
    bevelSize: 1.45,
    bevelSegments: 10,
    curveSegments: 22,
    cornerSmoothness: 68,
    qualityPreset: 'balanced',
    shapeResolution: 'medium',
    centerAtOrigin: true,
    normalizeScale: true,
  };
}

export function createDefaultMaterial(): MaterialSettings {
  return { ...MATERIAL_PRESETS[0].settings };
}

export function createDefaultColors(primary = '#22d3ee'): ColorSettings {
  return {
    frontColor: primary,
    backColor: '#0e7490',
    sideColor: '#1e293b',
    bevelColor: '#67e8f9',
    useIndependentBackColor: false,
    useIndependentSideColor: true,
    useIndependentBevelColor: false,
    useOriginalSvgColors: true,
    gradientEnabled: false,
    gradientEndColor: '#8b5cf6',
  };
}

export function createDefaultTransform(): TransformSettings {
  return {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
}

export function createDefaultLighting(): LightingSettings {
  return structuredClone(LIGHTING_PRESETS[0].settings);
}

export function createDefaultBackground(): BackgroundSettings {
  return {
    mode: 'dark-gray',
    customColor: '#12151c',
    showFloor: true,
    showContactShadow: true,
    floorColor: '#11141b',
  };
}

export function createDefaultCamera(): CameraSettings {
  return {
    projection: 'perspective',
    fov: 42,
    autoRotate: false,
    autoRotateSpeed: 1.5,
  };
}

export function createDefaultViewport(): ViewportOptions {
  return {
    showGrid: true,
    showAxes: false,
    showBoundingBox: false,
    wireframe: false,
  };
}

export function createDefaultExportSettings(): ExportSettings {
  return {
    fileName: 'skill-itbd',
    format: 'png',
    resolution: '8k',
    scope: 'scene',
    pngBackground: 'transparent',
    pngCustomColor: '#0b0d11',
    binaryStl: true,
    highQuality10to20Mb: true,
    artboardPreset: 'resolution',
    pngDpi: 72,
    includeShadow: false,
    shadowIntensity: 0.35,
    shadowMode: 'both',
  };
}

export function createDefaultPreferences(): StudioPreferences {
  return {
    theme: 'dark',
    debounceMs: 60,
    maxImportKb: 1024,
    defaultQuality: 'balanced',
    recentColors: ['#22d3ee', '#8b5cf6', '#f3be4b', '#e2e8f0', '#1e293b', '#ec4899'],
  };
}
