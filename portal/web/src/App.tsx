import { motion, MotionConfig } from 'framer-motion';
import { Component, lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { PortalProvider, useMeta } from './lib/data';
import { FeedbackProvider } from './ui/feedback';
import { Icon } from './ui/Icon';
import { SkeletonCards } from './ui/primitives';

// Each page is its own chunk, loaded the first time it is opened.
const DeployPage = lazy(() => import('./pages/DeployPage'));
const RolloutPage = lazy(() => import('./pages/RolloutPage'));
const BranchesPage = lazy(() => import('./pages/BranchesPage'));
const HealthPage = lazy(() => import('./pages/HealthPage'));

const VIEWS = [
  { id: 'deploy', label: 'Deploy', title: 'Build & Deploy', Page: DeployPage },
  { id: 'rollout', label: 'Release rollout', title: 'Release rollout · Build & Deploy', Page: RolloutPage },
  { id: 'branches', label: 'Branch creation', title: 'Branch creation · Build & Deploy', Page: BranchesPage },
  { id: 'health', label: 'Health check', title: 'Health check · Build & Deploy', Page: HealthPage },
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
  useEffect(() => { document.querySelector('.tabs a[aria-current="page"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [view]);
  useEffect(() => { document.title = VIEWS.find((v) => v.id === view)!.title; }, [view]);

  return (
    <>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <TopBar view={view} />
      <main id="main" tabIndex={-1} style={{ display: 'contents', outline: 'none' }}>
        {VIEWS.map(({ id, Page }) => visited.has(id) && (
          <div className="page is-entering" key={id} hidden={view !== id}>
            <Suspense fallback={<PageLoading />}>
              <Page />
            </Suspense>
          </div>
        ))}
      </main>
    </>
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

function TopBar({ view }: { view: ViewId }) {
  const { meta, error, loading, reload } = useMeta();
  const name = meta?.user ? meta.user.fullName || meta.user.id : '';
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand-group">
          <div className="brand">
            <span className="tile" aria-hidden="true"><Icon name="rocket" size={17} /></span>
            <span className="brand-name">Build &amp; Deploy</span>
          </div>
          <nav className="tabs" aria-label="Pages">
            {VIEWS.map((v) => (
              <a key={v.id} href={`#${v.id}`} aria-current={view === v.id ? 'page' : undefined}>
                {view === v.id && <motion.span layoutId="tab-pill" className="tab-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
                {v.label}
              </a>
            ))}
          </nav>
        </div>
        <div className="top-right">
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
            <div className="user" title={`Signed in to Jenkins as ${name}`}>
              <span className="avatar">{initials}</span>
              <span className="user-name">{name.split(/\s+/)[0]}</span>
            </div>
          )}
        </div>
      </div>
    </header>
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
