import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BuildParamFields, useBuildParams } from '../components/BuildOptions';
import { Checklist, type ChecklistGroup } from '../components/Checklist';
import { StatChips } from '../components/shared';
import { expandRollout, ROLLOUT_MODE_LABEL, RolloutList, useRolloutCount } from '../components/RolloutList';
import { api, enc, post } from '../lib/api';
import { ago, plural, resultTone, snapshotFor } from '../lib/format';
import { useLoadedMeta, useMeta, useRefreshRuns } from '../lib/data';
import { store } from '../lib/storage';
import type { ReleaseApp, ReleaseBranch, Rollout, RolloutMode, ScanGroupResult } from '../lib/types';
import { Combobox } from '../ui/Combobox';
import { CopyButton, useCopy, useFeedback } from '../ui/feedback';
import { Icon, Spinner } from '../ui/Icon';
import { CardHead, Collapse, Field, FieldNote, Notice, PrimaryButton, Radio } from '../ui/primitives';

const MODES: { id: RolloutMode; label: string }[] = [
  { id: 'latest', label: 'Deploy latest build' },
  { id: 'build', label: 'Build & deploy' },
  { id: 'buildonly', label: 'Build only' },
  { id: 'copy', label: 'Copy latest builds' },
  { id: 'lock', label: 'Lock branch' },
  { id: 'unlock', label: 'Unlock branch' },
];

const isRelease = (r: Rollout) => r.mode !== 'branchcreate';

export default function RolloutPage() {
  const { meta } = useMeta();
  return (
    <div className="layout">
      {meta ? <RolloutForm /> : <form className="card rollout-form"><CardHead icon="layers" title="Release rollout" /><div className="skeleton" style={{ height: 40 }} /></form>}
      <RolloutsPanel />
    </div>
  );
}

function RolloutsPanel() {
  const refresh = useRefreshRuns();
  const [spinning, setSpinning] = useState(false);
  const count = useRolloutCount(isRelease);
  const onRefresh = async () => {
    setSpinning(true);
    // Also re-reads the release branch list and the current branch's apps from Jenkins (bypassing the cache).
    window.dispatchEvent(new CustomEvent('portal:refresh-release-branches'));
    await Promise.all([refresh(), new Promise((r) => setTimeout(r, 500))]);
    setSpinning(false);
  };
  return (
    <section aria-labelledby="rolloutsTitle">
      <div className="runs-head">
        <h2 id="rolloutsTitle">Rollouts</h2>
        {count.total > 0 && <span className="count-badge">{count.running ? `${count.running} running` : count.total}</span>}
        {count.total > 0 && <StatChips running={count.running} succeeded={count.succeeded} failed={count.failed} />}
        <div className="tools">
          <button type="button" className="tool-btn" aria-label="Refresh rollouts" title="Refresh" onClick={() => void onRefresh()}>
            <Icon name="refresh" className={spinning ? 'spin' : undefined} />
          </button>
        </div>
      </div>
      <div className="scroll-list">
        <RolloutList
          filter={isRelease}
          empty={{ icon: 'layers', title: 'No rollouts yet', text: 'Pick a branch, an environment and the apps to deploy them together.', action: { label: 'Start your first rollout', onClick: () => document.querySelector<HTMLElement>('.page:not([hidden]) form input, .page:not([hidden]) form button')?.focus() } }}
        />
      </div>
    </section>
  );
}

