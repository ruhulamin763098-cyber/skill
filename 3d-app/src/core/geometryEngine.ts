import * as THREE from 'three';
import type { SceneObjectData } from '../types/studio';
import {
  type PlanarUvBounds,
  applySmoothCreasedNormals,
  createCleanExtrudeGeometry,
  normalizeExtrudePlanarUVs,
  partitionExtrudeGeometryGroups,
  prepareCleanScaledContourShapes,
} from '../utils/geometryUtils';
import { clampExtrusionSettings } from '../utils/validation';
import {
  createAiLayerMaterials,
  createFourZoneMaterials,
  disposeMaterialArray,
} from './materialStudio';
import { parseSvgToVectorEntries } from './svgImporter';
import { buildSingleLayerSvg } from '../utils/ai3dSpec';
import {
  blendHexColors,
  createElementGradientTexture,
} from '../utils/colorBlend';
import { buildPrimitive3dObjectGroup } from './primitive3dEngine';

export interface BuiltObjectStats {
  vertices: number;
  triangles: number;
  meshes: number;
  size: [number, number, number];
}

export interface BuiltObjectGroup {
  group: THREE.Group;
  stats: BuiltObjectStats;
}

/**
 * Generates a real Three.js extruded 3D THREE.Group for a SceneObjectData.
 */
