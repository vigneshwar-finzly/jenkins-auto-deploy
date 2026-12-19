import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BuildParamFields, useBuildParams } from '../components/BuildOptions';
import { RunCard } from '../components/RunCard';
import { DayDivider, ListItem, RUN_LABEL, StatChips } from '../components/shared';
import { api, enc, post } from '../lib/api';
import { ago, dayLabel, humanize, isActive, resultTone, snapshotFor } from '../lib/format';
import { useLoadedMeta, useMeta, useRefreshRuns, useRuns } from '../lib/data';
import { store, usePersisted } from '../lib/storage';
import type { Branch, Run, ScanBranchesResult } from '../lib/types';
import { Combobox } from '../ui/Combobox';
import { useFeedback } from '../ui/feedback';
import { Icon, Spinner } from '../ui/Icon';
import { Collapse, CardHead, CheckRow, EmptyState, Field, FieldNote, Highlight, Notice, PrimaryButton, Radio, SkeletonCards } from '../ui/primitives';

type Mode = 'build' | 'snapshot' | 'restart';
type SnapshotSource = 'latest' | 'manual';

export default function DeployPage() {
  const { meta, error: metaError, loading } = useMeta();
  return (
    <div className="layout">
      {meta ? <DeployForm /> : <FormShell loading={loading} error={metaError} />}
      <RunsPanel />
    </div>
  );
}

// Shown until Jenkins answers (or when it can't).
function FormShell({ loading, error }: { loading: boolean; error: string }) {
  return (
    <form className="card" aria-busy={loading} onSubmit={(e) => e.preventDefault()}>
      <CardHead icon="rocket" title="New deployment" />
      <div className="skeleton" style={{ height: 36, marginBottom: 14 }} />
      {[0, 1, 2].map((i) => (
        <div className="field" key={i}>
          <div className="skeleton sk-line" style={{ width: 70, marginBottom: 8 }} />
          <div className="skeleton" style={{ height: 40 }} />
        </div>
      ))}
      <Notice message={error} />
    </form>
  );
}