// ============================================================================================
function RolloutForm() {
  const meta = useLoadedMeta();
  const refreshRuns = useRefreshRuns();
  const { toast, confirm } = useFeedback();
  const copy = useCopy();

  const [branches, setBranches] = useState<ReleaseBranch[]>([]);
  const [branchesState, setBranchesState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [branch, setBranch] = useState('');
  const [apps, setApps] = useState<ReleaseApp[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [appsError, setAppsError] = useState('');
  const [mode, setModeState] = useState<RolloutMode>(() => store.get<RolloutMode>('rolloutMode', 'latest'));
  const [env, setEnv] = useState<string | null>(() => {
    const e = store.get<string | null>('rolloutEnv', null);
    return e && meta.envs.includes(e) ? e : null;
  });
  const [selected, setSelected] = useState<Set<string>>(() => new Set(store.get<string[]>('rolloutApps', [])));
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(['Others'])); // the catch-all group starts folded
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  // current branch for async callbacks (a slow response for an old branch must not overwrite a newer one)
  const branchRef = useRef('');
  branchRef.current = branch;

  const isLib = (p: string) => (meta.buildOnlyProjects || []).includes(p);
  const selfDeploy = (p: string) => Boolean((meta.selfDeployProjects || {})[p]);
  const groups = meta.appGroups || {};
  const groupOf = (p: string) => Object.keys(groups).find((g) => groups[g].includes(p)) || 'Others';

  const lock = mode === 'lock' || mode === 'unlock';
  const copyMode = mode === 'copy';
  const buildOnly = mode === 'buildonly' || copyMode || lock; // no environment needed
  const needsBuild = mode === 'latest' || copyMode;
  const building = mode === 'build' || mode === 'buildonly';

  // Self-deploying pipelines (galaxy-serverless, ...) need per-run choices and deploy even when building, so they are
  // run from the Deploy page only. Latest-snapshot modes need a successful build; the build modes only need the branch.
  const eligible = useCallback((a: ReleaseApp) =>
    !a.error && (lock || !selfDeploy(a.project))
    && (lock || ((mode === 'buildonly' || copyMode || !isLib(a.project)) && (!needsBuild || Boolean(a.lastSuccessfulBuild)))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [lock, mode, copyMode, needsBuild, meta]);

  const selectedApps = useMemo(() => apps.filter((a) => eligible(a) && selected.has(a.project)), [apps, eligible, selected]);
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return apps.filter((a) => !q || a.project.toLowerCase().includes(q));
  }, [apps, filter]);
  const eligibleCount = useMemo(() => apps.filter(eligible).length, [apps, eligible]);

  // ---- release branches ----
  const loadApps = useCallback(async (name: string, refresh?: boolean) => {
    setApps([]);
    setLoadingApps(true);
    setAppsError('');
    try {
      const list = await api<ReleaseApp[]>(`/api/release-apps?branch=${enc(name)}${refresh ? '&refresh=1' : ''}`);
      if (branchRef.current !== name) return;
      setApps(list);
    } catch (err) {
      if (branchRef.current !== name) return;
      setAppsError((err as Error).message);
    }
    setLoadingApps(false);
  }, []);

  const chooseBranch = useCallback((name: string, refresh?: boolean) => {
    branchRef.current = name;
    setBranch(name);
    void loadApps(name, refresh);
  }, [loadApps]);

  const loadBranches = useCallback(async (refresh?: boolean) => {
    setBranchesState('loading');
    try {
      const list = await api<ReleaseBranch[]>(`/api/release-branches${refresh ? '?refresh=1' : ''}`);
      setBranches(list);
      setBranchesState('ready');
      const has = (n: string) => Boolean(n) && list.some((b) => b.name === n);
      // Keep the current choice, else the last one used, else the release on the most apps. Never default to a
      // pinned branch like develop: a first visit should land on the current release.
      const top = list.find((b) => !b.pinned) || list[0];
      const stored = store.get<string>('rolloutBranch', '');
      const pick = has(branchRef.current) ? branchRef.current : has(stored) ? stored : top?.name;
      if (pick && (pick !== branchRef.current || refresh)) chooseBranch(pick, refresh);
    } catch (err) {
      setBranchesState('error');
      setError((err as Error).message);
    }
  }, [chooseBranch]);

  useEffect(() => { void loadBranches(); }, [loadBranches]);
  useEffect(() => {
    const onRefresh = () => void loadBranches(true);
    window.addEventListener('portal:refresh-release-branches', onRefresh);
    return () => window.removeEventListener('portal:refresh-release-branches', onRefresh);
  }, [loadBranches]);

  // ---- scan a group of apps for new branches ----
  const scanGroups = useMemo(() => [...Object.keys(groups), ...((meta.buildOnlyProjects || []).length ? ['Common'] : []), 'All'], [groups, meta]);
  const [scanGroup, setScanGroup] = useState(scanGroups[0]);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<ReactNode>(null);
  const scan = async () => {
    if (!scanGroup || scanning) return;
    setScanning(true);
    setScanNote(<>Scanning {scanGroup} apps in Jenkins for new branches (this can take a minute)…</>);
    try {
      const r = await post<ScanGroupResult>('/api/scan-group', { group: scanGroup });
      const names = Object.keys(r.added);
      await loadBranches(true);
      setScanNote(
        <>
          {names.length ? (
            <>New: {names.slice(0, 4).map((b, i) => <span key={b}>{i ? ', ' : ''}<strong>{b}</strong> ({plural(r.added[b].length, 'app')})</span>)}{names.length > 4 ? ` and ${names.length - 4} more` : ''}. </>
          ) : `Scanned ${r.scanned} apps, no new branches. `}
          {r.timedOut ? `${r.timedOut} scan${r.timedOut === 1 ? ' was' : 's were'} still running in Jenkins. ` : ''}
          {r.failed.length ? `${r.failed.length} failed: ${r.failed.slice(0, 3).map((f) => f.project).join(', ')}.` : ''}
        </>,
      );
    } catch (err) {
      setScanNote(null);
      setError(`Branch scan failed: ${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  // ---- build options for build / build-only rollouts: read from the first selected app's branch job ----
  const sample = selectedApps[0] || apps.find(eligible);
  const params = useBuildParams(sample?.project ?? '', branch, { enabled: building, resetOnChange: false });

  // ---- selection ----
  const persist = (next: Set<string>) => { setSelected(next); store.set('rolloutApps', [...next]); };
  const toggle = (key: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(key); else next.delete(key);
    persist(next);
  };
  const toggleGroup = (name: string, on: boolean) => {
    const next = new Set(selected);
    // Select or clear every selectable app of the group that the filter currently shows.
    visible.filter((a) => groupOf(a.project) === name && eligible(a)).forEach((a) => (on ? next.add(a.project) : next.delete(a.project)));
    persist(next);
  };
  const selectAll = () => persist(new Set([...selected, ...visible.filter(eligible).map((a) => a.project)]));
  const clearVisible = () => { const next = new Set(selected); visible.forEach((a) => next.delete(a.project)); persist(next); };
  const toggleCollapse = (g: string) => setCollapsed((prev) => { const next = new Set(prev); if (next.has(g)) next.delete(g); else next.add(g); return next; });

  const snapshotOf = (a: ReleaseApp) => snapshotFor(meta, branch, a.lastSuccessfulBuild!.number, a.lastSuccessfulBuild!.release);
  const snapshotLines = (list: ReleaseApp[]) => list.map((a) => `${a.project}: ${snapshotOf(a)}`).join('\n');

  const appMeta = (a: ReleaseApp): ReactNode => {
    if (a.error) return <span title={a.error}>Unavailable</span>;
    if (lock) return null;
    if (selfDeploy(a.project)) return <span title="Its pipeline deploys itself and needs per-run options: use the Deploy page">Deploy page only</span>;
    if (mode !== 'buildonly' && !copyMode && isLib(a.project)) return <span title="Library: can only be built, not deployed">Build only</span>;
    if (needsBuild) {
      const ok = a.lastSuccessfulBuild;
      return ok ? `#${ok.number} · ${ago(ok.timestamp)}` : 'No successful build';
    }
    return <><span className={`dot ${resultTone(a.lastBuild)}`} />next #{a.nextBuildNumber}</>;
  };

  const checklistGroups: ChecklistGroup[] = useMemo(() => [...Object.keys(groups), 'Others'].map((g) => {
    // Configured apps that don't have this branch, so the group count doesn't silently shrink.
    const missing = g === 'Others' ? [] : groups[g].filter((p) => !apps.some((a) => a.project === p));
    return {
      name: g,
      headTitle: missing.length ? `Not on ${branch}: ${missing.join(', ')}` : undefined,
      countNote: missing.length ? `${missing.length} not on branch` : undefined,
      items: visible.filter((a) => groupOf(a.project) === g).map((a) => {
        const ok = eligible(a);
        return {
          key: a.project,
          disabled: !ok,
          title: ok && needsBuild ? `${copyMode ? 'Copies' : 'Deploys'} ${snapshotOf(a)}` : undefined,
          meta: appMeta(a),
        };
      }),
      extra: (
        <CopyButton
          size={15}
          label={`Copy latest snapshots of ${g}`}
          title={`Copy latest snapshot of each ${g} app`}
          what={`${g} snapshots copied`}
          // One "app: snapshot" line per app of the group that has a successful build on this branch.
          text={() => snapshotLines(apps.filter((a) => groupOf(a.project) === g && a.lastSuccessfulBuild && !selfDeploy(a.project)))}
        />
      ),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [groups, apps, visible, eligible, mode, branch, meta]);

  // ---- submit ----
  const n = selectedApps.length;
  const ready = Boolean(branch && (buildOnly || env) && n && !loadingApps);
  const verb = copyMode ? 'Copy latest builds of' : lock ? (mode === 'lock' ? 'Lock' : 'Unlock') + (branch ? ` ${branch} in` : '')
    : mode === 'buildonly' ? 'Build' : mode === 'build' ? 'Build & deploy' : 'Deploy';
  const label = `${verb} ${n ? plural(n, 'app') : 'apps'}${!buildOnly && env ? ` to ${env}` : ''}`;
  const btnIcon = lock ? mode : copyMode ? (copied ? 'check' : 'copy') : 'layers';

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || submitting) return;
    if (copyMode) {
      if (await copy(snapshotLines(selectedApps), `${plural(n, 'snapshot')} copied`)) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }
      return;
    }
    // Starting many Jenkins jobs at once is easy to do by accident: show exactly what is about to run.
    const names = selectedApps.map((a) => a.project);
    const ok = await confirm({
      title: label,
      icon: lock ? mode : 'layers',
      confirmLabel: label,
      message: (
        <>
          <dl className="plan">
            <dt>Branch</dt><dd><code>{branch}</code></dd>
            <dt>Mode</dt><dd>{ROLLOUT_MODE_LABEL[mode]}</dd>
            {!buildOnly && <><dt>Environment</dt><dd><code>{env}</code></dd></>}
            <dt>Apps</dt><dd>{n}</dd>
          </dl>
          <ul className="repo-list">
            {names.slice(0, 40).map((a) => <li key={a}>{a}</li>)}
            {names.length > 40 && <li>… and {names.length - 40} more</li>}
          </ul>
        </>
      ),
    });
    if (!ok) return;
    setError('');
    setSubmitting(true);
    try {
      const body = {
        branch, env: mode === 'buildonly' || lock ? null : env, mode, apps: names,
        buildParams: mode === 'latest' || lock ? {} : params.selected(),
      };
      const rollout = await post<Rollout>('/api/rollouts', body);
      expandRollout(rollout.id);
      toast(`Rollout started for ${plural(n, 'app')}`, 'ok');
      await refreshRuns();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const message = !branch ? 'Choose a branch to see its apps.' : appsError || (!apps.length ? 'No apps have this branch.' : '');
  const branchItems = useMemo(() => branches.map((b) => ({ value: b.name, apps: b.apps })), [branches]);
  const envItems = useMemo(() => meta.envs.map((value) => ({ value })), [meta]);

  return (
    <form className="card rollout-form" autoComplete="off" noValidate onSubmit={onSubmit}>
      <CardHead icon="layers" title="Release rollout" />

      <Field label="Branch" htmlFor="relInput" note={
        <>
          <div className="scan-row">
            <select className="tool-select" aria-label="Group to scan for new branches" title="Which apps to scan" value={scanGroup} onChange={(e) => setScanGroup(e.target.value)}>
              {scanGroups.map((g) => <option key={g} value={g}>{g === 'All' ? 'All groups' : g}</option>)}
            </select>
            <button type="button" className={`icon-btn scan-btn${scanning ? ' is-busy' : ''}`} aria-label="Scan Jenkins for new branches in this group" disabled={scanning}
              title="Scan for new branches (Scan Multibranch Pipeline Now) for every app in the group" onClick={() => void scan()}>
              <Icon name="refresh" className={scanning ? 'spin' : undefined} />
            </button>
          </div>
          <FieldNote show={Boolean(scanNote)}>{scanNote}</FieldNote>
        </>
      }>
        <Combobox
          id="relInput"
          label="Branch"
          icon="branch"
          items={branchItems}
          value={branch}
          disabled={branchesState !== 'ready' && !branches.length}
          placeholder={branchesState === 'loading' ? 'Loading branches…' : branchesState === 'error' ? 'Release branches unavailable' : branches.length ? `Search ${branches.length} branches` : 'No branches found'}
          onCommit={(name) => { store.set('rolloutBranch', name); chooseBranch(name); }}
          // The server lists pinned branches (develop) first, then releases.
          renderOption={(it) => (
            <>
              <span className="opt-text">{it.value}</span>
              <span className="opt-meta">{plural(it.apps, 'app')}</span>
            </>
          )}
        />
      </Field>

      <Collapse show={!buildOnly}>
        <Field label="Environment" htmlFor="rEnvInput">
          <Combobox
            id="rEnvInput"
            label="Environment"
            icon="globe"
            items={envItems}
            value={env ?? ''}
            placeholder="Select environment"
            onCommit={(v) => { setEnv(v); store.set('rolloutEnv', v); }}
          />
        </Field>
      </Collapse>

      <Field label="Mode">
        <div className="radios" role="radiogroup" aria-label="Mode">
          {MODES.map((m) => (
            <Radio key={m.id} name="rolloutMode" checked={mode === m.id} onChange={() => { setModeState(m.id); store.set('rolloutMode', m.id); }}>{m.label}</Radio>
          ))}
        </div>
      </Field>

      <Collapse show={building && params.defs.length > 0}>
        <div style={{ marginBottom: 12 }}>
          <h3 className="section-title">Build options</h3>
          <BuildParamFields params={params} idPrefix="rparam" />
        </div>
      </Collapse>

      <div className="apps-field">
        <div className="apps-head">
          <span className="field-label">Apps <span className="count">{apps.length ? `${n} of ${eligibleCount}` : ''}</span></span>
          <span className="apps-actions">
            <button type="button" className="btn-link" onClick={selectAll} disabled={!apps.length}>Select all</button>
            <button type="button" className="btn-link" onClick={clearVisible} disabled={!apps.length}>Clear</button>
          </span>
        </div>
        <label className="tool-search apps-search">
          <Icon name="search" />
          <span className="sr-only">Filter apps</span>
          <input type="search" placeholder="Filter apps" spellCheck={false} value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
        </label>
        <Checklist
          groups={checklistGroups}
          selected={selected}
          collapsed={collapsed}
          filter={filter}
          ariaLabel="Apps to deploy"
          message={message}
          loading={Boolean(branch) && loadingApps}
          emptyFilter="No apps match the filter."
          onToggle={toggle}
          onToggleGroup={toggleGroup}
          onToggleCollapse={toggleCollapse}
        />
      </div>

      <PrimaryButton type="submit" disabled={!ready || submitting} labelKey={submitting ? 'busy' : copied ? 'copied' : mode}>
        {submitting ? <><Spinner /> Starting…</> : copyMode && copied ? <><Icon name="check" size={18} />Copied</> : <><Icon name={btnIcon} size={18} />{label}</>}
      </PrimaryButton>
      <Notice message={error} />
    </form>
  );
}