export function buildSceneObject3D(
  obj: SceneObjectData,
  isSoftwareGl: boolean,
  wireframe: boolean,
  onTextureReady?: () => void,
): BuiltObjectGroup {
  if (obj.primitives && obj.primitives.length > 0) {
    return buildPrimitive3dObjectGroup(obj, isSoftwareGl, wireframe);
  }

  const safeExtrusion = clampExtrusionSettings(obj.extrusion);

  if (obj.aiLayers && obj.aiLayers.length > 0) {
    return buildAiMultiLayerObject3D(obj, safeExtrusion, isSoftwareGl, wireframe);
  }

  const parsed = parseSvgToVectorEntries(obj.svgSource);

  const rootGroup = new THREE.Group();
  rootGroup.name = obj.name;
  rootGroup.userData.objectId = obj.id;
  rootGroup.visible = obj.visible;

  if (!parsed.valid) {
    return {
      group: rootGroup,
      stats: { vertices: 0, triangles: 0, meshes: 0, size: [0, 0, 0] },
    };
  }

  // Normalize artwork scale so any shape fits comfortably inside a ~44 unit studio frame
  const maxSpan = Math.max(parsed.bounds.width, parsed.bounds.height, 1);
  const scaleFactor = safeExtrusion.normalizeScale ? 44 / maxSpan : 1;

  const svgW = parsed.metadata.width || parsed.bounds.width || 1;
  const svgH = parsed.metadata.height || parsed.bounds.height || 1;
  const uvBounds: PlanarUvBounds | undefined = obj.imageAsset
    ? {
        minX: obj.imageAsset.uvNormBounds.minX * svgW * scaleFactor,
        maxX: obj.imageAsset.uvNormBounds.maxX * svgW * scaleFactor,
        minY: -obj.imageAsset.uvNormBounds.maxY * svgH * scaleFactor,
        maxY: -obj.imageAsset.uvNormBounds.minY * svgH * scaleFactor,
      }
    : undefined;

  // Inner group holds centered & normalized meshes; outer rootGroup holds user X/Y/Z transforms
  const innerGroup = new THREE.Group();

  const bevelActive =
    safeExtrusion.bevelEnabled &&
    safeExtrusion.bevelThickness > 0 &&
    safeExtrusion.bevelSize > 0 &&
    safeExtrusion.bevelSegments > 0;

  let totalVertices = 0;
  let totalTriangles = 0;
  let totalMeshes = 0;

  const activeBevelSize = bevelActive ? safeExtrusion.bevelSize : 0;
  const cornerSmoothness = safeExtrusion.cornerSmoothness ?? 55;

  const activeStyle = obj.imageAsset?.iconStyle ?? 'flat-blend';
  const segmentedFinish = obj.imageAsset?.segmentedFinish ?? 'cushion';
  const segmentedBaseStyle = obj.imageAsset?.segmentedBaseStyle ?? 'none';
  const isSegmentedMode =
    Boolean(obj.imageAsset) &&
    activeStyle === 'segmented-3d' &&
    obj.elementReliefEnabled !== false &&
    Boolean(obj.elementLayers && obj.elementLayers.length > 0);
  const showElementLayers =
    Boolean(obj.imageAsset) &&
    activeStyle === 'flat-blend' &&
    obj.elementReliefEnabled !== false &&
    Boolean(obj.elementLayers && obj.elementLayers.length > 0);
  const hasOuterRimLayer =
    showElementLayers &&
    Boolean(
      obj.elementLayers?.some(
        (l) => l.role === 'outer-rim' || l.role === 'outer-part',
      ),
    );
  const baseFrontBevelActive = bevelActive && !hasOuterRimLayer && !isSegmentedMode;

  parsed.entries.forEach((entry, idx) => {
    const shapeOverride = obj.shapeOverrides?.[idx];
    if (shapeOverride?.visible === false || shapeOverride?.deleted) return;

    const effectiveEntryColor = shapeOverride?.color ?? entry.color;
    const effectiveShapeColors =
      shapeOverride?.color && !obj.imageAsset
        ? {
            ...obj.colors,
            useOriginalSvgColors: false,
            frontColor: shapeOverride.color,
            gradientEnabled: false,
          }
        : obj.colors;
    const effectiveShapeMaterial =
      shapeOverride &&
      (shapeOverride.metalness !== undefined ||
        shapeOverride.roughness !== undefined ||
        shapeOverride.clearcoat !== undefined)
        ? {
            ...obj.material,
            metalness: shapeOverride.metalness ?? obj.material.metalness,
            roughness: shapeOverride.roughness ?? obj.material.roughness,
            clearcoat: shapeOverride.clearcoat ?? obj.material.clearcoat,
          }
        : obj.material;

    // In Segmented 3D with 'none' (floating cushions), skip the base core mesh entirely
    if (isSegmentedMode && segmentedBaseStyle === 'none') return;

    const materials = isSegmentedMode
      ? (() => {
          const isWhiteRing = segmentedBaseStyle === 'white-ring';
          const coreColor = isWhiteRing ? '#eef2f7' : '#282f3c';
          const coreMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(coreColor),
            metalness: isWhiteRing ? 0.02 : 0.06,
            roughness: isWhiteRing ? 0.36 : 0.62,
            clearcoat: isWhiteRing ? 0.28 : 0.06,
            clearcoatRoughness: 0.24,
            envMapIntensity: isSoftwareGl ? 0.25 : isWhiteRing ? 0.55 : 0.38,
            wireframe,
          });
          return [coreMat, coreMat.clone(), coreMat.clone(), coreMat.clone()];
        })()
      : createFourZoneMaterials(
          effectiveShapeMaterial,
          effectiveShapeColors,
          effectiveEntryColor,
          entry.opacity,
          isSoftwareGl,
          wireframe,
          obj.imageAsset,
          onTextureReady,
        );

    // Apply per-shape gradient blend if enabled on vector shapes
    if (
      !obj.imageAsset &&
      shapeOverride?.gradientEnabled &&
      shapeOverride.gradientEndColor
    ) {
      const gradTex = createElementGradientTexture(
        effectiveEntryColor,
        shapeOverride.gradientEndColor,
        shapeOverride.gradientAngle ?? 135,
        shapeOverride.blendMode ?? 'normal',
        shapeOverride.blendStrength ?? 1,
      );
      if (gradTex) {
        materials.forEach((m, mIdx) => {
          const mapForMat = mIdx === 0 ? gradTex : gradTex.clone();
          mapForMat.needsUpdate = true;
          m.map = mapForMat;
          m.color = new THREE.Color('#ffffff');
          const prev = Array.isArray(m.userData?.ownedMaps)
            ? (m.userData.ownedMaps as THREE.Texture[])
            : [];
          m.userData.ownedMaps = [...prev, mapForMat];
        });
      }
    } else if (
      !obj.imageAsset &&
      shapeOverride?.color &&
      shapeOverride.blendMode &&
      shapeOverride.blendMode !== 'normal' &&
      (shapeOverride.blendStrength ?? 1) > 0
    ) {
      const blended = blendHexColors(
        entry.color,
        shapeOverride.color,
        shapeOverride.blendMode,
        shapeOverride.blendStrength ?? 1,
      );
      materials.forEach((m) => {
        if (!m.map) m.color = new THREE.Color(blended);
      });
    }

    if (!entry.isStrokeGeometry && entry.shapes.length > 0) {
      const isTexturedImage = Boolean(obj.imageAsset);
      const cleanShapes = entry.shapes.flatMap((s) =>
        prepareCleanScaledContourShapes(
          s,
          safeExtrusion.curveSegments,
          scaleFactor,
          isTexturedImage ? 0 : activeBevelSize,
          cornerSmoothness,
          isTexturedImage,
        ),
      );

      if (cleanShapes.length === 0) {
        disposeMaterialArray(materials);
        return;
      }

      const iconStyle = obj.imageAsset?.iconStyle ?? 'soft-3d';
      const isSculpted = iconStyle === 'sculpted';
      const isSoft3d = iconStyle === 'soft-3d';
      const isWhiteRing = isSegmentedMode && segmentedBaseStyle === 'white-ring';
      const coreDepth = isSegmentedMode
        ? isWhiteRing
          ? Math.max(1.8, safeExtrusion.depth * 0.28)
          : Math.max(1.8, safeExtrusion.depth * 0.34)
        : safeExtrusion.depth;
      const coreBevelEnabled = isWhiteRing ? true : isSegmentedMode ? false : bevelActive;
      const coreBevelThick = isWhiteRing
        ? Math.min(0.65, coreDepth * 0.2)
        : !isSegmentedMode && bevelActive
          ? safeExtrusion.bevelThickness
          : 0;
      const coreBevelSize = isWhiteRing
        ? 0.38
        : isSegmentedMode
          ? 0
          : activeBevelSize;
      const groupedGeo = createCleanExtrudeGeometry(
        cleanShapes,
        {
          depth: coreDepth,
          bevelEnabled: coreBevelEnabled,
          bevelThickness: coreBevelThick,
          bevelSize: coreBevelSize,
          bevelSegments: isWhiteRing
            ? 8
            : !isSegmentedMode && bevelActive
              ? safeExtrusion.bevelSegments
              : 0,
          flushContourBevel: isTexturedImage,
          frontBevelEnabled: isWhiteRing
            ? true
            : isTexturedImage
              ? baseFrontBevelActive
              : true,
          backBevelEnabled: isWhiteRing ? true : !isSegmentedMode,
          roundedSideProfile: isWhiteRing || (isTexturedImage && isSoft3d),
          sculptMode: isSoft3d ? 'soft-dome' : 'sculpted',
          sculptHeightField:
            isSoft3d || isSculpted ? obj.imageAsset?.heightField : undefined,
          sculptAmount: isSculpted
            ? (obj.imageAsset?.reliefStrength ?? 0.8)
            : isSoft3d
              ? (obj.imageAsset?.reliefStrength ?? 0.8)
              : 0,
        },
        uvBounds,
      );

      const mesh = new THREE.Mesh(groupedGeo, materials);
      mesh.name = `${obj.name}_shape_${idx}`;
      mesh.userData.elementId = obj.imageAsset ? 'base-body' : `shape-${idx}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // In Segmented 3D mode, recess the dark groove core strictly inside the front/back faces
      mesh.position.z = isSegmentedMode
        ? (safeExtrusion.depth - coreDepth) * 0.5 + idx * 0.01
        : idx * 0.03;

      innerGroup.add(mesh);
      totalMeshes += 1;
      const vCount = groupedGeo.getAttribute('position')?.count ?? 0;
      totalVertices += vCount;
      totalTriangles += Math.floor(vCount / 3);
    } else if (entry.isStrokeGeometry && entry.strokeGeometries.length > 0) {
      entry.strokeGeometries.forEach((strokeGeo, sIdx) => {
        const cloned = strokeGeo.clone();
        cloned.scale(scaleFactor, scaleFactor, 1);
        cloned.computeVertexNormals();

        const posAttr = cloned.getAttribute('position');
        if (posAttr && posAttr.count >= 3) {
          const slabGeo = buildExtrudedRibbonFromFlatGeometry(
            cloned,
            safeExtrusion.depth,
          );
          cloned.dispose();
          normalizeExtrudePlanarUVs(slabGeo, uvBounds);
          const grouped = partitionExtrudeGeometryGroups(slabGeo, false);
          applySmoothCreasedNormals(grouped, 60);

          const mesh = new THREE.Mesh(grouped, materials);
          mesh.name = `${obj.name}_stroke_${idx}_${sIdx}`;
          mesh.userData.elementId = obj.imageAsset ? 'base-body' : `shape-${idx}`;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.position.z = idx * 0.03;

          innerGroup.add(mesh);
          totalMeshes += 1;
          const vCount = grouped.getAttribute('position')?.count ?? 0;
          totalVertices += vCount;
          totalTriangles += Math.floor(vCount / 3);
        } else {
          cloned.dispose();
        }
      });
    } else {
      disposeMaterialArray(materials);
    }
  });

  // Render separate 3D elements:
  // - In Solid 3D (flat-blend): raised relief caps on top of the solid front face.
  // - In Segmented 3D (segmented-3d): full-depth front-and-back rounded 3D blocks over a recessed dark groove core.
  if ((showElementLayers || isSegmentedMode) && obj.elementLayers) {
    const baseFrontZ =
      safeExtrusion.depth + (baseFrontBevelActive ? safeExtrusion.bevelThickness : 0);
    const depthScale = Math.max(0.4, Math.min(2.4, obj.elementDepthScale ?? 1.0));
    const elemCurveSegs = Math.max(20, Math.min(30, safeExtrusion.curveSegments));
    const elemBevelSegs = isSegmentedMode ? Math.max(10, safeExtrusion.bevelSegments || 10) : 8;

    // Decide rounded-capsule side profile uniformly across the whole segmented object so
    // narrow tools (e.g. pens, wrenches) never mix a bulging balloon barrel next to flat bricks.
    const visibleSegmentedLayers = isSegmentedMode
      ? obj.elementLayers.filter((l) => Boolean(l.svgPathD) && l.visible !== false)
      : [];
    const distinctSegmentRgb: [number, number, number][] = [];
    for (const l of visibleSegmentedLayers) {
      const hex = (l.color || '#cccccc').replace('#', '');
      if (hex.length !== 6) continue;
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (
        !distinctSegmentRgb.some(
          ([er, eg, eb]) => Math.hypot(r - er, g - eg, b - eb) < 26,
        )
      ) {
        distinctSegmentRgb.push([r, g, b]);
      }
    }
    const allowObjectCapsuleProfile =
      isSegmentedMode &&
      segmentedFinish === 'cushion' &&
      visibleSegmentedLayers.length >= 6 &&
      distinctSegmentRgb.length >= 4;

    obj.elementLayers.forEach((layer, lIdx) => {
      if (!layer.svgPathD || layer.visible === false) return;
      const layerSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}"><path d="${layer.svgPathD}" fill="${layer.color}" /></svg>`;
      const layerParsed = parseSvgToVectorEntries(layerSvg);
      if (!layerParsed.valid || layerParsed.entries.length === 0) return;

      const isOuter = layer.role === 'outer-rim' || layer.role === 'outer-part';
      const isForeground = layer.role === 'outer-part';

      let layerDepth: number;
      let layerZStart: number;
      let layerBevelThick: number;
      let layerBevelSize: number;

      const isCushion = isSegmentedMode && segmentedFinish === 'cushion';
      const isCrisp = isSegmentedMode && segmentedFinish === 'crisp';

      if (isSegmentedMode) {
        const heightMult = isForeground
          ? Math.max(1.06, Math.min(1.22, layer.depth || 1.16))
          : 1.0;
        layerDepth = Math.max(3.5, safeExtrusion.depth * heightMult);
        layerZStart = isForeground
          ? (layer.zOffset || 1.85) * 0.95 * depthScale + lIdx * 0.02
          : lIdx * 0.015;
        if (isCushion) {
          layerBevelThick = Math.max(
            0.95,
            Math.min(
              (bevelActive ? safeExtrusion.bevelThickness : layer.bevelThickness) * 1.18,
              layerDepth * 0.44,
            ),
          );
          layerBevelSize = Math.max(
            0.48,
            Math.min(
              (bevelActive ? safeExtrusion.bevelSize : layer.bevelSize) * 0.86,
              isForeground ? 1.08 : 1.42,
            ),
          );
        } else if (isCrisp) {
          layerBevelThick = Math.max(
            0.35,
            Math.min(0.85, layerDepth * 0.16),
          );
          layerBevelSize = Math.max(0.22, Math.min(0.5, layerDepth * 0.08));
        } else {
          layerBevelThick = Math.max(
            0.55,
            Math.min(
              bevelActive ? safeExtrusion.bevelThickness : layer.bevelThickness,
              layerDepth * 0.34,
            ),
          );
          layerBevelSize = Math.max(
            0.28,
            Math.min(
              (bevelActive ? safeExtrusion.bevelSize : layer.bevelSize) * 0.65,
              isForeground ? 0.85 : 1.05,
            ),
          );
        }
      } else {
        const sinkIntoBase = isOuter ? 0.08 : 0.14;
        layerDepth = Math.max(0.35, layer.depth * depthScale + sinkIntoBase);
        layerZStart =
          baseFrontZ - sinkIntoBase + layer.zOffset * 0.4 + lIdx * 0.015;
        layerBevelThick = Math.min(
          layer.bevelThickness * Math.sqrt(depthScale),
          layerDepth * 0.44,
        );
        layerBevelSize = Math.max(
          0.08,
          Math.min(
            layer.bevelSize,
            isOuter ? Math.max(0.36, activeBevelSize * 0.72) : 0.26,
          ),
        );
      }

      const rawColorHex = layer.color || '#cccccc';
      const blendMode = layer.blendMode ?? 'normal';
      const blendStrength = layer.blendStrength ?? 1;
      const useGradient =
        Boolean(layer.gradientEnabled) && Boolean(layer.gradientEndColor);
      const effectiveColorHex =
        !useGradient &&
        layer.originalColor &&
        blendMode !== 'normal' &&
        blendStrength > 0
          ? blendHexColors(
              layer.originalColor,
              rawColorHex,
              blendMode,
              blendStrength,
            )
          : rawColorHex;

      const gradTex = useGradient
        ? createElementGradientTexture(
            rawColorHex,
            layer.gradientEndColor!,
            layer.gradientAngle ?? 135,
            blendMode,
            blendStrength,
          )
        : null;

      const isPearlGlossPart =
        isSegmentedMode && layer.roughness <= 0.16 && layer.clearcoat >= 0.8;
      const matParams: THREE.MeshPhysicalMaterialParameters = {
        color: new THREE.Color(gradTex ? '#ffffff' : effectiveColorHex),
        metalness: Math.max(0, Math.min(1, layer.metalness)),
        roughness: isPearlGlossPart
          ? 0.14
          : isCushion
            ? Math.max(0.14, Math.min(0.42, layer.roughness))
            : Math.max(0.12, Math.min(0.95, layer.roughness)),
        clearcoat: isPearlGlossPart
          ? 0.92
          : isCushion
            ? Math.max(0.42, Math.min(1, layer.clearcoat + 0.12))
            : Math.max(0, Math.min(1, layer.clearcoat)),
        clearcoatRoughness: isPearlGlossPart
          ? 0.08
          : isCushion
            ? 0.14
            : Math.max(0.12, Math.min(0.6, layer.roughness * 0.85)),
        opacity: 1.0,
        transparent: false,
        ior: 1.49,
        envMapIntensity: isSoftwareGl
          ? 0.35
          : isPearlGlossPart
            ? 0.88
            : isCushion
              ? 0.8
              : isSegmentedMode
                ? 0.62
                : 0.55,
        wireframe,
      };
      if (gradTex) {
        matParams.map = gradTex;
      }
      const baseMat = new THREE.MeshPhysicalMaterial(matParams);
      if (gradTex) {
        baseMat.userData.ownedMaps = [gradTex];
      }

      const cloneZoneMat = (src: THREE.MeshPhysicalMaterial) => {
        const cloned = src.clone();
        if (src.map) {
          const mapCopy = src.map.clone();
          mapCopy.needsUpdate = true;
          cloned.map = mapCopy;
          cloned.userData = { ownedMaps: [mapCopy] };
        } else {
          cloned.userData = {};
        }
        return cloned;
      };

      const mats = [
        baseMat,
        cloneZoneMat(baseMat),
        cloneZoneMat(baseMat),
        cloneZoneMat(baseMat),
      ];
      let layerAdded = false;

      layerParsed.entries.forEach((entry, eIdx) => {
        if (entry.isStrokeGeometry || entry.shapes.length === 0) return;
        const cleanShapes = entry.shapes.flatMap((s) =>
          prepareCleanScaledContourShapes(
            s,
            elemCurveSegs,
            scaleFactor,
            0,
            Math.max(isCushion ? 68 : isSegmentedMode ? 58 : 46, cornerSmoothness),
            true,
          ),
        );
        if (cleanShapes.length === 0) return;

        // Compute mathematically safe inward bevel cap from each shape's area/perimeter ratio
        // so narrow pen clips, bands, and pointed tips never self-intersect or shatter,
        // while wide color-wheel wedges retain their full plush cushion curvature.
        let safeBevelSize = layerBevelSize;
        let safeBevelThick = layerBevelThick;
        let safeRoundedSide = allowObjectCapsuleProfile;
        if (isSegmentedMode) {
          let minThicknessMetric = Infinity;
          for (const sh of cleanShapes) {
            const pts = sh.contour;
            if (pts.length < 3) continue;
            let area2 = 0;
            let perim = 0;
            for (let pi = 0; pi < pts.length; pi++) {
              const a = pts[pi];
              const b = pts[(pi + 1) % pts.length];
              area2 += a.x * b.y - b.x * a.y;
              perim += Math.hypot(b.x - a.x, b.y - a.y);
            }
            const area = Math.abs(area2) * 0.5;
            const ratio = perim > 1e-3 ? area / perim : 0.25;
            if (ratio < minThicknessMetric) minThicknessMetric = ratio;
          }
          if (Number.isFinite(minThicknessMetric)) {
            safeBevelSize = Math.max(
              0.08,
              Math.min(layerBevelSize, minThicknessMetric * 0.58),
            );
            safeBevelThick = Math.max(
              0.16,
              Math.min(layerBevelThick, safeBevelSize * 1.5, layerDepth * 0.42),
            );
            if (minThicknessMetric < 1.05) {
              safeRoundedSide = false;
            }
          }
        }

        const geo = createCleanExtrudeGeometry(
          cleanShapes,
          {
            depth: layerDepth,
            bevelEnabled: safeBevelThick > 0.04 && safeBevelSize > 0.05,
            bevelThickness: safeBevelThick,
            bevelSize: safeBevelSize,
            bevelSegments: isCushion ? 14 : isCrisp ? 6 : elemBevelSegs,
            flushContourBevel: true,
            frontBevelEnabled: true,
            backBevelEnabled: isSegmentedMode,
            roundedSideProfile: safeRoundedSide,
            sculptMode: 'sculpted',
            sculptAmount: 0,
          },
          uvBounds,
        );

        const meshMats = layerAdded
          ? mats.map((m) => cloneZoneMat(m))
          : mats;
        const mesh = new THREE.Mesh(geo, meshMats);
        mesh.name = `${obj.name}_elem_${layer.role}_${lIdx}_${eIdx}`;
        mesh.userData.elementId = layer.id;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.position.z = layerZStart;

        innerGroup.add(mesh);
        layerAdded = true;
        totalMeshes += 1;
        const vCount = geo.getAttribute('position')?.count ?? 0;
        totalVertices += vCount;
        totalTriangles += Math.floor(vCount / 3);
      });

      if (!layerAdded) {
        disposeMaterialArray(mats);
      }
    });
  }

  if (safeExtrusion.centerAtOrigin && innerGroup.children.length > 0) {
    const box = new THREE.Box3().setFromObject(innerGroup);
    const center = new THREE.Vector3();
    box.getCenter(center);
    innerGroup.position.set(-center.x, -center.y, -center.z);
  }

  rootGroup.add(innerGroup);

  // Apply user X/Y/Z object transforms
  rootGroup.position.set(...obj.transform.position);
  rootGroup.rotation.set(
    THREE.MathUtils.degToRad(obj.transform.rotation[0]),
    THREE.MathUtils.degToRad(obj.transform.rotation[1]),
    THREE.MathUtils.degToRad(obj.transform.rotation[2]),
  );
  rootGroup.scale.set(...obj.transform.scale);

  rootGroup.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(rootGroup);
  const sizeVec = new THREE.Vector3();
  finalBox.getSize(sizeVec);

  return {
    group: rootGroup,
    stats: {
      vertices: totalVertices,
      triangles: totalTriangles,
      meshes: totalMeshes,
      size: [
        Number(sizeVec.x.toFixed(2)),
        Number(sizeVec.y.toFixed(2)),
        Number(sizeVec.z.toFixed(2)),
      ],
    },
  };
}

