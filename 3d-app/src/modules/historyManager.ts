import type { ProjectSnapshot } from '../types/studio';

export interface HistoryState {
  past: ProjectSnapshot[];
  present: ProjectSnapshot;
  future: ProjectSnapshot[];
  maxEntries: number;
}

export function cloneSnapshot(snapshot: ProjectSnapshot): ProjectSnapshot {
  return structuredClone(snapshot);
}

export function createHistoryState(
  initial: ProjectSnapshot,
  maxEntries = 40,
): HistoryState {
  return {
    past: [],
    present: cloneSnapshot(initial),
    future: [],
    maxEntries,
  };
}

export function pushHistoryState(
  state: HistoryState,
  next: ProjectSnapshot,
): HistoryState {
  const past = [...state.past, cloneSnapshot(state.present)];
  if (past.length > state.maxEntries) {
    past.shift();
  }
  return {
    ...state,
    past,
    present: cloneSnapshot(next),
    future: [],
  };
}

export function undoHistory(state: HistoryState): HistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  return {
    ...state,
    past: nextPast,
    present: cloneSnapshot(previous),
    future: [cloneSnapshot(state.present), ...state.future],
  };
}

export function redoHistory(state: HistoryState): HistoryState {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  const nextFuture = state.future.slice(1);
  return {
    ...state,
    past: [...state.past, cloneSnapshot(state.present)],
    present: cloneSnapshot(next),
    future: nextFuture,
  };
}

export function canUndo(state: HistoryState): boolean {
  return state.past.length > 0;
}

export function canRedo(state: HistoryState): boolean {
  return state.future.length > 0;
}
