import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Checklist, type ChecklistGroup } from '../components/Checklist';
import { StatChips } from '../components/shared';
import { expandRollout, RolloutList, useRolloutCount } from '../components/RolloutList';
import { api, post } from '../lib/api';
import { plural } from '../lib/format';
import { useRefreshRuns } from '../lib/data';
import type { BranchCreateConfig, Rollout } from '../lib/types';
import { useFeedback } from '../ui/feedback';
import { Icon, Spinner } from '../ui/Icon';
import { CardHead, Notice, PrimaryButton } from '../ui/primitives';
import { PlanList } from './DeployPage';

// Mirrors the Jenkins job create-branches-updateversion (NEW_BRANCH, PARENT_BRANCH, NEW_VERSION, REPO_NAMES). What is typed
// is sent exactly as typed: never trimmed or rewritten, and anything with whitespace is refused (the server re-checks).
// One Jenkins build is started per repository, each with a single plain repo name in REPO_NAMES.
const NEW_BRANCH = /^release-\d+(?:\.\d+){3,4}$/;
const NEW_VERSION = /^\d+(?:\.\d+){3,4}-SNAPSHOT$/;
const PARENT = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

type Key = 'newBranch' | 'parentBranch' | 'newVersion';
type Values = Record<Key, string>;

const HINTS: Record<Key, string> = {
  newBranch: 'New branch name, 4- or 5-part version (release-6.2.3.1 or release-6.2.3.1.1).',
  parentBranch: 'Branch the new one is created from.',
  newVersion: 'Filled in from the new branch; must match it.',
};

const versionFor = (branch: string) => (NEW_BRANCH.test(branch) ? `${branch.replace(/^release-/, '')}-SNAPSHOT` : '');

// Problem with one field, or ''. Empty fields aren't a problem yet (the button just stays disabled).
function problemOf(key: Key, v: Values): string {
  const value = v[key];
  if (!value) return '';
  if (/\s/.test(value)) return 'Contains a space or other whitespace: remove it.';
  if (key === 'newBranch' && !NEW_BRANCH.test(value)) return 'Use release-<4 or 5 part version>, e.g. release-6.2.3.1.1';
  if (key === 'parentBranch' && !PARENT.test(value)) return 'Letters, digits, dot, dash, underscore and slash only.';
  if (key === 'newVersion' && !NEW_VERSION.test(value)) return 'Use <4 or 5 part version>-SNAPSHOT, e.g. 6.2.3.1-SNAPSHOT';
  if (key === 'newVersion' && NEW_BRANCH.test(v.newBranch) && value !== `${v.newBranch.replace(/^release-/, '')}-SNAPSHOT`) {
    return `Must match the new branch (expected ${v.newBranch.replace(/^release-/, '')}-SNAPSHOT).`;
  }
  if (key === 'parentBranch' && value === v.newBranch) return 'Same as the new branch.';
  return '';
}

const isCreation = (r: Rollout) => r.mode === 'branchcreate';

export default function BranchesPage() {
  return (
    <div className="layout">
      <BranchForm />
      <CreationsPanel />
    </div>
  );
}

function CreationsPanel() {
  const refresh = useRefreshRuns();
  const [spinning, setSpinning] = useState(false);
  const count = useRolloutCount(isCreation);
  const onRefresh = async () => {
    setSpinning(true);
    // Also re-reads the repository list from Jenkins.
    window.dispatchEvent(new CustomEvent('portal:refresh-branch-config'));
    await Promise.all([refresh(), new Promise((r) => setTimeout(r, 500))]);
    setSpinning(false);
  };
  return (
    <section aria-labelledby="creationsTitle">
      <div className="runs-head">
        <h2 id="creationsTitle">Branch creations</h2>
        {count.total > 0 && <span className="count-badge">{count.running ? `${count.running} running` : count.total}</span>}
        {count.total > 0 && <StatChips running={count.running} succeeded={count.succeeded} failed={count.failed} />}
        <div className="tools">
          <button type="button" className="tool-btn" aria-label="Refresh" title="Refresh (also re-reads the repository list from Jenkins)" onClick={() => void onRefresh()}>
            <Icon name="refresh" className={spinning ? 'spin' : undefined} />
          </button>
        </div>
      </div>
      <div className="scroll-list">
        <RolloutList
          filter={isCreation}
          empty={{ icon: 'branch', title: 'No branches created yet', text: 'Enter the new and parent branch, pick the repositories and create them together.', action: { label: 'Create your first branch', onClick: () => document.querySelector<HTMLElement>('.page:not([hidden]) form input, .page:not([hidden]) form button')?.focus() } }}
        />
      </div>
    </section>
  );
}

