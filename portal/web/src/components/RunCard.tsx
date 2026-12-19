import { memo, useState, type ReactNode } from 'react';
import { duration, humanize, isActive, isAborting, midTruncate } from '../lib/format';
import { useNow } from '../lib/data';
import type { Run, Stage } from '../lib/types';
import { ActionMenu, type MenuItem } from '../ui/ActionMenu';
import { CopyButton, useCopy } from '../ui/feedback';
import { Icon, Spinner } from '../ui/Icon';
import { Collapse } from '../ui/primitives';
import { Ago, Cue, Pill, RUN_LABEL, StatusIcon, Tags, useJobActions } from './shared';

// ---------- pipeline steps (Build -> Deploy) ----------
type NodeStatus = 'waiting' | 'skipped' | 'queued' | 'running' | 'success' | 'failed' | 'aborted';
interface NodeOpts { skipped?: boolean; notStarted?: boolean; finished?: boolean; skipLabel?: string | null; waitLabel?: string | null }

function nodeStatus(stage: Stage | null | undefined, o: NodeOpts): NodeStatus {
  if (o.notStarted) return 'failed';
  if (o.skipped || (!stage && o.finished)) return 'skipped';
  return stage ? (stage.status as NodeStatus) : 'waiting';
}

function StepNode({ name, stage, opts, now, trail }: { name: string; stage?: Stage | null; opts: NodeOpts; now: number; trail?: ReactNode }) {
  const status = nodeStatus(stage, opts);
  let meta: string;
  if (opts.notStarted) meta = 'Could not start';
  else if (status === 'skipped') meta = opts.skipLabel || (opts.skipped ? 'Skipped' : 'Not run');
  else if (status === 'waiting') meta = opts.waitLabel || 'Waiting';
  else if (status === 'queued') meta = stage?.why ? `Queued · ${stage.why}` : 'Queued';
  else if (status === 'running') meta = stage?.startedAt ? `Running · ${duration(now - stage.startedAt)}` : 'Running';
  else if (status === 'failed' || status === 'aborted') {
    const result = stage?.result || (status === 'aborted' ? 'ABORTED' : 'FAILED');
    const label = result.charAt(0) + result.slice(1).toLowerCase();
    meta = stage?.duration ? `${label} after ${duration(stage.duration)}` : label;
  } else meta = stage?.duration ? duration(stage.duration) : 'Done';

  const glyph = {
    success: <Icon name="check" size={12} width={3.2} />,
    failed: <Icon name="x" size={12} width={3.2} />,
    aborted: <Icon name="x" size={12} width={3.2} />,
    running: <Spinner size={14} width={2.6} />,
    queued: <Icon name="clock" size={13} width={2.4} />,
    skipped: <Icon name="minus" size={12} width={2.8} />,
    waiting: null,
  }[status];

  return (
    <div className={`node ${status}`}>
      <div className="rail">
        <span className="node-dot">{glyph}</span>
        {trail}
      </div>
      <div className="node-title">
        {name}
        {stage?.url && (
          <a href={`${stage.url}console`} target="_blank" rel="noopener noreferrer" title="Open console in Jenkins">
            #{stage.number}
            <Icon name="external" size={11} width={2.4} />
          </a>
        )}
      </div>
      <div className="node-meta" title={meta}>{meta}</div>
    </div>
  );
}

