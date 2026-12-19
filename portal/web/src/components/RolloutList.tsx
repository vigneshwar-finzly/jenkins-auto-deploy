import { AnimatePresence } from 'framer-motion';
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { enc, post } from '../lib/api';
import { dayLabel, duration, isActive, isAborting, isRetryable, midTruncate, plural } from '../lib/format';
import { useRefreshRuns, useRuns } from '../lib/data';
import type { Rollout, RolloutMode, Run } from '../lib/types';
import { CopyButton, useCopy, useFeedback } from '../ui/feedback';
import { Icon, Spinner, type IconName } from '../ui/Icon';
import { Collapse, EmptyState, SkeletonCards } from '../ui/primitives';
import { Ago, Cue, DayDivider, ListItem, Pill, StatusIcon, useJobActions } from './shared';

export const ROLLOUT_MODE_LABEL: Record<string, string> = {
  latest: 'Deploy latest build', build: 'Build & deploy', buildonly: 'Build only', lock: 'Lock branch', unlock: 'Unlock branch',
};

// Remembers which rollouts the user opened or closed (and the one just created), across polls and page switches.
const expanded = new Map<string, boolean>();
export const expandRollout = (id: string) => expanded.set(id, true);

interface Stats {
  items: Run[];
  c: { total: number; ok: number; bad: number; aborted: number; run: number; pending: number; building: number; waiting: number; deploying: number };
  status: 'running' | 'failed' | 'aborted' | 'success';
}

function rolloutStats(rollout: Rollout, byId: Map<string, Run>): Stats {
  const items = rollout.runIds.map((id) => byId.get(id)).filter((r): r is Run => Boolean(r));
  const c = { total: rollout.runIds.length, ok: 0, bad: 0, aborted: 0, run: 0, pending: 0, building: 0, waiting: 0, deploying: 0 };
  for (const r of items) {
    if (r.status === 'success') c.ok++;
    else if (r.status === 'failed' || r.status === 'interrupted') c.bad++;
    else if (r.status === 'aborted') c.aborted++;
    else if (r.status === 'pending') c.pending++;
    else if (r.status === 'running') {
      c.run++;
      // Builds and deploys run in separate queues, so a running app is in exactly one of these phases.
      if (r.waitingForDeploy) c.waiting++;
      else if (r.deploy) c.deploying++;
      else c.building++;
    }
  }
  return { items, c, status: c.run || c.pending ? 'running' : c.bad ? 'failed' : c.aborted ? 'aborted' : 'success' };
}

type Tone = 'ok' | 'bad' | 'run' | 'none';
function appState(r: Run): [Tone, string] {
  if (isAborting(r)) return ['run', 'Aborting'];
  if (r.status === 'aborted') return ['none', 'Aborted'];
  if (r.status === 'pending') return ['none', 'Pending'];
  if (r.branchCreate) {
    if (r.status === 'success') return ['ok', 'Created'];
    if (r.status === 'failed') return ['bad', r.build ? 'Failed' : 'Could not start'];
    if (r.status === 'interrupted') return ['bad', 'Interrupted'];
    return ['run', r.build ? (r.build.status === 'queued' ? 'Queued' : 'Creating') : 'Starting'];
  }
  if (r.status === 'success') return ['ok', r.lockAction ? (r.lockAction === 'lock' ? 'Locked' : 'Unlocked') : r.buildOnly ? 'Built' : 'Deployed'];
  if (r.status === 'interrupted') return ['bad', 'Interrupted'];
  if (r.status === 'failed') return ['bad', r.lockAction ? (r.build ? 'Failed' : 'Could not start') : r.deploy ? 'Deploy failed' : r.build ? 'Build failed' : 'Could not start'];
  if (r.waitingForDeploy) return ['none', r.build ? 'Built · waiting to deploy' : 'Waiting to deploy'];
  if (r.deploy) return ['run', r.deploy.status === 'queued' ? 'Deploy queued' : 'Deploying'];
  if (r.lockAction && r.build) return ['run', r.build.status === 'queued' ? 'Queued' : r.lockAction === 'lock' ? 'Locking' : 'Unlocking'];
  if (r.build) return ['run', r.build.status === 'queued' ? 'Build queued' : 'Building'];
  return ['run', r.latestFromBranch ? 'Finding latest build' : 'Starting'];
}

const PHASE_VERB: Partial<Record<RolloutMode, string>> = { latest: 'starting', lock: 'locking', unlock: 'unlocking', branchcreate: 'creating' };

// ---------- list ----------
interface ListProps {
  /** Which rollouts this page shows (release rollouts vs branch creations share the data). */
  filter: (r: Rollout) => boolean;
  empty: { icon: IconName; title: string; text: string; action?: { label: string; onClick: () => void } };
}

export function useRolloutCount(filter: (r: Rollout) => boolean): { total: number; running: number; succeeded: number; failed: number } {
  const { rollouts, byId } = useRuns();
  return useMemo(() => {
    const st = rollouts.filter(filter).map((x) => rolloutStats(x, byId).status);
    const n = (s: string) => st.filter((x) => x === s).length;
    return { total: st.length, running: n('running'), succeeded: n('success'), failed: n('failed') };
  }, [rollouts, byId, filter]);
}

