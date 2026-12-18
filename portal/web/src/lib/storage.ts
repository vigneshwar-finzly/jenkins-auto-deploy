import { useCallback, useState } from 'react';

// localStorage keys are unchanged from the previous UI, so saved choices (project, environment, …) carry over.
export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(key);
      return v ? (JSON.parse(v) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* private mode / quota: choices just aren't remembered */
    }
  },
};

export function usePersisted<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => store.get(key, fallback));
  const set = useCallback((v: T) => {
    setValue(v);
    store.set(key, v);
  }, [key]);
  return [value, set];
}
