import type { SceneObjectData } from '../types/studio';

export interface DeleteElementResult {
  object: SceneObjectData;
  deletedName: string;
  nextElementId: string | null;
}

export type DeleteElementOutcome =
  | { ok: true; result: DeleteElementResult }
  | { ok: false; reason: 'not-deletable' | 'last-part' | 'not-found' };

/**
 * Lists all removable sub-part IDs on a 3D scene object (never includes 'base-body').
 */
export function getDeletableElementIds(obj: SceneObjectData): string[] {
  if (obj.primitives && obj.primitives.length > 0) {
    return obj.primitives.map((p) => p.id);
  }
  if (obj.aiLayers && obj.aiLayers.length > 0) {
    return obj.aiLayers.map((l) => l.id);
  }
  if (obj.elementLayers && obj.elementLayers.length > 0) {
    return obj.elementLayers.map((l) => l.id);
  }
  if (!obj.imageAsset && obj.metadata.shapes.length > 0) {
    return obj.metadata.shapes
      .filter((s) => !obj.shapeOverrides?.[s.index]?.deleted)
      .map((s) => `shape-${s.index}`);
  }
  return [];
}

/**
 * Returns true if the given elementId refers to a removable sub-part on the object.
 */
export function isElementIdDeletable(
  obj: SceneObjectData | null | undefined,
  elementId: string | null | undefined,
): boolean {
  if (!obj || !elementId || elementId === 'base-body') return false;
  return getDeletableElementIds(obj).includes(elementId);
}

/**
 * Pure, immutable removal of a single 3D part from a SceneObjectData.
 * - elementLayers, primitives, aiLayers are removed from their array (undo restores full snapshot).
 * - SVG shapes are soft-marked deleted in shapeOverrides so sibling shape indices remain stable.
 */
export function deleteElementFromObject(
  obj: SceneObjectData,
  elementId: string,
): DeleteElementOutcome {
  if (!elementId || elementId === 'base-body') {
    return { ok: false, reason: 'not-deletable' };
  }

  // 1. Extracted raised 3D elements on image-backed models (can remove all; base body remains)
  if (obj.elementLayers && obj.elementLayers.length > 0) {
    const idx = obj.elementLayers.findIndex((l) => l.id === elementId);
    if (idx !== -1) {
      const removed = obj.elementLayers[idx];
      const nextLayers = obj.elementLayers.filter((l) => l.id !== elementId);
      const nextElementId =
        nextLayers[Math.min(idx, nextLayers.length - 1)]?.id ??
        (obj.imageAsset ? 'base-body' : null);
      return {
        ok: true,
        result: {
          object: {
            ...obj,
            elementLayers: nextLayers.length > 0 ? nextLayers : undefined,
          },
          deletedName: removed.name,
          nextElementId,
        },
      };
    }
  }

  // 2. Primitive 3D parts (keep at least 1 so model never falls back to empty SVG)
  if (obj.primitives && obj.primitives.length > 0) {
    const idx = obj.primitives.findIndex((p) => p.id === elementId);
    if (idx !== -1) {
      if (obj.primitives.length <= 1) {
        return { ok: false, reason: 'last-part' };
      }
      const removed = obj.primitives[idx];
      const nextPrims = obj.primitives.filter((p) => p.id !== elementId);
      const nextElementId =
        nextPrims[Math.min(idx, nextPrims.length - 1)]?.id ?? null;
      return {
        ok: true,
        result: {
          object: {
            ...obj,
            primitives: nextPrims,
          },
          deletedName: removed.name,
          nextElementId,
        },
      };
    }
  }

  // 3. Multi-layer AI 3D parts (keep at least 1)
  if (obj.aiLayers && obj.aiLayers.length > 0) {
    const idx = obj.aiLayers.findIndex((l) => l.id === elementId);
    if (idx !== -1) {
      if (obj.aiLayers.length <= 1) {
        return { ok: false, reason: 'last-part' };
      }
      const removed = obj.aiLayers[idx];
      const nextLayers = obj.aiLayers.filter((l) => l.id !== elementId);
      const nextElementId =
        nextLayers[Math.min(idx, nextLayers.length - 1)]?.id ?? null;
      return {
        ok: true,
        result: {
          object: {
            ...obj,
            aiLayers: nextLayers,
          },
          deletedName: removed.name,
          nextElementId,
        },
      };
    }
  }

  // 4. Vector SVG shapes (keep at least 1 visible/non-deleted shape)
  if (!obj.imageAsset && elementId.startsWith('shape-')) {
    const shapeIndex = Number.parseInt(elementId.slice('shape-'.length), 10);
    if (Number.isFinite(shapeIndex)) {
      const remaining = obj.metadata.shapes.filter(
        (s) => !obj.shapeOverrides?.[s.index]?.deleted,
      );
      const pos = remaining.findIndex((s) => s.index === shapeIndex);
      if (pos !== -1) {
        if (remaining.length <= 1) {
          return { ok: false, reason: 'last-part' };
        }
        const nextOverrides = {
          ...(obj.shapeOverrides ?? {}),
          [shapeIndex]: {
            ...(obj.shapeOverrides?.[shapeIndex] ?? {}),
            visible: false,
            deleted: true,
          },
        };
        const afterDelete = remaining.filter((s) => s.index !== shapeIndex);
        const nextShape = afterDelete[Math.min(pos, afterDelete.length - 1)];
        return {
          ok: true,
          result: {
            object: {
              ...obj,
              shapeOverrides: nextOverrides,
            },
            deletedName: `Shape #${shapeIndex + 1}`,
            nextElementId: nextShape ? `shape-${nextShape.index}` : null,
          },
        };
      }
    }
  }

  return { ok: false, reason: 'not-found' };
}
