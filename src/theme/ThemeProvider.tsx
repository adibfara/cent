import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  getThemePreference,
  setThemePreference,
  subscribePreferences,
  THEME_STORAGE_KEY,
} from '../core/storage/preferencesStore';
import type { ThemePreference } from '../core/storage/types';

export type { ThemePreference };
export { THEME_STORAGE_KEY };

interface ThemeContextValue {
  preference: ThemePreference;
  resolved: 'light' | 'dark';
  setPreference: (pref: ThemePreference) => void;
  cycleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  preference: 'light',
  resolved: 'light',
  setPreference: () => {},
  cycleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(getThemePreference);

  useEffect(() => {
    return subscribePreferences(({ preferences }) => {
      setPreferenceState(preferences.theme);
    });
  }, []);

  const resolved = preference;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved);
  }, [resolved]);

  const setPreference = (pref: ThemePreference) => {
    setPreferenceState(pref);
    setThemePreference(pref, 'local');
  };

  const cycleTheme = () => {
    setPreference(preference === 'dark' ? 'light' : 'dark');
  };

  return (
    <ThemeContext.Provider value={{ preference, resolved, setPreference, cycleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
