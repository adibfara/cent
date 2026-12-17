import { useCallback, useState } from 'react';

export const LOOP_STORAGE_KEY = 'ssb-studio:clip-loop-enabled';

function readStoredLoop(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(LOOP_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function useLoopPreference(): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [loop, setLoopState] = useState<boolean>(readStoredLoop);

  const setLoop = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setLoopState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      try {
        window.localStorage.setItem(LOOP_STORAGE_KEY, String(resolved));
      } catch {
        // ignore storage errors
      }
      return resolved;
    });
  }, []);

  return [loop, setLoop];
}
