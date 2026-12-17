import { useCallback, useEffect, useState } from 'react';
import {
  getLoopPreference,
  LOOP_STORAGE_KEY,
  setLoopPreference,
  subscribePreferences,
} from '../../core/storage/preferencesStore';

export { LOOP_STORAGE_KEY };

export function useLoopPreference(): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [loop, setLoopState] = useState<boolean>(getLoopPreference);

  useEffect(() => {
    return subscribePreferences(({ preferences }) => {
      setLoopState(preferences.clipLoopEnabled);
    });
  }, []);

  const setLoop = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setLoopState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      setLoopPreference(resolved, 'local');
      return resolved;
    });
  }, []);

  return [loop, setLoop];
}
