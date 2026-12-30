import * as THREE from 'three';
import type { Primitive3dSpec, SceneObjectData } from '../types/studio';
import {
  blendHexColors,
  createElementGradientTexture,
} from '../utils/colorBlend';
import type { BuiltObjectGroup } from './geometryEngine';

function createGradientTexture(
  startHex: string,
  endHex: string,
  alongUOnly = false,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = alongUOnly ? 128 : 64;
  canvas.height = alongUOnly ? 16 : 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = alongUOnly
    ? ctx.createLinearGradient(0, 0, canvas.width, 0)
    : ctx.createLinearGradient(0, canvas.height, canvas.width, 0);
  grad.addColorStop(0, startHex);
  grad.addColorStop(1, endHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildPrimitiveMaterial(
  spec: Primitive3dSpec,
  obj: SceneObjectData,
  isSoftwareGl: boolean,
  wireframe: boolean,
): THREE.MeshPhysicalMaterial {
  const useSpecColor = obj.colors.useOriginalSvgColors;
  const baseHex = useSpecColor ? spec.color : obj.colors.frontColor;
  const gradEnd =
    useSpecColor && spec.gradientEnd && spec.gradientEnd !== spec.color
      ? spec.gradientEnd
      : obj.colors.gradientEnabled
        ? obj.colors.gradientEndColor
        : undefined;

  const isCustomPreset = obj.material.presetId === 'custom';
  const roughness = isCustomPreset ? obj.material.roughness : spec.roughness;
  const metalness = isCustomPreset ? obj.material.metalness : spec.metalness;
  const clearcoat = isCustomPreset ? obj.material.clearcoat : spec.clearcoat;
  const isTransparent = spec.opacity < 0.99 || obj.material.transparent;
  const opacity = Math.min(spec.opacity, obj.material.opacity);

  const params: THREE.MeshPhysicalMaterialParameters = {
    color: new THREE.Color(baseHex),
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness: Math.max(0.08, roughness * 0.55),
    opacity: isSoftwareGl && isTransparent ? Math.min(opacity, 0.55) : opacity,
    transparent: isTransparent,
    envMapIntensity: metalness > 0.5 ? 1.25 : 0.72,
    wireframe,
  };

  const ownedMaps: THREE.Texture[] = [];
  if (gradEnd) {
    const gradTex =
      spec.gradientEnabled !== undefined || spec.gradientAngle !== undefined || spec.blendMode !== undefined
        ? createElementGradientTexture(
            baseHex,
            gradEnd,
            spec.gradientAngle ?? 135,
            spec.blendMode ?? 'normal',
            spec.blendStrength ?? 1,
          )
        : createGradientTexture(baseHex, gradEnd, spec.kind === 'tube');
    if (gradTex) {
      params.map = gradTex;
      params.color = new THREE.Color('#ffffff');
      ownedMaps.push(gradTex);
    }
  } else if (
    spec.originalColor &&
    spec.blendMode &&
    spec.blendMode !== 'normal' &&
    (spec.blendStrength ?? 1) > 0
  ) {
    params.color = new THREE.Color(
      blendHexColors(
        spec.originalColor,
        baseHex,
        spec.blendMode,
        spec.blendStrength ?? 1,
      ),
    );
  }

  const mat = new THREE.MeshPhysicalMaterial(params);
  if (ownedMaps.length > 0) {
    mat.userData.ownedMaps = ownedMaps;
  }
  return mat;
}

/**
 * Watertight rounded dome hemisphere (like real 3D alarm clock bells & glossy caps).
 * Includes a subtle bottom fillet lip and flat sealed base so it looks solid from all 360° angles.
 */
function buildHemisphereGeometry(radius: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const segs = 24;
  // Flat base center -> outer bottom lip
  pts.push(new THREE.Vector2(0, -radius * 0.08));
  pts.push(new THREE.Vector2(radius * 0.94, -radius * 0.08));
  // Subtle rounded rim lip
  pts.push(new THREE.Vector2(radius, -radius * 0.02));
  // Smooth dome arc up to apex
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * (Math.PI * 0.5);
    pts.push(
      new THREE.Vector2(
        Math.cos(a) * radius,
        Math.sin(a) * radius,
      ),
    );
  }
  const geo = new THREE.LatheGeometry(pts, 48);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smooth filleted 3D rounded box (squircle/tablet/badge) built with ExtrudeGeometry bevels.
 */
function buildRoundedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  cornerRadius: number,
): THREE.ExtrudeGeometry {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(cornerRadius, hw * 0.9, hh * 0.9, depth * 0.45);
  const bevel = Math.min(r * 0.55, depth * 0.25, 1.4);
  const iw = Math.max(0.2, hw - bevel);
  const ih = Math.max(0.2, hh - bevel);
  const cr = Math.max(0.1, Math.min(r, iw * 0.9, ih * 0.9));

  const shape = new THREE.Shape();
  shape.moveTo(-iw + cr, -ih);
  shape.lineTo(iw - cr, -ih);
  shape.quadraticCurveTo(iw, -ih, iw, -ih + cr);
  shape.lineTo(iw, ih - cr);
  shape.quadraticCurveTo(iw, ih, iw - cr, ih);
  shape.lineTo(-iw + cr, ih);
  shape.quadraticCurveTo(-iw, ih, -iw, ih - cr);
  shape.lineTo(-iw, -ih + cr);
  shape.quadraticCurveTo(-iw, -ih, -iw + cr, -ih);

  const coreDepth = Math.max(0.2, depth - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: bevel > 0.04,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 10,
    curveSegments: 24,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

function buildMeshForPrimitive(
  spec: Primitive3dSpec,
  obj: SceneObjectData,
  isSoftwareGl: boolean,
  wireframe: boolean,
): THREE.Group {
  const holder = new THREE.Group();
  holder.name = spec.name;
  const mat = buildPrimitiveMaterial(spec, obj, isSoftwareGl, wireframe);

  const addMesh = (geo: THREE.BufferGeometry, nameSuffix = '') => {
    const isFirst = holder.children.length === 0;
    const partMat = isFirst ? mat : mat.clone();
    if (!isFirst) {
      partMat.userData = {};
    }
    const m = new THREE.Mesh(geo, partMat);
    m.name = nameSuffix ? `${spec.name}_${nameSuffix}` : spec.name;
    m.userData.elementId = spec.id;
    m.castShadow = true;
    m.receiveShadow = true;
    holder.add(m);
  };

  if (spec.kind === 'sphere') {
    addMesh(new THREE.SphereGeometry(spec.radius ?? 4, 48, 36));
  } else if (spec.kind === 'hemisphere') {
    addMesh(buildHemisphereGeometry(spec.radius ?? 5));
  } else if (spec.kind === 'torus') {
    const R = spec.radius ?? 8;
    const r = spec.tubeRadius ?? 1.8;
    const arcRad = THREE.MathUtils.degToRad(spec.arcDeg ?? 360);
    addMesh(new THREE.TorusGeometry(R, r, 32, 72, arcRad));
    // Add silky rounded spherical end-caps on open torus arcs
    if ((spec.arcDeg ?? 360) < 359) {
      const capStart = new THREE.SphereGeometry(r, 24, 18);
      capStart.translate(R, 0, 0);
      addMesh(capStart, 'capA');
      const capEnd = new THREE.SphereGeometry(r, 24, 18);
      capEnd.translate(Math.cos(arcRad) * R, Math.sin(arcRad) * R, 0);
      addMesh(capEnd, 'capB');
    }
  } else if (spec.kind === 'cylinder') {
    const rT = spec.radiusTop ?? spec.radius ?? 5;
    const rB = spec.radiusBottom ?? spec.radius ?? 5;
    const h = spec.height ?? 6;
    addMesh(new THREE.CylinderGeometry(rT, rB, h, 56, 1));
  } else if (spec.kind === 'capsule') {
    const r = spec.radius ?? 1.8;
    const h = spec.height ?? 6;
    addMesh(new THREE.CapsuleGeometry(r, h, 16, 32));
  } else if (spec.kind === 'roundedBox') {
    addMesh(
      buildRoundedBoxGeometry(
        spec.width ?? 12,
        spec.height ?? 12,
        spec.depth ?? 6,
        spec.cornerRadius ?? 2,
      ),
    );
  } else if (spec.kind === 'cone') {
    addMesh(new THREE.ConeGeometry(spec.radius ?? 3, spec.height ?? 6, 48, 1));
  } else if (spec.kind === 'tube' && spec.points && spec.points.length >= 2) {
    const vecs = spec.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const curve = new THREE.CatmullRomCurve3(vecs, Boolean(spec.closed), 'centripetal', 0.5);
    const r = spec.tubeRadius ?? 2;
    const tubularSegs = Math.max(48, vecs.length * 18);
    addMesh(new THREE.TubeGeometry(curve, tubularSegs, r, 28, Boolean(spec.closed)));
    if (!spec.closed) {
      const capStartColor = obj.colors.useOriginalSvgColors ? spec.color : obj.colors.frontColor;
      const capEndColor =
        obj.colors.useOriginalSvgColors && spec.gradientEnd && spec.gradientEnd !== spec.color
          ? spec.gradientEnd
          : obj.colors.gradientEnabled
            ? obj.colors.gradientEndColor
            : capStartColor;
      const hasGrad = Boolean(mat.map);
      const addCap = (geo: THREE.BufferGeometry, nameSuffix: string, capHex: string) => {
        if (!hasGrad) {
          addMesh(geo, nameSuffix);
          return;
        }
        const capMat = mat.clone();
        capMat.map = null;
        capMat.color = new THREE.Color(capHex);
        capMat.userData = {};
        capMat.needsUpdate = true;
        const m = new THREE.Mesh(geo, capMat);
        m.name = `${spec.name}_${nameSuffix}`;
        m.userData.elementId = spec.id;
        m.castShadow = true;
        m.receiveShadow = true;
        holder.add(m);
      };
      const capA = new THREE.SphereGeometry(r, 24, 18);
      capA.translate(vecs[0].x, vecs[0].y, vecs[0].z);
      addCap(capA, 'capStart', capStartColor);
      const last = vecs[vecs.length - 1];
      const capB = new THREE.SphereGeometry(r, 24, 18);
      capB.translate(last.x, last.y, last.z);
      addCap(capB, 'capEnd', capEndColor);
    }
  }

  if (holder.children.length === 0) {
    const owned = mat.userData?.ownedMaps as THREE.Texture[] | undefined;
    owned?.forEach((t) => t.dispose());
    mat.dispose();
  }

  holder.position.set(...spec.position);
  holder.rotation.set(
    THREE.MathUtils.degToRad(spec.rotation[0]),
    THREE.MathUtils.degToRad(spec.rotation[1]),
    THREE.MathUtils.degToRad(spec.rotation[2]),
  );
  holder.scale.set(...spec.scale);
  return holder;
}

/**
 * Builds an authentic, solid, volumetric Three.js 3D object from real 3D primitives
 * (spheres, hemispheres, toruses, cylinders, capsules, rounded boxes, cones, tubes).
 * Zero flat extrusion slabs, zero polythene wrinkling, and true 360° studio shading.
 */
export function buildPrimitive3dObjectGroup(
  obj: SceneObjectData,
  isSoftwareGl: boolean,
  wireframe: boolean,
): BuiltObjectGroup {
  const rootGroup = new THREE.Group();
  rootGroup.name = obj.name;
  rootGroup.userData.objectId = obj.id;
  rootGroup.visible = obj.visible;

  const primitives = obj.primitives ?? [];
  if (primitives.length === 0) {
    return {
      group: rootGroup,
      stats: { vertices: 0, triangles: 0, meshes: 0, size: [0, 0, 0] },
    };
  }

  const innerGroup = new THREE.Group();
  innerGroup.name = `${obj.name}_primitives`;

  let totalVertices = 0;
  let totalTriangles = 0;
  let totalMeshes = 0;

  for (const spec of primitives) {
    if (spec.visible === false) continue;
    const part = buildMeshForPrimitive(spec, obj, isSoftwareGl, wireframe);
    innerGroup.add(part);
    part.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        totalMeshes += 1;
        const pos = child.geometry.getAttribute('position');
        if (pos) totalVertices += pos.count;
        const idx = child.geometry.index;
        totalTriangles += idx ? Math.floor(idx.count / 3) : Math.floor((pos?.count ?? 0) / 3);
      }
    });
  }

  // Normalize & center cleanly inside the ~42-unit studio viewport
  innerGroup.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(innerGroup);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  const maxSpan = Math.max(rawSize.x, rawSize.y, rawSize.z, 1);
  if (obj.extrusion.normalizeScale) {
    const fitScale = 40 / maxSpan;
    innerGroup.scale.setScalar(fitScale);
    rawCenter.multiplyScalar(fitScale);
  }
  if (obj.extrusion.centerAtOrigin) {
    innerGroup.position.set(-rawCenter.x, -rawCenter.y, -rawCenter.z);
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
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  return {
    group: rootGroup,
    stats: {
      vertices: totalVertices,
      triangles: totalTriangles,
      meshes: totalMeshes,
      size: [
        Number(finalSize.x.toFixed(2)),
        Number(finalSize.y.toFixed(2)),
        Number(finalSize.z.toFixed(2)),
      ],
    },
  };
}
