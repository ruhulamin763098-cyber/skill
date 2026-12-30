import * as THREE from 'three';
import type {
  ColorSettings,
  ImageTextureAsset,
  MaterialSettings,
} from '../types/studio';

interface ProceduralTextureSet {
  woodAlbedo: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  brushedBump: THREE.CanvasTexture;
  brushedRoughness: THREE.CanvasTexture;
}

let cachedTextures: ProceduralTextureSet | null = null;
const decodedImageCache = new Map<string, HTMLImageElement>();

function getOrLoadHtmlImage(
  dataUrl: string,
  onReady?: () => void,
): HTMLImageElement {
  const existing = decodedImageCache.get(dataUrl);
  if (existing) {
    if (!existing.complete && onReady) {
      existing.addEventListener('load', onReady, { once: true });
    }
    return existing;
  }

  const img = new Image();
  if (onReady) {
    img.addEventListener('load', onReady, { once: true });
  }
  img.src = dataUrl;

  if (decodedImageCache.size >= 16) {
    const oldestKey = decodedImageCache.keys().next().value;
    if (oldestKey) decodedImageCache.delete(oldestKey);
  }
  decodedImageCache.set(dataUrl, img);
  return img;
}

function createDataUrlTexture(
  dataUrl: string,
  isColor: boolean,
  onTextureReady?: () => void,
): THREE.Texture | null {
  if (typeof document === 'undefined' || !dataUrl) return null;
  const tex = new THREE.Texture();
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 16;
  tex.flipY = true;

  const img = getOrLoadHtmlImage(dataUrl, () => {
    tex.image = img;
    tex.needsUpdate = true;
    onTextureReady?.();
  });
  tex.image = img;
  if (img.complete && img.naturalWidth > 0) {
    tex.needsUpdate = true;
  }
  return tex;
}

function createWoodTextures(): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 256;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ctxA = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const ctxB = bumpCanvas.getContext('2d')!;

  ctxA.fillStyle = '#c48a52';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const wave =
      Math.sin(y * 0.14) * 10 +
      Math.sin(y * 0.045) * 20 +
      Math.sin(y * 0.35) * 4;
    const tone = Math.floor(128 + Math.sin((y + wave) * 0.18) * 55);
    const r = Math.min(255, Math.max(85, Math.floor(175 + (tone - 128) * 0.45)));
    const g = Math.min(220, Math.max(52, Math.floor(118 + (tone - 128) * 0.32)));
    const b = Math.min(180, Math.max(28, Math.floor(68 + (tone - 128) * 0.2)));

    ctxA.fillStyle = `rgb(${r},${g},${b})`;
    ctxA.fillRect(0, y, size, 1);

    ctxB.fillStyle = `rgb(${tone},${tone},${tone})`;
    ctxB.fillRect(0, y, size, 1);
  }

  const albedo = new THREE.CanvasTexture(albedoCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.needsUpdate = true;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.needsUpdate = true;

  return { albedo, bump };
}

function createBrushedMetalTextures(): {
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const ctxB = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const ctxR = roughCanvas.getContext('2d')!;

  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);
  ctxR.fillStyle = '#a0a0a0';
  ctxR.fillRect(0, 0, size, size);

  // Deterministic pseudo-random brushed streaks
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let y = 0; y < size; y++) {
    const shade = Math.floor(108 + nextRand() * 48);
    ctxB.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctxB.fillRect(0, y, size, 1);

    const rShade = Math.floor(145 + nextRand() * 55);
    ctxR.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
    ctxR.fillRect(0, y, size, 1);
  }

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(2, 2);
  bump.needsUpdate = true;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(2, 2);
  roughness.needsUpdate = true;

  return { bump, roughness };
}

function getSharedProceduralTextures(): ProceduralTextureSet {
  if (!cachedTextures && typeof document !== 'undefined') {
    const wood = createWoodTextures();
    const brushed = createBrushedMetalTextures();
    cachedTextures = {
      woodAlbedo: wood.albedo,
      woodBump: wood.bump,
      brushedBump: brushed.bump,
      brushedRoughness: brushed.roughness,
    };
  }
  return cachedTextures!;
}