export function RolloutList({ filter, empty }: ListProps) {
  const { rollouts, byId, loaded } = useRuns();
  const list = useMemo(() => rollouts.filter(filter), [rollouts, filter]);

  // Screen-reader announcement when a rollout changes status (skips the first load).
  const seen = useRef<Map<string, string> | null>(null);
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    if (!loaded) return;
    const next = new Map(list.map((r) => [r.id, rolloutStats(r, byId).status as string]));
    const prev = seen.current;
    if (prev) {
      const msgs = list.filter((r) => prev.get(r.id) && prev.get(r.id) !== next.get(r.id)).map((r) => `${r.branch} rollout ${next.get(r.id)}`);
      if (msgs.length) setAnnounce(msgs.join('. '));
    }
    seen.current = next;
  }, [list, byId, loaded]);

  if (!loaded) return <SkeletonCards />;
  if (!list.length) return <EmptyState icon={empty.icon} title={empty.title} action={empty.action}>{empty.text}</EmptyState>;
  let last = '';
  return (
    <>
      <AnimatePresence initial={false}>
        {list.flatMap((rollout, i) => {
          const stats = rolloutStats(rollout, byId);
          const day = dayLabel(rollout.createdAt);
          const out: ReactNode[] = [];
          if (day !== last) { out.push(<DayDivider key={`day-${day}`} label={day} />); last = day; }
          out.push(
            <ListItem key={rollout.id}>
              <RolloutCard rollout={rollout} stats={stats} defaultOpen={stats.status === 'running' || i === 0} />
            </ListItem>,
          );
          return out;
        })}
      </AnimatePresence>
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
    </>
  );
}

function RolloutCard({ rollout, stats, defaultOpen }: { rollout: Rollout; stats: Stats; defaultOpen: boolean }) {
  const { items, c, status } = stats;
  const [userOpen, setUserOpen] = useState<boolean | undefined>(() => expanded.get(rollout.id));
  const open = userOpen ?? defaultOpen;
  const copy = useCopy();
  const { abort, retry } = useJobActions();

  const toggle = () => {
    expanded.set(rollout.id, !open);
    setUserOpen(!open);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  };

  const done = c.ok + c.bad + c.aborted;
  const pill = status === 'running' ? `Running ${done}/${c.total}` : status === 'failed' ? `${c.bad} of ${c.total} failed`
    : status === 'aborted' ? `${c.aborted} of ${c.total} aborted` : `Succeeded ${c.ok}/${c.total}`;
  const abortable = items.filter((r) => isActive(r) && !r.abortRequested).length;
  const withSnapshot = items.filter((r) => r.snapshot);
  const retryable = items.filter(isRetryable).length;
  const pct = (n: number) => `${(c.total ? (n / c.total) * 100 : 0).toFixed(1)}%`;
  const create = rollout.mode === 'branchcreate';

  const phases = [
    c.building && `${c.building} ${PHASE_VERB[rollout.mode] ?? 'building'}`,
    c.deploying && `${c.deploying} deploying`,
    c.waiting && `${c.waiting} waiting to deploy`,
    c.pending && `${c.pending} queued`,
  ].filter(Boolean).join(' · ');

  const sub = create
    ? `Create branch · ${rollout.newVersion} · ${plural(c.total, 'repo')}`
    : `${ROLLOUT_MODE_LABEL[rollout.mode] || ROLLOUT_MODE_LABEL.latest} · ${plural(c.total, 'app')}`;

  return (
    <article className={`card ro${open ? ' is-open' : ''}`}>
      <div className="ro-head" role="button" tabIndex={0} aria-expanded={open} onClick={toggle} onKeyDown={onKey}>
        <Cue icon={create ? 'branch' : 'layers'} />
        <div className="run-main">
          <div className="ro-title">
            {create ? (
              <>
                <span>{rollout.parentBranch}</span>
                <Icon name="arrow" size={13} width={2} />
                <span>{rollout.branch}</span>
              </>
            ) : (
              <>
                <span>{rollout.branch}</span>
                {rollout.env && (
                  <>
                    <Icon name="arrow" size={13} width={2} />
                    <span>{rollout.env}</span>
                  </>
                )}
              </>
            )}
          </div>
          <div className="ro-sub">{sub}{status === 'running' && phases ? ` · ${phases}` : ''}</div>
        </div>
        <div className="run-side">
          <Pill status={status}>
            <StatusIcon status={status} />
            {pill}
          </Pill>
          <span className="run-time" title={new Date(rollout.createdAt).toLocaleString()}>
            {rollout.finishedAt ? <><Ago ms={rollout.createdAt} /> · {duration(rollout.finishedAt - rollout.createdAt)}</> : <>Started <Ago ms={rollout.createdAt} /></>}
          </span>
        </div>
        <span className="icon-btn ro-chevron" aria-hidden="true"><Icon name="chevronDown" size={16} width={2.2} /></span>
      </div>
      <div className="ro-progress" aria-hidden="true">
        <span className="p-ok" style={{ width: pct(c.ok) }} />
        <span className="p-bad" style={{ width: pct(c.bad) }} />
        <span className="p-abort" style={{ width: pct(c.aborted) }} />
        <span className="p-run" style={{ width: pct(c.run) }} />
      </div>
      <Collapse show={open}>
        <div className="ro-rows">
          {(abortable > 0 || withSnapshot.length > 0 || retryable > 0) && (
            <div className="ro-actions">
              {retryable > 0 && (
                <button type="button" className="ro-start" title="Run the failed and aborted apps again with the same options (snapshot stays snapshot, release stays release)" onClick={() => void retry('rollouts', rollout.id)}>
                  <Icon name="refresh" size={13} width={2.4} />Retry {retryable === 1 ? '1 app' : `${retryable} apps`}
                </button>
              )}
              {withSnapshot.length > 0 && (
                <button
                  type="button"
                  className="ro-start"
                  title="Copy every app's snapshot version, one per line"
                  // One "app: snapshot" line per app that has a snapshot so far (same format as Copy latest builds).
                  onClick={() => void copy(withSnapshot.map((r) => `${r.buildProject}: ${r.snapshot}`).join('\n'), `${plural(withSnapshot.length, 'snapshot')} copied`)}
                >
                  <Icon name="copy" size={13} width={2.2} />Copy {withSnapshot.length === 1 ? 'snapshot' : `all ${withSnapshot.length} snapshots`}
                </button>
              )}
              {abortable > 0 && (
                <button type="button" className="ro-start ro-abort" onClick={() => void abort('rollouts', rollout.id, `every unfinished app of the ${rollout.branch} rollout`)}>
                  <Icon name="xCircle" size={13} width={2.4} />Abort {abortable === 1 ? 'remaining app' : `all ${abortable} remaining`}
                </button>
              )}
            </div>
          )}
          {items.map((r) => <RolloutRow key={r.id} run={r} rollout={rollout} />)}
        </div>
      </Collapse>
    </article>
  );
}

