import type { BuildRef, Meta, ParamDef, Run } from './types';

export function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export const branchSlug = (b: string) => b.replace(/\//g, '-');

// Same naming as snapshotFor() in server.js.
export function snapshotFor(meta: Meta, branch: string, n: number, release = false): string {
  const format = release ? meta.releaseFormat || '{branchSlug}.{number}.RELEASE' : meta.snapshotFormat;
  return format.replace('{branchSlug}', branchSlug(branch)).replace('{branch}', branch).replace('{number}', String(n));
}

export type Tone = 'ok' | 'bad' | 'run' | 'none' | '';

export function resultTone(build?: BuildRef | null): Tone {
  if (!build) return 'none';
  if (!build.result) return 'run';
  return build.result === 'SUCCESS' ? 'ok' : build.result === 'FAILURE' ? 'bad' : '';
}

const LABELS: Record<string, string> = { TRIVY_ENABLED: 'Trivy scan' };
const WORDS: Record<string, string> = { ui: 'UI', sca: 'SCA', scascan: 'SCA', staticscan: 'static', api: 'API', oss: 'OSS' };

// SKIP_UI_BUILD -> "Skip UI build"
export function humanize(name: string): string {
  if (LABELS[name]) return LABELS[name];
  const text = name.toLowerCase().replace(/_enabled$/, '').split('_').map((w) => WORDS[w] || w).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Every non-boolean parameter of a branch job is shown as a dropdown or input.
export const FIELD_TYPES = ['ChoiceParameterDefinition', 'StringParameterDefinition', 'TextParameterDefinition'];
export const isBool = (d: ParamDef) => d.type === 'BooleanParameterDefinition';
export const isField = (d: ParamDef) => !isBool(d) && (FIELD_TYPES.includes(d.type) || Boolean(d.choices));

export const isActive = (r: Run) => r.status === 'running' || r.status === 'pending';
// An abort takes a few seconds: Jenkins has to cancel the queue item or stop the build before the run ends.
export const isAborting = (r: Run) => isActive(r) && Boolean(r.abortRequested);
export const isRetryable = (r: Run) => r.status === 'failed' || r.status === 'aborted' || r.status === 'interrupted';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function matchTerms(text: string, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = text.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

// "Today" / "Yesterday" / "Mon, 3 Mar" label used by the day dividers in the run lists.
export function dayLabel(ms: number): string {
  const d = new Date(ms);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

// Shortens the middle of a long string and keeps the distinctive tail (build number + SNAPSHOT).
export function midTruncate(s: string, max = 44, tail = 20): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - tail - 1)}…${s.slice(-tail)}`;
}
