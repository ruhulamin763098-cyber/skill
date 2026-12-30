import type { BackgroundMode, BackgroundSettings, StudioTheme } from '../types/studio';

export const THEME_STORAGE_KEY = 'skill_itbt_3der_theme';
export const DARK_STUDIO_FLOOR_COLOR = '#11141b';
export const LIGHT_STUDIO_FLOOR_COLOR = '#cfd6e2';

export function normalizeStudioTheme(raw: unknown): StudioTheme {
  return raw === 'light' ? 'light' : 'dark';
}

export function toggleStudioTheme(current: StudioTheme): StudioTheme {
  return current === 'dark' ? 'light' : 'dark';
}

/**
 * Keeps default dark/light studio backdrops harmonized with the active UI theme
 * without overriding custom solid colors, transparent mode, or studio environment.
 */
export function resolveNextBackgroundModeForTheme(
  currentBgMode: BackgroundMode,
  nextTheme: StudioTheme,
): BackgroundMode | null {
  if (nextTheme === 'light') {
    if (currentBgMode === 'dark-gray' || currentBgMode === 'pure-black') {
      return 'light-gray';
    }
    return null;
  }
  if (currentBgMode === 'light-gray' || currentBgMode === 'pure-white') {
    return 'dark-gray';
  }
  return null;
}

export function harmonizeBackgroundForTheme(
  currentBg: BackgroundSettings,
  nextTheme: StudioTheme,
): BackgroundSettings {
  const nextMode = resolveNextBackgroundModeForTheme(currentBg.mode, nextTheme);
  if (!nextMode) return currentBg;
  return {
    ...currentBg,
    mode: nextMode,
    floorColor:
      nextTheme === 'light'
        ? LIGHT_STUDIO_FLOOR_COLOR
        : DARK_STUDIO_FLOOR_COLOR,
  };
}