/**
 * Builds a straightened, true multi-layer 3D model from Gemini AI Pro 3D layer specs,
 * giving each part independent depth, Z-stack offset, smooth rounded bevel, soft dome puff,
 * and per-layer PBR material / studio gradient.
 */
function buildAiMultiLayerObject3D(
  obj: SceneObjectData,
  safeExtrusion: ReturnType<typeof clampExtrusionSettings>,
  isSoftwareGl: boolean,
  wireframe: boolean,
): BuiltObjectGroup {
  const rootGroup = new THREE.Group();
  rootGroup.name = obj.name;
  rootGroup.userData.objectId = obj.id;
  rootGroup.visible = obj.visible;

  const layers = obj.aiLayers ?? [];
  const parsedLayers = layers
    .map((layer) => ({
      layer,
      parsed: parseSvgToVectorEntries(buildSingleLayerSvg(layer)),
    }))
    .filter((entry) => entry.parsed.valid && entry.parsed.entries.length > 0);

  if (parsedLayers.length === 0) {
    return {
      group: rootGroup,
      stats: { vertices: 0, triangles: 0, meshes: 0, size: [0, 0, 0] },
    };
  }

  // Shared bounding box across all AI layers so every part aligns symmetrically
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of parsedLayers) {
    minX = Math.min(minX, item.parsed.bounds.minX);
    minY = Math.min(minY, item.parsed.bounds.minY);
    maxX = Math.max(maxX, item.parsed.bounds.maxX);
    maxY = Math.max(maxY, item.parsed.bounds.maxY);
  }
  const maxSpan = Math.max(maxX - minX, maxY - minY, 1);
  const scaleFactor = safeExtrusion.normalizeScale ? 44 / maxSpan : 1;
  const sharedUvBounds: PlanarUvBounds = {
    minX: minX * scaleFactor,
    maxX: maxX * scaleFactor,
    minY: minY * scaleFactor,
    maxY: maxY * scaleFactor,
  };

  // Global depth slider scales the entire multi-layer stack harmoniously
  const depthScale = Math.max(0.25, Math.min(4.0, safeExtrusion.depth / 8.5));
  const cornerSmoothness = Math.max(40, safeExtrusion.cornerSmoothness ?? 58);
  const bevelSegments = Math.max(10, safeExtrusion.bevelSegments || 10);

  const innerGroup = new THREE.Group();
  let totalVertices = 0;
  let totalTriangles = 0;
  let totalMeshes = 0;

  parsedLayers
    .slice()
    .sort((a, b) => a.layer.zOffset - b.layer.zOffset)
    .forEach(({ layer, parsed }, idx) => {
      if (layer.visible === false) return;
      const layerDepth = Math.max(0.55, layer.depth * depthScale);
      const bevelEnabled = safeExtrusion.bevelEnabled;
      const bevelThickness = bevelEnabled
        ? Math.min(layer.bevelThickness * Math.sqrt(depthScale), layerDepth * 0.44)
        : 0;
      const bevelSize = bevelEnabled
        ? Math.min(layer.bevelSize * Math.sqrt(depthScale), layerDepth * 0.52)
        : 0;

      const materials = createAiLayerMaterials(
        layer,
        obj.material,
        obj.colors,
        isSoftwareGl,
        wireframe,
      );

      if (layer.gradientEnabled && layer.gradientEnd) {
        const gradTex = createElementGradientTexture(
          layer.fill,
          layer.gradientEnd,
          layer.gradientAngle ?? 135,
          layer.blendMode ?? 'normal',
          layer.blendStrength ?? 1,
        );
        if (gradTex) {
          materials.forEach((m, mIdx) => {
            const mapCopy = mIdx === 0 ? gradTex : gradTex.clone();
            mapCopy.needsUpdate = true;
            m.map = mapCopy;
            m.color = new THREE.Color('#ffffff');
            const prev = Array.isArray(m.userData?.ownedMaps)
              ? (m.userData.ownedMaps as THREE.Texture[])
              : [];
            m.userData.ownedMaps = [...prev, mapCopy];
          });
        }
      }

      let layerAdded = false;
      parsed.entries.forEach((entry, eIdx) => {
        if (entry.isStrokeGeometry || entry.shapes.length === 0) return;
        const cleanShapes = entry.shapes.flatMap((s) =>
          prepareCleanScaledContourShapes(
            s,
            Math.max(20, safeExtrusion.curveSegments),
            scaleFactor,
            0,
            cornerSmoothness,
            true,
          ),
        );
        if (cleanShapes.length === 0) return;

        const geo = createCleanExtrudeGeometry(
          cleanShapes,
          {
            depth: layerDepth,
            bevelEnabled: bevelEnabled && bevelThickness > 0 && bevelSize > 0,
            bevelThickness,
            bevelSize,
            bevelSegments,
            flushContourBevel: true,
            sculptMode: 'soft-dome',
            sculptAmount: layer.puffAmount,
          },
          sharedUvBounds,
        );

        const meshMats = layerAdded
          ? materials.map((m) => {
              const cloned = m.clone();
              cloned.userData = {};
              return cloned;
            })
          : materials;
        const mesh = new THREE.Mesh(geo, meshMats);
        mesh.name = `${obj.name}_${layer.name}_${idx}_${eIdx}`;
        mesh.userData.elementId = layer.id;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.position.z = layer.zOffset * depthScale + idx * 0.04;

        innerGroup.add(mesh);
        layerAdded = true;
        totalMeshes += 1;
        const vCount = geo.getAttribute('position')?.count ?? 0;
        totalVertices += vCount;
        totalTriangles += Math.floor(vCount / 3);
      });

      if (!layerAdded) {
        disposeMaterialArray(materials);
      }
    });

  if (safeExtrusion.centerAtOrigin && innerGroup.children.length > 0) {
    const box = new THREE.Box3().setFromObject(innerGroup);
    const center = new THREE.Vector3();
    box.getCenter(center);
    innerGroup.position.set(-center.x, -center.y, -center.z);
  }

  rootGroup.add(innerGroup);
  rootGroup.position.set(...obj.transform.position);
  rootGroup.rotation.set(
    THREE.MathUtils.degToRad(obj.transform.rotation[0]),
    THREE.MathUtils.degToRad(obj.transform.rotation[1]),
    THREE.MathUtils.degToRad(obj.transform.rotation[2]),
  );
  rootGroup.scale.set(...obj.transform.scale);

  rootGroup.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(rootGroup);
  const sizeVec = new THREE.Vector3();
  finalBox.getSize(sizeVec);

  return {
    group: rootGroup,
    stats: {
      vertices: totalVertices,
      triangles: totalTriangles,
      meshes: totalMeshes,
      size: [
        Number(sizeVec.x.toFixed(2)),
        Number(sizeVec.y.toFixed(2)),
        Number(sizeVec.z.toFixed(2)),
      ],
    },
  };
}