function BranchForm() {
  const refreshRuns = useRefreshRuns();
  const { confirm, toast } = useFeedback();
  const [config, setConfig] = useState<BranchCreateConfig | null>(null);
  const [loadError, setLoadError] = useState('');
  const [values, setValues] = useState<Values>({ newBranch: '', parentBranch: '', newVersion: '' });
  const [versionTouched, setVersionTouched] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(['Others']));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (refresh?: boolean) => {
    setLoadError('');
    try {
      const c = await api<BranchCreateConfig>(`/api/branch-create/config${refresh ? '?refresh=1' : ''}`);
      setConfig(c);
      const known = new Set(c.groups.flatMap((g) => g.repos));
      setSelected((prev) => new Set([...prev].filter((r) => known.has(r))));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onRefresh = () => void load(true);
    window.addEventListener('portal:refresh-branch-config', onRefresh);
    return () => window.removeEventListener('portal:refresh-branch-config', onRefresh);
  }, [load]);

  const allRepos = useMemo(() => (config ? config.groups.flatMap((g) => g.repos) : []), [config]);
  const chosen = useMemo(() => allRepos.filter((r) => selected.has(r)), [allRepos, selected]); // only names Jenkins offers, in list order
  const visible = (repos: string[]) => { const q = filter.trim().toLowerCase(); return repos.filter((r) => !q || r.toLowerCase().includes(q)); };

  const problems = (Object.keys(HINTS) as Key[]).map((k) => [k, problemOf(k, values)] as const);
  const anyProblem = problems.some(([, p]) => p);
  const filled = Boolean(values.newBranch && values.parentBranch && values.newVersion);
  const n = chosen.length;
  const ready = Boolean(config && filled && !anyProblem && n && !submitting);

  // Inputs keep exactly what was typed (no trim). The version follows the branch until it is edited by hand.
  const edit = (key: Key, value: string) => {
    setError('');
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'newBranch' && !versionTouched) next.newVersion = versionFor(value);
      return next;
    });
    if (key === 'newVersion') setVersionTouched(Boolean(value) && value !== versionFor(values.newBranch));
  };

  const toggle = (key: string, on: boolean) => setSelected((prev) => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next; });
  const toggleGroup = (name: string, on: boolean) => {
    const g = config?.groups.find((x) => x.name === name);
    if (!g) return;
    setSelected((prev) => { const next = new Set(prev); visible(g.repos).forEach((r) => (on ? next.add(r) : next.delete(r))); return next; });
  };
  const setAll = (on: boolean) => {
    if (!config) return;
    setSelected((prev) => { const next = new Set(prev); config.groups.forEach((g) => visible(g.repos).forEach((r) => (on ? next.add(r) : next.delete(r)))); return next; });
  };

  const groups: ChecklistGroup[] = useMemo(() => (config ? config.groups.map((g) => ({
    name: g.name,
    items: visible(g.repos).map((r) => ({ key: r })),
  })) : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [config, filter]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    // Creating a release branch is not undoable from here, so the exact values are shown once more before anything is sent.
    const q = (v: string) => <code>"{v}"</code>;
    const p = config!.params;
    const ok = await confirm({
      title: `Create this branch in ${plural(n, 'repository', 'repositories')}?`,
      confirmLabel: 'Create branch',
      icon: 'branch',
      message: (
        <>
          <p>This creates real branches in GitHub. It can’t be undone from here.</p>
          <dl className="plan">
            <dt>{p.newBranch}</dt><dd>{q(values.newBranch)}</dd>
            <dt>{p.parentBranch}</dt><dd>{q(values.parentBranch)}</dd>
            <dt>{p.newVersion}</dt><dd>{q(values.newVersion)}</dd>
            <dt>{p.repos}</dt><dd>{plural(n, 'repository', 'repositories')}</dd>
          </dl>
          <ul className="repo-list">
            {chosen.slice(0, 40).map((r) => <li key={r}>{r}</li>)}
            {chosen.length > 40 && <li>… and {chosen.length - 40} more</li>}
          </ul>
        </>
      ),
    });
    if (!ok) return;
    setError('');
    setSubmitting(true);
    try {
      const rollout = await post<Rollout>('/api/branch-creations', { ...values, repos: chosen });
      expandRollout(rollout.id);
      setSelected(new Set()); // a second click must not repeat the same creation
      toast(`Creating ${values.newBranch} in ${plural(n, 'repository', 'repositories')}`, 'ok');
      await refreshRuns();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const message = loadError;
  const fields: { key: Key; label: string; placeholder: string; icon: 'branch' | 'tag' }[] = [
    { key: 'newBranch', label: 'NEW_BRANCH', placeholder: 'release-6.2.3.1', icon: 'branch' },
    { key: 'parentBranch', label: 'PARENT_BRANCH', placeholder: 'release-6.2.2.11.0', icon: 'branch' },
    { key: 'newVersion', label: 'NEW_VERSION', placeholder: '6.2.3.1-SNAPSHOT', icon: 'tag' },
  ];

  return (
    <form className="card rollout-form" autoComplete="off" noValidate onSubmit={onSubmit}>
      <CardHead icon="branch" title="Branch creation" />

      {fields.map((f) => {
        const problem = problems.find(([k]) => k === f.key)![1];
        const noteId = `bc-${f.key}-note`;
        return (
          <div className="field" key={f.key}>
            <label className="field-label" htmlFor={`bc-${f.key}`}>{f.label}</label>
            <div className="input-shell" style={problem ? { borderColor: 'var(--hold-solid)' } : undefined}>
              <Icon name={f.icon} />
              <input
                className="mono"
                id={`bc-${f.key}`}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                aria-invalid={Boolean(problem)}
                aria-describedby={noteId}
                placeholder={f.placeholder}
                value={values[f.key]}
                onChange={(e) => edit(f.key, e.target.value)}
              />
            </div>
            <div className="field-note" id={noteId}>{problem ? <strong className="is-bad">{problem}</strong> : HINTS[f.key]}</div>
          </div>
        );
      })}

      <div className="apps-field">
        <div className="apps-head">
          <span className="field-label">REPO_NAMES <span className="count">{config ? `${n} of ${allRepos.length}` : ''}</span></span>
          <span className="apps-actions">
            <button type="button" className="btn-link" onClick={() => setAll(true)} disabled={!config}>Select all</button>
            <button type="button" className="btn-link" onClick={() => setAll(false)} disabled={!config}>Clear</button>
          </span>
        </div>
        <label className="tool-search apps-search">
          <Icon name="search" />
          <span className="sr-only">Filter repositories</span>
          <input type="search" placeholder="Filter repositories" spellCheck={false} value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
        </label>
        <Checklist
          groups={groups}
          selected={selected}
          collapsed={collapsed}
          filter={filter}
          ariaLabel="Repositories"
          message={message}
          loading={!config && !loadError}
          emptyFilter="No repositories match the filter."
          onToggle={toggle}
          onToggleGroup={toggleGroup}
          onToggleCollapse={(g) => setCollapsed((prev) => { const next = new Set(prev); if (next.has(g)) next.delete(g); else next.add(g); return next; })}
        />
      </div>

      {/* Exactly what the Jenkins job will receive, quoted so stray spaces would be visible. */}
      <PlanList rows={filled && !anyProblem ? planRows(config, values, n) : []} />

      <PrimaryButton type="submit" disabled={!ready} labelKey={submitting ? 'busy' : 'create'}>
        {submitting ? <><Spinner /> Starting…</> : <><Icon name="branch" size={18} />{n ? `Create branch in ${plural(n, 'repository', 'repositories')}` : 'Create branch'}</>}
      </PrimaryButton>
      <Notice message={error} />
    </form>
  );
}

function planRows(config: BranchCreateConfig | null, v: Values, n: number): [string, ReactNode][] {
  const p = config ? config.params : { newBranch: 'NEW_BRANCH', parentBranch: 'PARENT_BRANCH', newVersion: 'NEW_VERSION', repos: 'REPO_NAMES' };
  const q = (s: string) => <code>"{s}"</code>;
  return [
    [p.newBranch, q(v.newBranch)],
    [p.parentBranch, q(v.parentBranch)],
    [p.newVersion, q(v.newVersion)],
    [p.repos, n ? `${plural(n, 'repository', 'repositories')}: one Jenkins build each` : 'none selected'],
  ];
}
