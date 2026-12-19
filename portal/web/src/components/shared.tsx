import { motion } from 'framer-motion';
import { useCallback, type ReactNode } from 'react';
import { ago } from '../lib/format';
import { post, enc } from '../lib/api';
import { useNow, useRefreshRuns } from '../lib/data';
import type { RunStatus } from '../lib/types';
import { useFeedback } from '../ui/feedback';
import { Icon, Spinner, type IconName } from '../ui/Icon';

// "3m ago" that keeps itself fresh.
export function Ago({ ms }: { ms: number }) {
  useNow(30000);
  return <>{ago(ms)}</>;
}

// A card that slides open when it appears and closes when it goes. Overflow is only clipped while it animates, so shadows survive.
export function ListItem({ children }: { children: ReactNode }) {
  return (
    <motion.div
      className="list-item"
      layout="position"
      initial={{ opacity: 0, height: 0, overflow: 'hidden' }}
      animate={{ opacity: 1, height: 'auto', transitionEnd: { overflow: 'visible' } }}
      exit={{ opacity: 0, height: 0, overflow: 'hidden', transition: { duration: 0.2 } }}
      transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
    >
      {children}
    </motion.div>
  );
}

export const RUN_LABEL: Record<RunStatus, string> = {
  pending: 'Pending', running: 'Running', success: 'Succeeded', failed: 'Failed', interrupted: 'Interrupted', aborted: 'Aborted',
};

export function StatusIcon({ status }: { status: RunStatus }) {
  if (status === 'pending') return <Icon name="clock" size={14} width={2.2} />;
  if (status === 'running') return <Spinner size={14} width={2.4} />;
  if (status === 'success') return <Icon name="checkCircle" size={14} width={2.2} />;
  return <Icon name="xCircle" size={14} width={2.2} />;
}

export function Pill({ status, children, title }: { status: string; children: ReactNode; title?: string }) {
  return (
    <span className={`pill ${status}`} title={title}>
      {children}
    </span>
  );
}

// Leading icon tile of a run or rollout card.
export function Cue({ icon }: { icon: IconName }) {
  return (
    <span className="app-tile" aria-hidden="true">
      <Icon name={icon} size={18} />
    </span>
  );
}

export function Tags({ items }: { items: string[] }) {
  return items.length ? (
    <span className="tags">
      {items.map((t) => (
        <span className="tag" key={t}>{t}</span>
      ))}
    </span>
  ) : null;
}

// ---------------------------------------------------------------------------------------------
// Abort / retry / start-now for runs and rollouts. A stopped build or deploy can't be resumed, so aborting asks first.
export function useJobActions() {
  const { confirm, toast } = useFeedback();
  const refresh = useRefreshRuns();

  const abort = useCallback(async (kind: 'runs' | 'rollouts', id: string, what: string) => {
    const ok = await confirm({
      title: `Abort ${what}?`,
      message: 'Queued work is cancelled and a running Jenkins build or deploy is stopped. This can’t be resumed; use Retry to run it again.',
      confirmLabel: 'Abort',
      danger: true,
      icon: 'xCircle',
    });
    if (!ok) return;
    try {
      await post(`/api/${kind}/${enc(id)}/abort`);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    await refresh();
  }, [confirm, toast, refresh]);

  const retry = useCallback(async (kind: 'runs' | 'rollouts', id: string) => {
    try {
      await post(`/api/${kind}/${enc(id)}/retry`);
      toast('Started again with the same options', 'ok');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    await refresh();
  }, [toast, refresh]);

  return { abort, retry };
}

// Fleet state at a glance above a run list.
export function StatChips({ running, succeeded, failed }: { running: number; succeeded: number; failed: number }) {
  return (
    <div className="stat-chips" role="group" aria-label="Run summary">
      <span className="stat-chip is-run"><b>{running}</b> running</span>
      <span className="stat-chip is-ok"><b>{succeeded}</b> succeeded</span>
      <span className="stat-chip is-bad"><b>{failed}</b> failed</span>
    </div>
  );
}

export function DayDivider({ label }: { label: string }) {
  return <div className="day-divider" role="presentation">{label}</div>;
}
