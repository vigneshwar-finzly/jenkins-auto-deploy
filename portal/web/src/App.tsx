import { motion, MotionConfig } from 'framer-motion';
import { Component, lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { PortalProvider, useMeta } from './lib/data';
import { FeedbackProvider } from './ui/feedback';
import { Icon, type IconName } from './ui/Icon';
import { SkeletonCards } from './ui/primitives';

// Each page is its own chunk, loaded the first time it is opened.
const loaders = {
  deploy: () => import('./pages/DeployPage'),
  rollout: () => import('./pages/RolloutPage'),
  branches: () => import('./pages/BranchesPage'),
  health: () => import('./pages/HealthPage'),
};
const DeployPage = lazy(loaders.deploy);
const RolloutPage = lazy(loaders.rollout);
const BranchesPage = lazy(loaders.branches);
const HealthPage = lazy(loaders.health);

const VIEWS = [
  { id: 'deploy', label: 'Deploy', icon: 'rocket', title: 'Build & Deploy', Page: DeployPage },
  { id: 'rollout', label: 'Release rollout', icon: 'layers', title: 'Release rollout · Build & Deploy', Page: RolloutPage },
  { id: 'branches', label: 'Branch creation', icon: 'branch', title: 'Branch creation · Build & Deploy', Page: BranchesPage },
  { id: 'health', label: 'Health check', icon: 'pulse', title: 'Health check · Build & Deploy', Page: HealthPage },
] as const;
type ViewId = (typeof VIEWS)[number]['id'];

// Hash routing keeps every old bookmark (#rollout, #health, …) working and needs no server-side fallback.
const readView = (): ViewId => {
  const v = location.hash.slice(1);
  return (VIEWS.find((x) => x.id === v)?.id ?? 'deploy') as ViewId;
};
const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
const useView = () => useSyncExternalStore(subscribeHash, readView);

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <FeedbackProvider>
          <PortalProvider>
            <Shell />
          </PortalProvider>
        </FeedbackProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}

function Shell() {
  const view = useView();
  // A page is mounted the first time it is visited and then kept (hidden), so its form, selection and scroll survive tab switches.
  const [visited, setVisited] = useState<Set<ViewId>>(() => new Set([view]));
  useEffect(() => { setVisited((v) => (v.has(view) ? v : new Set(v).add(view))); }, [view]);
  useEffect(() => { document.querySelector('.side-nav a[aria-current="page"]')?.scrollIntoView({ block: 'nearest' }); }, [view]);
  useEffect(() => { document.title = VIEWS.find((v) => v.id === view)!.title; }, [view]);

  // Warm the other page chunks once the first page has painted and the browser is idle, so switching never shows a spinner.
  useEffect(() => {
    const warm = () => (Object.keys(loaders) as ViewId[]).forEach((k, i) => window.setTimeout(() => void loaders[k](), i * 150));
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(warm, { timeout: 3000 });
    else window.setTimeout(warm, 1200);
  }, []);

  // 1-4 switch pages, "/" focuses the visible page's search box. Ignored while typing or with a modifier held.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest('[role="dialog"], [role="listbox"], [role="menu"]'))) return;
      const n = Number(e.key);
      if (n >= 1 && n <= VIEWS.length) { location.hash = VIEWS[n - 1].id; e.preventDefault(); return; }
      if (e.key === '/') {
        const input = document.querySelector<HTMLInputElement>('.page:not([hidden]) .tool-search input');
        if (input) { input.focus(); e.preventDefault(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <Sidebar view={view} />
      <div className="main">
        <main id="main" tabIndex={-1} style={{ display: 'contents', outline: 'none' }}>
          {VIEWS.map(({ id, Page }) => visited.has(id) && (
            <div className="page is-entering" key={id} hidden={view !== id}>
              <Suspense fallback={<PageLoading />}>
                <Page />
              </Suspense>
            </div>
          ))}
        </main>
      </div>
    </div>
  );
}

function PageLoading() {
  return (
    <div className="layout" role="status" aria-label="Loading">
      <div className="card"><div className="skeleton" style={{ height: 36, marginBottom: 14 }} /><div className="skeleton" style={{ height: 40, marginBottom: 14 }} /><div className="skeleton" style={{ height: 40 }} /></div>
      <SkeletonCards />
    </div>
  );
}

function Sidebar({ view }: { view: ViewId }) {
  const { meta, error, loading, reload } = useMeta();
  const name = meta?.user ? meta.user.fullName || meta.user.id : '';
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <aside className="sidebar">
      <div className="side-brand">
        <span className="brand-mark" aria-hidden="true"><Icon name="rocket" size={15} /></span>
        <div className="brand-text">
          <strong>Build &amp; Deploy</strong>
          <span>Jenkins control room</span>
        </div>
      </div>
      <div className="side-section" aria-hidden="true">Workspace</div>
      <nav className="side-nav" aria-label="Pages">
        {VIEWS.map((v) => (
          <a key={v.id} href={`#${v.id}`} aria-current={view === v.id ? 'page' : undefined} aria-keyshortcuts={String(VIEWS.indexOf(v) + 1)} title={`${v.label} (${VIEWS.indexOf(v) + 1})`} onMouseEnter={() => void loaders[v.id]()}>
            {view === v.id && <motion.span layoutId="nav-pill" className="nav-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
            <Icon name={v.icon as IconName} size={16} />
            {v.label}
          </a>
        ))}
      </nav>
      <div className="side-foot">
        <div className="conn" aria-live="polite" title={meta ? 'Connected to Jenkins' : undefined}>
          <span className={`dot ${meta ? 'ok' : error ? 'bad' : ''}`} />
          {meta ? (
            <span className="host">{meta.jenkinsUrl.replace(/^https?:\/\//, '')}</span>
          ) : error ? (
            <span className="host">
              Jenkins unreachable <button type="button" className="btn-link" onClick={reload}>Retry</button>
            </span>
          ) : (
            <span className="host">{loading ? 'Connecting…' : ''}</span>
          )}
        </div>
        {meta?.user && (
          <div className="side-user" title={`Signed in to Jenkins as ${name}`}>
            <span className="avatar">{initials}</span>
            <span className="user-name">{name}</span>
          </div>
        )}
      </div>
    </aside>
  );
}

// A render error should never leave a blank page.
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card fatal" role="alert">
        <h1>Something went wrong</h1>
        <p>{this.state.error.message}</p>
        <button type="button" className="btn is-primary" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}
