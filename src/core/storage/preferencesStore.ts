import type { SessionMode } from '../types/progress';
import type { ThemePreference, UserPreferences } from './types';

export const THEME_STORAGE_KEY = 'accent-trainer-theme';
export const SESSION_MODE_STORAGE_KEY = 'ssb-studio:session-mode';
export const LOOP_STORAGE_KEY = 'ssb-studio:clip-loop-enabled';

export type PreferenceKey =
  | typeof THEME_STORAGE_KEY
  | typeof SESSION_MODE_STORAGE_KEY
  | typeof LOOP_STORAGE_KEY;

export interface PreferenceChangeEvent {
  preferences: UserPreferences;
  source: 'local' | 'remote';
}

type PreferenceListener = (event: PreferenceChangeEvent) => void;

const listeners = new Set<PreferenceListener>();

function safeGetItem(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors
  }
}

export function getThemePreference(): ThemePreference {
  const saved = safeGetItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'light';
}

export function getSessionModePreference(): SessionMode {
  const saved = safeGetItem(SESSION_MODE_STORAGE_KEY);
  if (saved === 'express' || saved === 'standard') return saved;
  return 'standard';
}

export function getLoopPreference(): boolean {
  return safeGetItem(LOOP_STORAGE_KEY) === 'true';
}

export function getPreferences(): UserPreferences {
  return {
    theme: getThemePreference(),
    sessionMode: getSessionModePreference(),
    clipLoopEnabled: getLoopPreference(),
  };
}

function notify(source: 'local' | 'remote'): void {
  const snapshot = getPreferences();
  for (const listener of listeners) {
    try {
      listener({ preferences: snapshot, source });
    } catch {
      // ignore subscriber errors
    }
  }
}

export function setThemePreference(
  pref: ThemePreference,
  source: 'local' | 'remote' = 'local',
): void {
  safeSetItem(THEME_STORAGE_KEY, pref);
  notify(source);
}

export function setSessionModePreference(
  mode: SessionMode,
  source: 'local' | 'remote' = 'local',
): void {
  safeSetItem(SESSION_MODE_STORAGE_KEY, mode);
  notify(source);
}

export function setLoopPreference(
  enabled: boolean,
  source: 'local' | 'remote' = 'local',
): void {
  safeSetItem(LOOP_STORAGE_KEY, String(enabled));
  notify(source);
}

export function setPreferences(
  next: Partial<UserPreferences>,
  options: { source?: 'local' | 'remote' } = {},
): void {
  const source = options.source ?? 'local';
  if (next.theme !== undefined) {
    safeSetItem(THEME_STORAGE_KEY, next.theme);
  }
  if (next.sessionMode !== undefined) {
    safeSetItem(SESSION_MODE_STORAGE_KEY, next.sessionMode);
  }
  if (next.clipLoopEnabled !== undefined) {
    safeSetItem(LOOP_STORAGE_KEY, String(next.clipLoopEnabled));
  }
  notify(source);
}

export function subscribePreferences(listener: PreferenceListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