const RolloutRow = memo(function RolloutRow({ run: r, rollout }: { run: Run; rollout: Rollout }) {
  const refresh = useRefreshRuns();
  const { abort, retry } = useJobActions();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState('');
  const [tone, text] = appState(r);

  // Queued apps (waiting for a build or deploy slot) can skip the queue when Jenkins has free executors.
  const queued = r.status === 'pending' || (r.status === 'running' && r.waitingForDeploy);
  const what = r.status === 'pending' && rollout.mode !== 'latest' ? 'build' : 'deploy';
  const startNow = async () => {
    setBusy(true);
    setStartError('');
    try {
      await post(`/api/runs/${enc(r.id)}/start`);
    } catch (err) {
      setStartError((err as Error).message);
      toast((err as Error).message, 'error');
      window.setTimeout(() => setStartError(''), 6000);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const link = (stage: Run['build'], name: string): ReactNode => (stage?.url ? (
    <a href={`${stage.url}console`} target="_blank" rel="noopener noreferrer">
      {name} #{stage.number}
      <Icon name="external" size={11} width={2.4} />
    </a>
  ) : null);

  return (
    <div className="ro-row" title={r.error || undefined}>
      <span className="ro-app" title={r.buildProject}>{r.buildProject}</span>
      <span className="ro-state">
        {tone === 'run' ? <Spinner size={13} width={2.6} /> : <span className={`dot ${tone}`} />}
        {text}
      </span>
      <span className="ro-ver">
        {startError ? <span className="ro-start-error">{startError}</span> : r.snapshot ? (
          <>
            <code title={r.snapshot}>{midTruncate(r.snapshot)}</code>
            <CopyButton className="ro-copy" text={r.snapshot} label={`Copy ${r.snapshot}`} title="Copy snapshot version" what="Version copied" />
          </>
        ) : null}
      </span>
      <span className="ro-links">
        {isRetryable(r) && (
          <button type="button" className="ro-start" title={`Run ${r.buildProject} again with the same options`} aria-label={`Retry ${r.buildProject}`} onClick={() => void retry('runs', r.id)}>
            <Icon name="refresh" size={12} width={2.4} />Retry
          </button>
        )}
        {queued && (
          <button type="button" className="ro-start" title={`Start the ${what} now instead of waiting for a free slot`} aria-label={`Start ${r.buildProject} now`} disabled={busy} onClick={() => void startNow()}>
            {busy ? <Spinner size={12} width={2.6} /> : <Icon name="play" size={12} width={2.2} />}Start now
          </button>
        )}
        {link(r.build, r.lockAction || r.branchCreate ? 'Job' : 'Build')}
        {link(r.deploy, 'Deploy')}
        {isActive(r) && !r.abortRequested && (
          <button type="button" className="ro-start ro-abort is-icon" title={`Abort ${r.buildProject}`} aria-label={`Abort ${r.buildProject}`} onClick={() => void abort('runs', r.id, `${r.buildProject} @ ${r.branch}`)}>
            <Icon name="x" size={13} width={2.6} />
          </button>
        )}
      </span>
    </div>
  );
});

