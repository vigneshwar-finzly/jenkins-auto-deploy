import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api } from './api';
import { isActive } from './format';
import type { Meta, Rollout, Run } from './types';

// ======================= shared clocks =======================
// One interval per period, shared by every component that shows a live time ("Running · 1m 20s", "3m ago").
interface Clock { listeners: Set<() => void>; timer?: number; now: number; subscribe: (cb: () => void) => () => void; read: () => number }
const clocks = new Map<number, Clock>();
function clock(ms: number): Clock {
  let c = clocks.get(ms);
  if (!c) {
    const made: Clock = {
      listeners: new Set(),
      now: Date.now(),
      // These two functions must keep their identity: useSyncExternalStore resubscribes whenever `subscribe` changes.
      subscribe: (cb) => {
        made.listeners.add(cb);
        if (made.listeners.size === 1) {
          made.now = Date.now();
          made.timer = window.setInterval(() => { made.now = Date.now(); made.listeners.forEach((l) => l()); }, ms);
        }
        return () => {
          made.listeners.delete(cb);
          if (!made.listeners.size) window.clearInterval(made.timer);
        };
      },
      read: () => made.now,
    };
    c = made;
    clocks.set(ms, made);
  }
  return c;
}
export function useNow(ms: number): number {
  const c = clock(ms);
  return useSyncExternalStore(c.subscribe, c.read);
}

// ======================= meta =======================
interface MetaState { meta: Meta | null; error: string; loading: boolean; reload: () => void }
const MetaContext = createContext<MetaState | null>(null);

export function useMeta(): MetaState {
  const v = useContext(MetaContext);
  if (!v) throw new Error('useMeta outside <PortalProvider>');
  return v;
}
/** For components rendered only after meta has loaded. */
export function useLoadedMeta(): Meta {
  const { meta } = useMeta();
  if (!meta) throw new Error('Meta not loaded');
  return meta;
}

// ======================= runs & rollouts =======================
interface RunsState { runs: Run[]; rollouts: Rollout[]; loaded: boolean; byId: Map<string, Run> }
const RunsContext = createContext<RunsState | null>(null);
const RefreshContext = createContext<(() => Promise<void>) | null>(null);

export const useRuns = () => {
  const v = useContext(RunsContext);
  if (!v) throw new Error('useRuns outside <PortalProvider>');
  return v;
};
export const useRefreshRuns = () => {
  const v = useContext(RefreshContext);
  if (!v) throw new Error('useRefreshRuns outside <PortalProvider>');
  return v;
};

// Keep the previous object when a poll returns identical data, so memoised cards don't re-render and open menus,
// scroll positions and animations aren't disturbed by a refresh that changed nothing.
function share<T extends { id: string }>(prev: T[], next: T[]): T[] {
  const old = new Map(prev.map((x) => [x.id, JSON.stringify(x)]));
  const oldObj = new Map(prev.map((x) => [x.id, x]));
  let same = prev.length === next.length;
  const merged = next.map((x, i) => {
    const hit = old.get(x.id) === JSON.stringify(x) ? oldObj.get(x.id)! : x;
    if (same && prev[i] !== hit) same = false;
    return hit;
  });
  return same ? prev : merged;
}

export function PortalProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState('');
  const [metaLoading, setMetaLoading] = useState(true);
  const [runs, setRuns] = useState<Run[]>([]);
  const [rollouts, setRollouts] = useState<Rollout[]>([]);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    setMetaLoading(true);
    setMetaError('');
    try {
      setMeta(await api<Meta>('/api/meta'));
    } catch (err) {
      setMetaError((err as Error).message);
    } finally {
      setMetaLoading(false);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const refresh = useCallback(async () => {
    try {
      const [r, ro] = await Promise.all([api<Run[]>('/api/runs'), api<Rollout[]>('/api/rollouts')]);
      setRuns((prev) => share(prev, r));
      setRollouts((prev) => share(prev, ro));
      setLoaded(true);
    } catch {
      /* the next poll tries again */
    }
  }, []);

  // Polls the local portal server only (never Jenkins): fast while anything runs, slow when idle or in a background tab.
  const anyActive = runs.some(isActive);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(async () => {
        await refresh();
        if (!stop) schedule();
      }, document.hidden ? 20000 : anyActive ? 3000 : 15000);
    };
    const onVisible = () => {
      if (document.hidden) return;
      window.clearTimeout(timer);
      void refresh().then(() => { if (!stop) schedule(); });
    };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => { stop = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh, anyActive]);

  const metaValue = useMemo(() => ({ meta, error: metaError, loading: metaLoading, reload: () => void reload() }), [meta, metaError, metaLoading, reload]);
  const runsValue = useMemo(() => ({ runs, rollouts, loaded, byId: new Map(runs.map((r) => [r.id, r])) }), [runs, rollouts, loaded]);

  return (
    <MetaContext.Provider value={metaValue}>
      <RefreshContext.Provider value={refresh}>
        <RunsContext.Provider value={runsValue}>{children}</RunsContext.Provider>
      </RefreshContext.Provider>
    </MetaContext.Provider>
  );
}
