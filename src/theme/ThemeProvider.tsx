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
    const themeColor = resolved === 'dark' ? '#131416' : '#f5f4f0';
    const metaTags = document.querySelectorAll('meta[name="theme-color"]');
    if (metaTags.length > 0) {
      metaTags.forEach((meta) => {
        meta.setAttribute('content', themeColor);
      });
    } else {
      const meta = document.createElement('meta');
      meta.name = 'theme-color';
      meta.content = themeColor;
      document.head.appendChild(meta);
    }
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