// ============================================================================================
function DeployForm() {
  const meta = useLoadedMeta();
  const { error: metaError } = useMeta();
  const refresh = useRefreshRuns();
  const { toast } = useFeedback();

  const [mode, setMode] = useState<Mode>('build');
  const [snapshotSource, setSnapshotSource] = usePersisted<SnapshotSource>('snapshotSource', 'latest');
  const [project, setProject] = useState('');
  const [branch, setBranch] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchesState, setBranchesState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [restartApp, setRestartApp] = useState('');
  const [env, setEnv] = useState<string | null>(() => store.get<string | null>('env', null));
  const [snapshot, setSnapshot] = useState('');
  const [buildOnlyChecked, setBuildOnlyChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isLib = (p: string) => (meta.buildOnlyProjects || []).includes(p);
  const selfDeployParam = (p: string) => (meta.selfDeployProjects || {})[p] || null;
  const lib = isLib(project);
  const envParam = selfDeployParam(project);

  const params = useBuildParams(project, branch, { hide: envParam });

  // ---- restore last choices once ----
  useEffect(() => {
    const last = store.get<string | null>('buildProject', null);
    if (last && meta.buildProjects.includes(last)) setProject(last);
    const lastApp = store.get<string | null>('restartApp', null);
    if (meta.restart && lastApp && meta.restart.apps.includes(lastApp)) setRestartApp(lastApp);
    // meta only changes on a manual reload, where restoring again is harmless
  }, [meta]);

  useEffect(() => { setError(metaError || (meta.missingParams.length ? `Deploy job is missing parameter ${meta.missingParams.join(', ')}. Update deployParams in portal.config.json.` : '')); }, [meta, metaError]);

  // ---- branches of the chosen project ----
  useEffect(() => {
    setBranches([]);
    setBranch('');
    setScanNote(null);
    if (!project) { setBranchesState('idle'); return; }
    let cancelled = false;
    setBranchesState('loading');
    api<Branch[]>(`/api/branches?project=${enc(project)}`)
      .then((list) => {
        if (cancelled) return;
        setBranches(list);
        setBranchesState('idle');
        const last = store.get<Record<string, string>>('lastBranch', {})[project];
        if (last && list.some((b) => b.name === last)) setBranch(last);
      })
      .catch((err: Error) => { if (!cancelled) { setBranchesState('error'); setError(err.message); } });
    return () => { cancelled = true; };
  }, [project]);

  // The build-parameter lookup can fail independently of the branch list.
  useEffect(() => { if (params.error) setError(params.error); }, [params.error]);

  const chooseBranch = (name: string) => {
    setBranch(name);
    if (name) store.set('lastBranch', { ...store.get<Record<string, string>>('lastBranch', {}), [project]: name });
  };

  // ---- derived mode flags ----
  const restart = mode === 'restart';
  const latest = mode === 'snapshot' && snapshotSource === 'latest';
  const usesBranch = mode === 'build' || latest;
  const buildOnly = mode === 'build' && !envParam && (buildOnlyChecked || lib);
  const known = branches.find((b) => b.name === branch);
  const lastOk = known?.lastSuccessfulBuild;

  // Libraries and self-deploying pipelines have no "existing snapshot" mode.
  useEffect(() => { if ((lib || envParam) && mode === 'snapshot') setMode('build'); }, [lib, envParam, mode]);

  // Environment choices: the deploy job's, a restart job's, or a self-deploying pipeline's own STAGE (null until loaded).
  const envChoices = useMemo<string[] | null>(() => {
    if (restart) return meta.restart ? meta.restart.envs : [];
    if (!envParam) return meta.envs;
    const def = params.defs.find((d) => d.name === envParam);
    return def?.choices ?? null;
  }, [restart, meta, envParam, params.defs]);

  // Clears an environment the current project can't use (e.g. qa4 picked for galaxy-serverless, then another project).
  useEffect(() => {
    if (envChoices && env && !envChoices.includes(env)) setEnv(null);
  }, [envChoices, env]);

  // ---- scan for new branches ----
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<ReactNode>(null);
  const scan = async () => {
    const p = project;
    if (!p || scanning) return;
    setScanning(true);
    setScanNote(<>Scanning <strong>{p}</strong> in Jenkins for new branches…</>);
    try {
      const r = await post<ScanBranchesResult>('/api/scan-branches', { project: p });
      if (p !== project) return;
      setBranches(r.branches);
      // One new branch is almost always the one just pushed: select it.
      if (r.added.length === 1) chooseBranch(r.added[0]);
      else if (!r.branches.some((b) => b.name === branch)) setBranch('');
      const names = (list: string[]) => (
        <>
          {list.slice(0, 3).map((n, i) => <span key={n}>{i ? ', ' : ''}<strong>{n}</strong></span>)}
          {list.length > 3 ? ` and ${list.length - 3} more` : ''}
        </>
      );
      setScanNote(
        <>
          {r.timedOut ? 'The scan is still running in Jenkins; showing the branches found so far. ' : ''}
          {r.added.length ? <>{r.added.length} new branch{r.added.length === 1 ? '' : 'es'}: {names(r.added)}{r.added.length === 1 ? ' (selected)' : ''}. </> : r.timedOut ? '' : 'Scan finished, no new branches. '}
          {r.removed.length ? <>{r.removed.length} removed: {names(r.removed)}.</> : null}
        </>,
      );
    } catch (err) {
      setScanNote(null);
      setError(`Branch scan failed: ${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  // ---- ready / labels ----
  const source = mode === 'build' ? Boolean(project && known) : latest ? Boolean(project && lastOk) : Boolean(project && snapshot.trim());
  const ready = restart ? Boolean(meta.restart && restartApp && env) : Boolean(source && (buildOnly || env));

  const optionOn = params.selected();
  const rows: [string, ReactNode][] = [];
  if (restart) {
    if (meta.restart && restartApp && env) {
      rows.push(['Job', meta.restart.jobName], ['Params', <><code>{restartApp}</code> · <code>{env}</code></>]);
    }
  } else {
    // A self-deploying pipeline produces no snapshot for the deploy job; it deploys to its own environment parameter.
    if (mode === 'build' && known && envParam) rows.push(['Deploy', <>By the pipeline · <code>{envParam}={env || '…'}</code></>]);
    else if (mode === 'build' && known) rows.push(['Version', <code>{snapshotFor(meta, branch, known.nextBuildNumber, optionOn.RELEASE_BUILD === true)}</code>]);
    if (latest && known) {
      rows.push(['Version', lastOk ? <code>{snapshotFor(meta, branch, lastOk.number, lastOk.release)}</code> : <span style={{ color: 'var(--hold)' }}>No successful build on this branch</span>]);
      if (lastOk) rows.push(['Build', <>#{lastOk.number} · {ago(lastOk.timestamp)}</>]);
    }
    if (mode === 'snapshot' && !latest && snapshot.trim()) rows.push(['Version', <code>{snapshot.trim()}</code>]);
    if (mode === 'build') {
      const on = Object.entries(optionOn).filter(([, v]) => v === true).map(([k]) => humanize(k));
      if (on.length) rows.push(['Options', <span className="tags">{on.map((t) => <span className="tag" key={t}>{t}</span>)}</span>]);
    }
  }

  let label: string;
  let glyph: 'rocket' | 'hammer' | 'refresh' = 'rocket';
  if (restart) { label = restartApp && env ? `Restart ${restartApp} in ${env}` : 'Restart'; glyph = 'refresh'; }
  else if (buildOnly) { label = 'Build only'; glyph = 'hammer'; }
  else if (mode === 'build') label = env ? `Build & deploy to ${env}` : 'Build & deploy';
  else label = env ? `Deploy to ${env}` : 'Deploy';

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || submitting) return;
    setError('');
    const body = restart
      ? { restart: true, deployProjectName: restartApp, env }
      : {
        buildProject: project,
        branch: usesBranch ? branch : '',
        snapshot: mode === 'snapshot' && !latest ? snapshot.trim() : '',
        latestFromBranch: latest,
        buildParams: mode === 'build' ? params.selected() : {},
        buildOnly,
        // The deploy job's APPLICATION_NAME is the same as the Jenkins build project name.
        deployProjectName: project,
        env: buildOnly ? '' : env,
      };
    setSubmitting(true);
    try {
      await post<Run>('/api/runs', body);
      toast(restart ? `Restart of ${restartApp} started` : buildOnly ? `Build of ${project} started` : `${project} is on its way to ${env}`, 'ok');
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const showRestartTab = Boolean(meta.restart);
  const tabs: { id: Mode; label: string; hidden?: boolean }[] = [
    { id: 'build', label: 'Build branch' },
    { id: 'snapshot', label: 'Existing snapshot', hidden: lib || Boolean(envParam) },
    { id: 'restart', label: 'Restart', hidden: !showRestartTab },
  ];

  const changeMode = (next: Mode) => {
    setMode(next);
    // Switching to Restart starts from the project already picked, when the restart job knows it.
    if (next === 'restart' && meta.restart && !restartApp && meta.restart.apps.includes(project)) setRestartApp(project);
  };

  const branchItems = useMemo(() => branches.map((b) => ({ value: b.name, branch: b })), [branches]);
  const projectItems = useMemo(() => meta.buildProjects.map((value) => ({ value })), [meta]);
  const restartItems = useMemo(() => (meta.restart ? meta.restart.apps.map((value) => ({ value })) : []), [meta]);
  const envItems = useMemo(() => (envChoices ?? meta.envs).map((value) => ({ value })), [envChoices, meta]);
  const lb = known?.lastBuild;

  return (
    <form className="card" autoComplete="off" noValidate onSubmit={onSubmit}>
      <CardHead icon="rocket" title="New deployment" />

      <div className="segmented" role="group" aria-label="Source">
        {tabs.filter((t) => !t.hidden).map((t) => (
          <button key={t.id} type="button" aria-pressed={mode === t.id} onClick={() => changeMode(t.id)}>
            {mode === t.id && <motion.span layoutId="seg-thumb" className="seg-thumb" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
            {t.label}
          </button>
        ))}
      </div>

      <Collapse show={mode === 'snapshot'}>
        <div className="field">
          <div className="field-label" id="srcLabel">Snapshot</div>
          <div className="radios" role="radiogroup" aria-labelledby="srcLabel">
            <Radio name="snapshotSource" checked={snapshotSource === 'latest'} onChange={() => setSnapshotSource('latest')}>Latest from branch</Radio>
            <Radio name="snapshotSource" checked={snapshotSource === 'manual'} onChange={() => setSnapshotSource('manual')}>Enter version</Radio>
          </div>
        </div>
      </Collapse>

      <Collapse show={restart}>
        <Field label="Application" htmlFor="restartInput">
          <Combobox
            id="restartInput"
            label="Application"
            icon="package"
            items={restartItems}
            value={restartApp}
            placeholder={`Search ${restartItems.length} applications`}
            onCommit={(app) => { setRestartApp(app); store.set('restartApp', app); }}
          />
        </Field>
      </Collapse>

      <Collapse show={!restart}>
        <Field label="Project" htmlFor="projectInput">
          <Combobox
            id="projectInput"
            label="Project"
            icon="package"
            items={projectItems}
            value={project}
            placeholder={`Search ${projectItems.length} projects`}
            onCommit={(p) => { setProject(p); store.set('buildProject', p); }}
          />
        </Field>
      </Collapse>

      <Collapse show={!restart && usesBranch}>
        <Field
          label="Branch"
          htmlFor="branchInput"
          note={<FieldNote show={Boolean(scanNote)}>{scanNote}</FieldNote>}
        >
          <Combobox
            id="branchInput"
            label="Branch"
            icon="branch"
            items={branchItems}
            value={branch}
            disabled={!project || branchesState !== 'idle'}
            placeholder={!project ? 'Select a project first' : branchesState === 'loading' ? 'Loading branches…' : branchesState === 'error' ? 'Branches unavailable' : branches.length ? `Search ${branches.length} branches` : 'No branches'}
            onCommit={chooseBranch}
            renderOption={(it, q) => {
              const b = it.branch.lastBuild;
              return (
                <>
                  <span className="opt-main"><span className={`dot ${resultTone(b)}`} /><span className="opt-text"><Highlight text={it.value} query={q} /></span></span>
                  <span className="opt-meta">{b ? `#${b.number} · ${ago(b.timestamp)}` : 'No builds'}</span>
                </>
              );
            }}
            adornment={
              <>
                {lb && (
                  <span className="combo-meta" title={`Last build #${lb.number} ${lb.result || 'running'} · ${ago(lb.timestamp)}`}>
                    <span className={`dot ${resultTone(lb)}`} />#{lb.number}
                  </span>
                )}
                <button
                  type="button"
                  className={`icon-btn scan-btn${scanning ? ' is-busy' : ''}`}
                  aria-label="Scan Jenkins for new branches"
                  title="Scan for new branches (Scan Multibranch Pipeline Now)"
                  disabled={!project || scanning}
                  onClick={() => void scan()}
                >
                  <Icon name="refresh" size={18} className={scanning ? 'spin' : undefined} />
                </button>
              </>
            }
          />
        </Field>
      </Collapse>

      <Collapse show={mode === 'snapshot' && snapshotSource === 'manual'}>
        <Field label="Snapshot version" htmlFor="snapshot">
          <div className="input-shell">
            <Icon name="tag" />
            <input className="mono" id="snapshot" spellCheck={false} placeholder="feature-PM-42507.12.SNAPSHOT" value={snapshot} onChange={(e) => setSnapshot(e.target.value)} />
          </div>
        </Field>
      </Collapse>

      <Field label="Environment" htmlFor="envInput">
        <Combobox
          id="envInput"
          label="Environment"
          icon="globe"
          items={envItems}
          value={buildOnly ? '' : env ?? ''}
          disabled={buildOnly}
          placeholder={buildOnly ? 'Not deployed' : 'Select environment'}
          onCommit={(v) => { setEnv(v); store.set('env', v); }}
        />
      </Field>

      <Collapse show={mode === 'build'}>
        <div className="divider" />
        <h3 className="section-title">Build options</h3>
        <BuildParamFields
          params={params}
          idPrefix="param"
          hints
          lead={!lib && !envParam ? <CheckRow checked={buildOnlyChecked} onChange={setBuildOnlyChecked}>Build only</CheckRow> : null}
        />
      </Collapse>

      <PlanList rows={rows} />

      <PrimaryButton type="submit" disabled={!ready || submitting} labelKey={submitting ? 'busy' : `${mode}-${glyph}`}>
        {submitting ? <><Spinner /> Starting…</> : <><Icon name={glyph} size={19} />{label}</>}
      </PrimaryButton>
      <Notice message={error} />
    </form>
  );
}