/**
 * Turns a flat 2D triangle soup (e.g. from SVGLoader.pointsToStroke) into a real
 * double-capped 3D extruded solid with front cap, back cap, and perimeter side walls.
 */
function buildExtrudedRibbonFromFlatGeometry(
  flatGeo: THREE.BufferGeometry,
  depth: number,
): THREE.BufferGeometry {
  const nonIdx = flatGeo.index ? flatGeo.toNonIndexed() : flatGeo;
  const pos = nonIdx.getAttribute('position');
  const triCount = Math.floor(pos.count / 3);

  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outUvs: number[] = [];

  // Track boundary edges for side walls (edges appearing only once in triangle soup)
  const edgeMap = new Map<
    string,
    { x1: number; y1: number; x2: number; y2: number; count: number }
  >();

  const qKey = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`;

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const x0 = pos.getX(i0);
    const y0 = pos.getY(i0);
    const x1 = pos.getX(i0 + 1);
    const y1 = pos.getY(i0 + 1);
    const x2 = pos.getX(i0 + 2);
    const y2 = pos.getY(i0 + 2);

    // Ensure CCW winding for front cap (+Z)
    const cross = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    const pts =
      cross >= 0
        ? [
            [x0, y0],
            [x1, y1],
            [x2, y2],
          ]
        : [
            [x0, y0],
            [x2, y2],
            [x1, y1],
          ];

    // Front cap at z = depth
    for (const [vx, vy] of pts) {
      outPositions.push(vx, vy, depth);
      outNormals.push(0, 0, 1);
      outUvs.push(vx, vy);
    }

    // Back cap at z = 0 (reversed winding)
    for (const [vx, vy] of [pts[0], pts[2], pts[1]]) {
      outPositions.push(vx, vy, 0);
      outNormals.push(0, 0, -1);
      outUvs.push(vx, vy);
    }

    // Record directed edges for boundary wall extraction
    const edges: [[number, number], [number, number]][] = [
      [pts[0] as [number, number], pts[1] as [number, number]],
      [pts[1] as [number, number], pts[2] as [number, number]],
      [pts[2] as [number, number], pts[0] as [number, number]],
    ];
    for (const [a, b] of edges) {
      const ka = qKey(a[0], a[1]);
      const kb = qKey(b[0], b[1]);
      const undirected = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const existing = edgeMap.get(undirected);
      if (existing) {
        existing.count += 1;
      } else {
        edgeMap.set(undirected, {
          x1: a[0],
          y1: a[1],
          x2: b[0],
          y2: b[1],
          count: 1,
        });
      }
    }
  }

  // Extrude boundary edges into side wall quads
  edgeMap.forEach((edge) => {
    if (edge.count !== 1) return;
    const dx = edge.x2 - edge.x1;
    const dy = edge.y2 - edge.y1;
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal for CCW edge (dx, dy) is (dy, -dx)
    const nx = dy / len;
    const ny = -dx / len;

    // Tri 1
    outPositions.push(
      edge.x1,
      edge.y1,
      0,
      edge.x2,
      edge.y2,
      0,
      edge.x2,
      edge.y2,
      depth,
    );
    outNormals.push(nx, ny, 0, nx, ny, 0, nx, ny, 0);
    outUvs.push(0, 0, 1, 0, 1, 1);

    // Tri 2
    outPositions.push(
      edge.x1,
      edge.y1,
      0,
      edge.x2,
      edge.y2,
      depth,
      edge.x1,
      edge.y1,
      depth,
    );
    outNormals.push(nx, ny, 0, nx, ny, 0, nx, ny, 0);
    outUvs.push(0, 0, 1, 1, 0, 1);
  });

  if (nonIdx !== flatGeo) {
    nonIdx.dispose();
  }

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(outPositions, 3),
  );
  outGeo.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(outNormals, 3),
  );
  outGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUvs, 2));
  outGeo.computeBoundingBox();
  outGeo.computeBoundingSphere();
  return outGeo;
}

export function disposeObjectGroup(group: THREE.Group): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      disposeMaterialArray(child.material);
    }
  });
}