function Connector({ run, now }: { run: Run; now: number }) {
  const b = run.build;
  let cls = '';
  let pct = 0;
  if (run.reusedSnapshot || b?.status === 'success') { cls = 'is-ok'; pct = 100; }
  else if (b?.status === 'running' && b.startedAt && (b.estimatedDuration ?? 0) > 0) {
    cls = 'is-run';
    pct = Math.min(96, ((now - b.startedAt) / (b.estimatedDuration as number)) * 100);
  }
  return (
    <span className={`connector ${cls}`} aria-hidden="true">
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

function runTime(r: Run, now: number): ReactNode {
  if (r.status === 'pending') return 'Waiting for a build slot';
  if (r.waitingForDeploy) return 'Built · waiting to deploy';
  if (r.status === 'running') {
    const stage = r.deploy || r.build;
    if (stage?.status === 'running' && stage.startedAt) {
      const elapsed = duration(now - stage.startedAt);
      return (stage.estimatedDuration ?? 0) > 0 ? `${elapsed} of ~${duration(stage.estimatedDuration as number)}` : elapsed;
    }
    return 'Starting…';
  }
  return (
    <>
      <Ago ms={r.createdAt} />
      {r.finishedAt ? ` · ${duration(r.finishedAt - r.createdAt)}` : ''}
    </>
  );
}

// ---------- the card ----------
export const RunCard = memo(function RunCard({ run: r }: { run: Run }) {
  const active = isActive(r);
  // Live clock only while something is running; finished cards just refresh their "ago" text.
  const now = useNow(active ? 1000 : 30000);
  const [logOpen, setLogOpen] = useState(false);
  const copy = useCopy();
  const { abort } = useJobActions();

  const app = r.deployProjectName || r.buildProject;
  const lockLabel = r.lockAction === 'lock' ? 'Lock branch' : 'Unlock branch';
  const source = r.lockAction ? r.branch : r.restart ? 'Restart' : r.latestFromBranch ? `${r.branch} · latest` : r.reusedSnapshot ? 'Existing snapshot' : r.branch;
  const target = r.lockAction ? lockLabel : r.buildOnly ? 'Build only' : r.env;
  const failed = r.status === 'failed' || r.status === 'interrupted';
  const finished = !active;
  const buildOk = r.reusedSnapshot || r.build?.status === 'success';
  const options = [
    ...(r.rolloutId ? ['Rollout'] : []),
    ...Object.entries(r.buildParams || {}).filter(([, on]) => on).map(([k]) => humanize(k)),
  ];

  const items: MenuItem[] = [
    { key: 'log', icon: 'log', label: logOpen ? 'Hide log' : 'View log', onSelect: () => setLogOpen((v) => !v) },
  ];
  if (r.snapshot) items.push({ key: 'copy', icon: 'copy', label: 'Copy version', onSelect: () => void copy(r.snapshot as string, 'Version copied') });
  if (r.build?.url) items.push({ key: 'build', icon: 'external', label: 'Open build in Jenkins', href: `${r.build.url}console` });
  if (r.deploy?.url) items.push({ key: 'deploy', icon: 'external', label: `Open ${r.restart ? 'restart' : 'deploy'} in Jenkins`, href: `${r.deploy.url}console` });
  if (active && !r.abortRequested) {
    items.push({ key: 'abort', icon: 'xCircle', label: 'Abort', danger: true, onSelect: () => void abort('runs', r.id, `${app}${r.branch ? ` @ ${r.branch}` : ''}`) });
  }

  return (
    <article className="card run">
      <div className="run-row">
        <Cue icon={r.restart ? 'refresh' : 'package'} />
        <div className="run-main">
          <div className="run-app" title={app}>{app}</div>
          <div className="run-route">
            <span title={source}>{source}</span>
            <Icon name="arrow" size={13} width={2} />
            <strong>{target}</strong>
          </div>
        </div>
        <div className="stepper">
          {r.lockAction ? (
            <StepNode name={lockLabel} stage={r.build} opts={{ notStarted: failed && !r.build, finished }} now={now} />
          ) : r.restart ? (
            <StepNode name="Restart" stage={r.deploy} opts={{ notStarted: failed && !r.deploy, finished }} now={now} />
          ) : (
            <>
              <StepNode
                name="Build"
                stage={r.build}
                now={now}
                opts={{ skipped: r.reusedSnapshot, notStarted: failed && !r.reusedSnapshot && !r.build, finished, skipLabel: r.sourceBuildNumber ? `Reused #${r.sourceBuildNumber}` : null }}
                trail={<Connector run={r} now={now} />}
              />
              <StepNode
                name="Deploy"
                stage={r.deploy}
                now={now}
                opts={{
                  notStarted: failed && Boolean(buildOk) && !r.deploy && !r.buildOnly && !r.selfDeploy,
                  finished: finished || Boolean(r.buildOnly) || Boolean(r.selfDeploy),
                  skipLabel: r.buildOnly ? 'Not requested' : r.selfDeploy ? 'Done by the pipeline' : null,
                  waitLabel: r.waitingForDeploy ? 'Waiting for a deploy slot' : null,
                }}
              />
            </>
          )}
        </div>
        <div className="run-side">
          <Pill status={r.status} title={r.error}>
            <StatusIcon status={r.status} />
            {isAborting(r) ? 'Aborting…' : RUN_LABEL[r.status] || r.status}
          </Pill>
          <span className="run-time" title={new Date(r.createdAt).toLocaleString()}>{runTime(r, now)}</span>
        </div>
        <ActionMenu label={`Actions for ${app}`} items={items} />
      </div>
      {(r.snapshot || options.length > 0) && (
        <div className="run-foot">
          {r.snapshot && (
            <span className="version">
              <code title={r.snapshot}>{midTruncate(r.snapshot)}</code>
              <CopyButton text={r.snapshot} label="Copy version" what="Version copied" size={13} />
            </span>
          )}
          <Tags items={options} />
        </div>
      )}
      <Collapse show={logOpen}>
        <div className="log" tabIndex={0} role="log" aria-label="Run log">
          {r.log.map((l, i) => (
            <div key={i}>
              <span>{new Date(l.time).toLocaleTimeString()}</span>
              {l.message}
            </div>
          ))}
        </div>
      </Collapse>
    </article>
  );
});