export function PlanList({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <AnimatePresence initial={false}>
      {rows.length > 0 && (
        <motion.dl
          className="plan"
          initial={{ opacity: 0, height: 0, marginTop: 0, paddingTop: 0, paddingBottom: 0 }}
          animate={{ opacity: 1, height: 'auto', marginTop: 12, paddingTop: 9, paddingBottom: 9 }}
          exit={{ opacity: 0, height: 0, marginTop: 0, paddingTop: 0, paddingBottom: 0 }}
          transition={{ duration: 0.22 }}
          style={{ overflow: 'hidden' }}
        >
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </motion.dl>
      )}
    </AnimatePresence>
  );
}

// ============================================================================================
function RunsPanel() {
  const meta = useMeta().meta;
  const { runs, loaded } = useRuns();
  const refresh = useRefreshRuns();
  const [query, setQuery] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [spinning, setSpinning] = useState(false);

  // Branch-creation runs are shown on their own page.
  const own = useMemo(() => runs.filter((r) => !r.branchCreate), [runs]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return own.filter((r) => {
      if (envFilter === '__build_only' && !r.buildOnly) return false;
      if (envFilter && envFilter !== '__build_only' && r.env !== envFilter) return false;
      if (!q) return true;
      return [r.deployProjectName, r.buildProject, r.branch, r.snapshot, r.env, r.status].some((v) => v && String(v).toLowerCase().includes(q));
    });
  }, [own, query, envFilter]);

  const active = own.filter(isActive).length;
  const stats = useMemo(() => ({
    running: active,
    succeeded: own.filter((r) => r.status === 'success').length,
    failed: own.filter((r) => r.status === 'failed' || r.status === 'interrupted').length,
  }), [own, active]);

  // Screen-reader announcement when a run changes status (skips the first load so existing history isn't read out).
  const seen = useRef<Map<string, string> | null>(null);
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    if (!loaded) return;
    const prev = seen.current;
    const next = new Map(own.map((r) => [r.id, r.status as string]));
    if (prev) {
      const msgs = own.filter((r) => prev.get(r.id) && prev.get(r.id) !== r.status).map((r) => `${r.deployProjectName || r.buildProject} ${RUN_LABEL[r.status] || r.status}`);
      if (msgs.length) setAnnounce(msgs.join('. '));
    }
    seen.current = next;
  }, [own, loaded]);

  const rows = useMemo(() => {
    const out: ({ day: string } | { run: Run })[] = [];
    let last = '';
    for (const r of shown) {
      const d = dayLabel(r.createdAt);
      if (d !== last) { out.push({ day: d }); last = d; }
      out.push({ run: r });
    }
    return out;
  }, [shown]);
  const onRefresh = useCallback(async () => {
    setSpinning(true);
    await Promise.all([refresh(), new Promise((r) => setTimeout(r, 500))]);
    setSpinning(false);
  }, [refresh]);

  return (
    <section aria-labelledby="runsTitle">
      <div className="runs-head">
        <h2 id="runsTitle">Recent runs</h2>
        {own.length > 0 && <span className="count-badge">{active ? `${active} active` : own.length}</span>}
        {own.length > 0 && <StatChips {...stats} />}
        <div className="tools">
          <label className="tool-search">
            <Icon name="search" />
            <span className="sr-only">Search runs</span>
            <input type="search" placeholder="Search runs" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label className="sr-only" htmlFor="envFilter">Filter by environment</label>
          <select className="tool-select" id="envFilter" value={envFilter} onChange={(e) => setEnvFilter(e.target.value)}>
            <option value="">All environments</option>
            {(meta?.envs ?? []).map((e) => <option key={e} value={e}>{e}</option>)}
            <option value="__build_only">Build only</option>
          </select>
          <button type="button" className="tool-btn" aria-label="Refresh runs" title="Refresh" onClick={() => void onRefresh()}>
            <Icon name="refresh" className={spinning ? 'spin' : undefined} />
          </button>
        </div>
      </div>
      <div className="scroll-list" aria-live="off">
        {!loaded ? <SkeletonCards /> : !shown.length ? (
          <EmptyState
            icon={own.length ? 'search' : 'rocket'}
            title={own.length ? 'No matching runs' : 'No runs yet'}
            action={own.length ? { label: 'Clear filters', onClick: () => { setQuery(''); setEnvFilter(''); } }
              : { label: 'Start your first deploy', onClick: () => document.querySelector<HTMLElement>('.page:not([hidden]) form input, .page:not([hidden]) form button')?.focus() }}
          >
            {own.length ? 'Try a different search or environment.' : 'Start a deployment and its progress appears here.'}
          </EmptyState>
        ) : (
          <AnimatePresence initial={false}>
            {rows.map((x) => ('day' in x ? <DayDivider key={`day-${x.day}`} label={x.day} /> : <ListItem key={x.run.id}><RunCard run={x.run} /></ListItem>))}
          </AnimatePresence>
        )}
      </div>
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
    </section>
  );
}
