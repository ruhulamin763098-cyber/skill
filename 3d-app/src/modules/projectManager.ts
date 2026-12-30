import type { StudioPreferences, StudioProject } from '../types/studio';
import { createDefaultPreferences } from '../data/presets';
import { validateProjectImport } from '../utils/validation';

const DB_NAME = 'ruhulpro_vector_3d_studio_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_PREFS = 'preferences';
const PREFS_KEY = 'studio_preferences';

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PREFS)) {
        db.createObjectStore(STORE_PREFS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

export async function saveProjectToDb(project: StudioProject): Promise<void> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(structuredClone(project));
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save project to IndexedDB.'));
    };
  });
}

export async function loadProjectFromDb(
  id: string,
): Promise<StudioProject | null> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StudioProject | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to load project from IndexedDB.'));
    };
  });
}

export async function listProjectsFromDb(): Promise<StudioProject[]> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => {
      db.close();
      const items = (req.result as StudioProject[]) ?? [];
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to list saved projects.'));
    };
  });
}

export async function deleteProjectFromDb(id: string): Promise<void> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to delete project.'));
    };
  });
}

export async function savePreferencesToDb(
  prefs: StudioPreferences,
): Promise<void> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PREFS, 'readwrite');
    tx.objectStore(STORE_PREFS).put(structuredClone(prefs), PREFS_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save studio preferences.'));
    };
  });
}

export async function loadPreferencesFromDb(): Promise<StudioPreferences> {
  try {
    const db = await openStudioDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_PREFS, 'readonly');
      const req = tx.objectStore(STORE_PREFS).get(PREFS_KEY);
      req.onsuccess = () => {
        db.close();
        const found = req.result as StudioPreferences | undefined;
        resolve(found ? { ...createDefaultPreferences(), ...found } : createDefaultPreferences());
      };
      req.onerror = () => {
        db.close();
        resolve(createDefaultPreferences());
      };
    });
  } catch {
    return createDefaultPreferences();
  }
}

export function exportProjectConfigJson(project: StudioProject): Blob {
  const json = JSON.stringify(project, null, 2);
  return new Blob([json], { type: 'application/json' });
}

export function parseImportedProjectJson(rawText: string): StudioProject {
  const parsed = JSON.parse(rawText);
  if (!validateProjectImport(parsed)) {
    throw new Error('Invalid SKILL ITBT project configuration JSON file.');
  }
  return {
    ...parsed,
    id: parsed.id || `proj-${Date.now()}`,
    updatedAt: Date.now(),
    createdAt: parsed.createdAt || Date.now(),
  };
}