function createLinearGradientTexture(
  startHex: string,
  endHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, endHex);
  grad.addColorStop(1, startHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildSinglePbrMaterial(
  baseColor: string,
  material: MaterialSettings,
  colors: ColorSettings,
  isSoftwareGl: boolean,
  wireframe: boolean,
  allowGradient: boolean,
  imageOptions?: {
    albedoDataUrl?: string;
    bumpDataUrl?: string;
    reliefStrength?: number;
    envScale?: number;
    softBlend?: boolean;
    onTextureReady?: () => void;
  },
): THREE.MeshPhysicalMaterial {
  const isGlass =
    material.presetId === 'glass' ||
    material.presetId === 'frosted-glass' ||
    material.transmission > 0.05;
  const effectiveTransmission = isSoftwareGl ? 0 : material.transmission;
  const isTransparent =
    material.transparent || material.opacity < 0.99 || isGlass;
  const effectiveOpacity =
    isSoftwareGl && isGlass
      ? Math.min(material.opacity, 0.45)
      : material.opacity;

  const isTextured = Boolean(imageOptions?.albedoDataUrl);
  const softBlend = Boolean(imageOptions?.softBlend);
  const params: THREE.MeshPhysicalMaterialParameters = {
    color: new THREE.Color(baseColor),
    metalness: material.metalness,
    roughness: isTextured
      ? Math.max(softBlend ? 0.39 : 0.34, material.roughness)
      : softBlend
        ? Math.max(0.39, material.roughness)
        : material.roughness,
    opacity: effectiveOpacity,
    transparent: isTransparent,
    clearcoat: isTextured
      ? Math.min(softBlend ? 0.14 : 0.22, material.clearcoat)
      : softBlend
        ? Math.min(0.14, material.clearcoat)
        : material.clearcoat,
    clearcoatRoughness: isTextured
      ? Math.max(softBlend ? 0.32 : 0.28, material.clearcoatRoughness)
      : softBlend
        ? Math.max(0.32, material.clearcoatRoughness)
        : material.clearcoatRoughness,
    transmission: effectiveTransmission,
    ior: material.ior,
    thickness: material.thickness,
    envMapIntensity:
      material.metalness > 0.5
        ? isTextured
          ? 0.85
          : 1.35
        : isTextured || softBlend
          ? imageOptions?.envScale ?? 0.24
          : 1.0,
    side: isGlass ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: !isTransparent || effectiveTransmission > 0.5,
    wireframe,
  };

  if (isGlass) {
    params.attenuationColor = new THREE.Color(baseColor);
    params.attenuationDistance = 6;
  }

  const ownedMaps: THREE.Texture[] = [];

  if (typeof document !== 'undefined') {
    const textures = getSharedProceduralTextures();
    if (material.presetId === 'brushed-metal') {
      params.anisotropy = 0.85;
      params.bumpMap = textures.brushedBump;
      params.bumpScale = 0.04;
      params.roughnessMap = textures.brushedRoughness;
    } else if (material.presetId === 'wood') {
      params.map = textures.woodAlbedo;
      params.bumpMap = textures.woodBump;
      params.bumpScale = 0.08;
      // Blend wood albedo lightly with chosen tint
      params.color = new THREE.Color(baseColor).lerp(
        new THREE.Color('#ffffff'),
        0.55,
      );
    }

    if (imageOptions?.albedoDataUrl && material.presetId !== 'wood') {
      const albedoTex = createDataUrlTexture(
        imageOptions.albedoDataUrl,
        true,
        imageOptions.onTextureReady,
      );
      if (albedoTex) {
        params.map = albedoTex;
        params.color = new THREE.Color('#ffffff');
        ownedMaps.push(albedoTex);
      }
      if (
        imageOptions.bumpDataUrl &&
        (imageOptions.reliefStrength ?? 0) > 0 &&
        material.presetId !== 'brushed-metal'
      ) {
        const bumpTex = createDataUrlTexture(
          imageOptions.bumpDataUrl,
          false,
          imageOptions.onTextureReady,
        );
        if (bumpTex) {
          params.bumpMap = bumpTex;
          params.bumpScale = 0.015 + (imageOptions.reliefStrength ?? 0.65) * 0.05;
          ownedMaps.push(bumpTex);
        }
      }
    } else if (allowGradient && colors.gradientEnabled) {
      const gradTex = createLinearGradientTexture(
        baseColor,
        colors.gradientEndColor,
      );
      params.map = gradTex;
      params.color = new THREE.Color('#ffffff');
      ownedMaps.push(gradTex);
    }
  }

  const mat = new THREE.MeshPhysicalMaterial(params);
  if (ownedMaps.length > 0) {
    mat.userData.ownedMaps = ownedMaps;
  }
  return mat;
}

/**
 * Creates a 4-material array matching partitionExtrudeGeometryGroups:
 * [0: Front Face, 1: Back Face, 2: Side Wall, 3: Bevel Chamfer]
 */
export function createFourZoneMaterials(
  material: MaterialSettings,
  colors: ColorSettings,
  svgShapeColor: string,
  shapeOpacity: number,
  isSoftwareGl: boolean,
  wireframe: boolean,
  imageAsset?: ImageTextureAsset,
  onTextureReady?: () => void,
): THREE.MeshPhysicalMaterial[] {
  const useTexture = Boolean(imageAsset && colors.useOriginalSvgColors);

  const effectiveFront = colors.useOriginalSvgColors
    ? svgShapeColor
    : colors.frontColor;
  const effectiveBack = colors.useIndependentBackColor
    ? colors.backColor
    : useTexture
      ? (imageAsset!.dominantEdgeColor ?? effectiveFront)
      : effectiveFront;
  const effectiveSide = colors.useIndependentSideColor
    ? colors.sideColor
    : effectiveFront;
  const effectiveBevel = colors.useIndependentBevelColor
    ? colors.bevelColor
    : colors.useIndependentSideColor
      ? effectiveSide
      : effectiveFront;

  const adjustedMaterial: MaterialSettings =
    shapeOpacity < 0.99
      ? {
          ...material,
          transparent: true,
          opacity: Math.min(material.opacity, shapeOpacity),
        }
      : material;

  const iconStyle = imageAsset?.iconStyle ?? 'soft-3d';
  const isSculpted = iconStyle === 'sculpted';
  const isSoft3d = iconStyle === 'soft-3d';
  const isSegmented = iconStyle === 'segmented-3d';
  const useSoftBlend = imageAsset ? !isSculpted : false;

  const frontImgOpts =
    useTexture && !isSegmented
      ? {
          albedoDataUrl: imageAsset!.textureDataUrl,
          bumpDataUrl: isSculpted ? imageAsset!.bumpDataUrl : undefined,
          reliefStrength: isSculpted ? imageAsset!.reliefStrength : 0,
          envScale: isSoft3d ? 0.38 : useSoftBlend ? 0.24 : 0.22,
          softBlend: useSoftBlend,
          onTextureReady,
        }
      : undefined;

  // Back face uses a clean solid color-matched casing tone (never horizontally mirrored
  // front clock numerals/logos). Only custom back color overrides this tint.
  const backImgOpts =
    useTexture && !colors.useIndependentBackColor
      ? {
          envScale: isSoft3d ? 0.38 : useSoftBlend ? 0.24 : 0.24,
          softBlend: useSoftBlend,
        }
      : undefined;

  const sideImgOpts =
    useTexture && !colors.useIndependentSideColor
      ? {
          albedoDataUrl:
            imageAsset!.sideTextureDataUrl ?? imageAsset!.textureDataUrl,
          envScale: isSoft3d ? 0.38 : useSoftBlend ? 0.24 : 0.28,
          softBlend: useSoftBlend,
          onTextureReady,
        }
      : undefined;

  const bevelImgOpts =
    useTexture && !colors.useIndependentBevelColor
      ? {
          albedoDataUrl:
            imageAsset!.sideTextureDataUrl ?? imageAsset!.textureDataUrl,
          envScale: isSoft3d ? 0.28 : useSoftBlend ? 0.24 : 0.28,
          softBlend: useSoftBlend,
          onTextureReady,
        }
      : undefined;

  return [
    buildSinglePbrMaterial(
      effectiveFront,
      adjustedMaterial,
      colors,
      isSoftwareGl,
      wireframe,
      true,
      frontImgOpts,
    ),
    buildSinglePbrMaterial(
      effectiveBack,
      adjustedMaterial,
      colors,
      isSoftwareGl,
      wireframe,
      true,
      backImgOpts,
    ),
    buildSinglePbrMaterial(
      effectiveSide,
      adjustedMaterial,
      colors,
      isSoftwareGl,
      wireframe,
      false,
      sideImgOpts,
    ),
    buildSinglePbrMaterial(
      effectiveBevel,
      adjustedMaterial,
      colors,
      isSoftwareGl,
      wireframe,
      false,
      bevelImgOpts,
    ),
  ];
}

function createDiagonalGradientTexture(
  startHex: string,
  endHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 128, 128, 0);
  grad.addColorStop(0, startHex);
  grad.addColorStop(1, endHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a 4-zone PBR material array tailored to a single Gemini AI Pro 3D layer,
 * preserving its studio gradient, roughness, metalness, and clearcoat finish.
 */
export function createAiLayerMaterials(
  layer: import('../types/studio').Ai3dLayerSpec,
  baseMaterial: MaterialSettings,
  colors: ColorSettings,
  isSoftwareGl: boolean,
  wireframe: boolean,
): THREE.MeshPhysicalMaterial[] {
  const useLayerColors = colors.useOriginalSvgColors;
  const effectiveFill = useLayerColors ? layer.fill : colors.frontColor;
  const effectiveGradEnd =
    useLayerColors && layer.gradientEnd && layer.gradientEnd !== layer.fill
      ? layer.gradientEnd
      : undefined;

  const isCustomPreset = baseMaterial.presetId === 'custom';
  const mergedMaterial: MaterialSettings = {
    ...baseMaterial,
    roughness: isCustomPreset ? baseMaterial.roughness : layer.roughness,
    metalness: isCustomPreset ? baseMaterial.metalness : layer.metalness,
    clearcoat: isCustomPreset ? baseMaterial.clearcoat : layer.clearcoat,
    clearcoatRoughness: Math.max(0.1, layer.roughness * 0.65),
  };

  const makeZoneMat = (zoneColor: string, allowGrad: boolean) => {
    const mat = buildSinglePbrMaterial(
      zoneColor,
      mergedMaterial,
      allowGrad ? colors : { ...colors, gradientEnabled: false },
      isSoftwareGl,
      wireframe,
      allowGrad && !effectiveGradEnd,
    );
    if (allowGrad && effectiveGradEnd && typeof document !== 'undefined') {
      const gradTex = createDiagonalGradientTexture(effectiveFill, effectiveGradEnd);
      mat.map = gradTex;
      mat.color = new THREE.Color('#ffffff');
      const existingMaps = Array.isArray(mat.userData.ownedMaps)
        ? (mat.userData.ownedMaps as THREE.Texture[])
        : [];
      mat.userData.ownedMaps = [...existingMaps, gradTex];
    }
    return mat;
  };

  const sideColor = colors.useIndependentSideColor ? colors.sideColor : effectiveFill;
  const backColor = colors.useIndependentBackColor ? colors.backColor : effectiveFill;
  const bevelColor = colors.useIndependentBevelColor ? colors.bevelColor : sideColor;

  return [
    makeZoneMat(effectiveFill, true),
    makeZoneMat(backColor, !colors.useIndependentBackColor),
    makeZoneMat(sideColor, !colors.useIndependentSideColor && Boolean(effectiveGradEnd)),
    makeZoneMat(bevelColor, !colors.useIndependentBevelColor && Boolean(effectiveGradEnd)),
  ];
}

export function disposeMaterialArray(
  mat: THREE.Material | THREE.Material[],
): void {
  const list = Array.isArray(mat) ? mat : [mat];
  for (const m of list) {
    if (m.userData?.ownedMap instanceof THREE.Texture) {
      m.userData.ownedMap.dispose();
    }
    if (Array.isArray(m.userData?.ownedMaps)) {
      for (const tex of m.userData.ownedMaps) {
        if (tex instanceof THREE.Texture) {
          tex.dispose();
        }
      }
    }
    m.dispose();
  }
}
