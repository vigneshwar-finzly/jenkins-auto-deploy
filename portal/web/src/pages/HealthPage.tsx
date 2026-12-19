import { AnimatePresence, motion } from 'framer-motion';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ListItem } from '../components/shared';
import { api, enc } from '../lib/api';
import { plural } from '../lib/format';
import { store } from '../lib/storage';
import type { DeployedVersion, DeployedVersions, HealthApp, HealthConfig, HealthResult } from '../lib/types';
import { Combobox } from '../ui/Combobox';
import { CopyButton, useCopy } from '../ui/feedback';
import { Icon, Spinner } from '../ui/Icon';
import { CardHead, CheckRow, EmptyState, Field, Notice, PrimaryButton } from '../ui/primitives';

// The browser can't call the app ping URLs itself (CORS), so each app is checked through GET /api/health/ping, which
// only pings URLs built from health-endpoints.json. Several apps are checked at once and rows fill in as they answer.

type CheckedApp = HealthApp & { group: string };
interface Checked { imageOnly: boolean; env: string; tenant: string; groups: string[]; apps: CheckedApp[]; finishedAt: number | null }
const TENANT_RE = /^([a-z0-9]([a-z0-9-]{0,40}[a-z0-9])?)?$/i;
type State = 'up' | 'down' | 'pending' | 'skip';

export default function HealthPage() {
  const [config, setConfig] = useState<HealthConfig | null>(null);
  const [loadError, setLoadError] = useState('');
  const [env, setEnv] = useState<string | null>(() => store.get<string | null>('healthEnv', null));
  const [tenant, setTenant] = useState<string>(() => store.get<string>('healthTenant', ''));
  const [groups, setGroups] = useState<Set<string>>(() => new Set(store.get<string[]>('healthGroups', ['Platform', 'Payment'])));
  const [checked, setChecked] = useState<Checked | null>(null);
  const [pingResults, setResults] = useState<Map<string, HealthResult>>(new Map());
  const [imageOnly, setImageOnly] = useState<boolean>(() => store.get<boolean>('healthImageOnly', false));
  const [downOnly, setDownOnly] = useState(false);
  const [versions, setVersions] = useState<Record<string, DeployedVersion | null> | null>(null);
  const [versionError, setVersionError] = useState('');
  const token = useRef(0); // bumped by every full check so answers from an older check are dropped
  const configRef = useRef<HealthConfig | null>(null);
  configRef.current = config;
  const [mode, setMode] = useState<Mode>(() => (store.get<string>('healthMode', 'check') === 'compare' ? 'compare' : 'check'));
  const changeMode = (m: Mode) => { setMode(m); store.set('healthMode', m); };

  useEffect(() => {
    api<HealthConfig>('/api/health/config')
      .then((c) => {
        setConfig(c);
        setEnv((e) => (e && c.envs.includes(e) ? e : null));
      })
      // index.html used to be re-read on every refresh but server.js only on start, so a portal started before this page
      // was added would serve the new UI without its API.
      .catch((err: Error) => setLoadError(/not found|404/i.test(err.message)
        ? 'The running portal server predates Health check. Restart it (start-portal.ps1) once no runs are in progress.'
        : err.message));
  }, []);

  const selectedGroups = useMemo(() => (config ? config.groups.filter((g) => groups.has(g.name)) : []), [config, groups]);
  const configured = selectedGroups.flatMap((g) => g.apps).filter((a) => imageOnly || a.contextPath).length;
  // "Deployed image only" mode has no ping: each app's result is derived from its running pods in Skooner.
  const results = useMemo(() => {
    if (!checked?.imageOnly) return pingResults;
    const m = new Map<string, HealthResult>();
    for (const a of checked.apps) {
      const v = versions ? versions[a.app] : undefined;
      m.set(a.app, versionError ? { app: a.app, ok: false, error: 'Deployed image unavailable' }
        : !versions ? { app: a.app, ok: false, pending: true }
        : !v ? { app: a.app, ok: false, error: 'No pod running in Skooner' }
        : v.ready < v.replicas ? { app: a.app, ok: false, error: `${v.ready}/${v.replicas} pods ready` }
        : { app: a.app, ok: true });
    }
    return m;
  }, [checked, pingResults, versions, versionError]);
  const pending = [...results.values()].filter((r) => r.pending).length;

  // Checks the given apps with limited concurrency; rows update as each answer arrives.
  const checkApps = useCallback(async (apps: CheckedApp[], forEnv: string, forTenant: string) => {
    const myToken = token.current;
    setResults((prev) => { const next = new Map(prev); apps.forEach((a) => next.set(a.app, { app: a.app, ok: false, pending: true })); return next; });
    let next = 0;
    const worker = async () => {
      while (next < apps.length) {
        const a = apps[next++];
        let result: HealthResult;
        try {
          result = await api<HealthResult>(`/api/health/ping?env=${enc(forEnv)}&app=${enc(a.app)}&tenant=${enc(forTenant)}`);
        } catch (err) {
          result = { app: a.app, ok: false, error: (err as Error).message };
        }
        if (myToken !== token.current) return;
        setResults((prev) => new Map(prev).set(a.app, result));
      }
    };
    const n = Math.min(configRef.current?.concurrency || 6, apps.length);
    await Promise.all(Array.from({ length: n }, worker));
    if (myToken === token.current) setChecked((c) => (c ? { ...c, finishedAt: Date.now() } : c));
  }, []);

  const fetchVersions = (forEnv: string) => {
    setVersions(null);
    setVersionError('');
    const myToken = token.current;
    api<DeployedVersions>(`/api/health/versions?env=${enc(forEnv)}`)
      .then((v) => { if (myToken === token.current) setVersions(v.versions); })
      .catch((err: Error) => { if (myToken === token.current) setVersionError(`Deployed versions unavailable: ${err.message}`); });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!config || !env || !configured || pending > 0 || !TENANT_RE.test(tenant.trim())) return;
    token.current++;
    const list = selectedGroups.flatMap((g) => [...g.apps].sort((a, b) => a.app.localeCompare(b.app, undefined, { numeric: true, sensitivity: 'base' })).map((a) => ({ ...a, group: g.name })));
    const usedTenant = tenant.trim() || config.defaultTenant || 'banka';
    setChecked({ imageOnly, env, tenant: usedTenant, groups: selectedGroups.map((g) => g.name), apps: list, finishedAt: null });
    setResults(new Map());
    // Deployed versions come from Skooner in one call; a failure only hides the version, not the health result.
    fetchVersions(env);
    if (!imageOnly) void checkApps(list.filter((a) => a.contextPath), env, usedTenant);
  };

  const stateOf = useCallback((a: HealthApp): State => {
    if (!a.contextPath && !checked?.imageOnly) return 'skip';
    const r = results.get(a.app);
    if (!r || r.pending) return 'pending';
    return r.ok ? 'up' : 'down';
  }, [results, checked]);

  const copy = useCopy();
  // "app: version" per deployed app, in the order shown on the page.
  const versionLines = useMemo(() => {
    if (!checked || !versions) return [];
    return checked.groups.flatMap((name) => checked.apps.filter((a) => a.group === name))
      .flatMap((a) => { const v = versions[a.app]; return v ? [`${a.app}: ${v.tag || v.image}`] : []; });
  }, [checked, versions]);
  const down = checked ? checked.apps.filter((a) => results.get(a.app)?.ok === false && !results.get(a.app)?.pending).length : 0;
  const recheck = (apps: CheckedApp[]) => {
    if (!checked || pending) return;
    if (checked.imageOnly) { token.current++; fetchVersions(checked.env); } else void checkApps(apps, checked.env, checked.tenant);
  };

  // Same rule as healthUrl() in server.js: a full URL in health-endpoints.json replaces the template.
  const urlFor = (forEnv: string, forTenant: string, contextPath: string) => (/^https?:\/\//.test(contextPath)
    ? contextPath.replace('{env}', (config!.envHosts || {})[forEnv] || forEnv).replace('{tenant}', forTenant.toLowerCase())
    : config!.urlTemplate.replace('{tenant}', forTenant.toLowerCase()).replace('{env}', (config!.envHosts || {})[forEnv] || forEnv).replace('{domain}', config!.envDomains[forEnv] || config!.defaultDomain).replace('{contextPath}', contextPath));

  const envItems = useMemo(() => (config ? config.envs.map((value) => ({ value })) : []), [config]);
  const count = (apps: HealthApp[]) => { const n = { up: 0, down: 0, pending: 0, skip: 0 }; apps.forEach((a) => n[stateOf(a)]++); return n; };
  const all = checked ? count(checked.apps) : null;

  return (
    <>
    <div className="layout" hidden={mode !== 'check'}>
      <form className="card" autoComplete="off" noValidate onSubmit={onSubmit}>
        <CardHead icon="pulse" title="Health check" />
        <ModeTabs mode={mode} onChange={changeMode} id="hc-mode-a" />
        <Field label="Environment" htmlFor="hEnvInput">
          <Combobox
            id="hEnvInput"
            label="Environment"
            icon="globe"
            items={envItems}
            value={env ?? ''}
            disabled={!config}
            placeholder={config ? 'Select environment' : loadError ? 'Unavailable' : 'Loading…'}
            onCommit={(v) => { setEnv(v); store.set('healthEnv', v); }}
          />
        </Field>
        <Field label="Tenant (optional)" htmlFor="hTenant">
          <div className="input-shell">
            <Icon name="tag" />
            <input
              id="hTenant"
              spellCheck={false}
              autoCapitalize="off"
              placeholder={config ? `${config.defaultTenant} (default)` : 'banka (default)'}
              value={tenant}
              aria-invalid={!TENANT_RE.test(tenant.trim())}
              onChange={(e) => { setTenant(e.target.value); store.set('healthTenant', e.target.value.trim()); }}
            />
          </div>
        </Field>
        <Field label="Apps">
          <div className="checks" role="group" aria-label="Apps">
            {config ? (config.groups.length ? config.groups.map((g) => {
              const n = g.apps.filter((a) => a.contextPath).length;
              return (
                <CheckRow
                  key={g.name}
                  checked={groups.has(g.name)}
                  onChange={(on) => {
                    const next = new Set(groups);
                    if (on) next.add(g.name); else next.delete(g.name);
                    setGroups(next);
                    store.set('healthGroups', [...next]);
                  }}
                >
                  {g.name}<span className="check-meta">{plural(n, 'app')}</span>
                </CheckRow>
              );
            }) : <div className="apps-empty">No app groups in portal.config.json.</div>)
              : loadError ? <div className="apps-empty">App groups unavailable.</div>
                : <div aria-hidden="true" aria-busy="true">{[0, 1].map((i) => <div className="sk-row sk-check" key={i}><div className="skeleton sk-box" /><div className="skeleton sk-line" style={{ width: `${40 + i * 15}%` }} /></div>)}</div>}
          </div>
        </Field>
        <CheckRow checked={imageOnly} onChange={(on) => { setImageOnly(on); store.set('healthImageOnly', on); }}>
          Deployed image only<span className="check-meta">skip ping</span>
        </CheckRow>
        <PrimaryButton type="submit" disabled={!config || !env || !configured || pending > 0 || !TENANT_RE.test(tenant.trim())} labelKey={pending ? 'busy' : 'run'}>
          {pending ? <><Spinner />Checking… {results.size - pending} of {results.size}</>
            : <><Icon name="pulse" size={18} />{configured ? `${imageOnly ? 'Check image of' : 'Check'} ${plural(configured, 'app')}${env ? ` in ${env}` : ''}` : 'Run health check'}</>}
        </PrimaryButton>
        <Notice message={loadError || versionError} />
      </form>

      <section aria-labelledby="healthTitle">
        <div className="runs-head">
          <h2 id="healthTitle">Results</h2>
          {checked && <span className="count-badge">{checked.tenant} · {checked.env}</span>}
          {all && (
            <span className="tags" aria-live="polite">
              {all.up > 0 && <span className="pill success"><Icon name="check" size={13} width={3} />{all.up} up</span>}
              {all.down > 0 && <span className="pill failed"><Icon name="x" size={13} width={3} />{all.down} down</span>}
              {all.pending > 0 && <span className="pill running"><Spinner size={13} width={2.6} />{all.pending} checking</span>}
            </span>
          )}
          <div className="tools">
            <span className="hc-when">{checked?.finishedAt ? `Checked ${new Date(checked.finishedAt).toLocaleTimeString()}` : ''}</span>
            {versionLines.length > 0 && (
              <button type="button" className="tool-btn hc-text-btn" title="Copy every deployed version as app: version lines" onClick={() => void copy(versionLines.join('\n'), `Copied ${plural(versionLines.length, 'version')}`)}>
                <Icon name="copy" size={15} />Copy all versions
              </button>
            )}
            {down > 0 && pending === 0 && (
              <button type="button" className="tool-btn hc-text-btn" onClick={() => recheck(checked!.apps.filter((a) => results.get(a.app)?.ok === false))}>Re-check {down} down</button>
            )}
            <label className="check tool-btn hc-only">
              <input type="checkbox" checked={downOnly} onChange={(e) => setDownOnly(e.target.checked)} />
              <span className="box"><Icon name="check" size={14} width={3} /></span>
              <span>Down only</span>
            </label>
          </div>
        </div>
        <div className="scroll-list">
          {!checked ? (
            <EmptyState icon="pulse" title="No health check yet" action={{ label: 'Choose an environment', onClick: () => document.getElementById('hEnvInput')?.focus() }}>Choose an environment and the app groups, then run the check.</EmptyState>
          ) : (
            <AnimatePresence initial={false}>
              {checked.groups.map((name) => {
                const apps = checked.apps.filter((a) => a.group === name);
                const n = count(apps);
                const shown = downOnly ? apps.filter((a) => stateOf(a) === 'down') : apps;
                const counts = [n.up && `${n.up} up`, n.down && `${n.down} down`, n.pending && `${n.pending} checking`, n.skip && `${n.skip} not configured`].filter(Boolean).join(' · ');
                return (
                  <ListItem key={name}>
                    <article className="card hc-group">
                      <div className="hc-group-head"><h3>{name}</h3><span className="hc-counts">{counts}</span></div>
                      {shown.map((a) => (
                        <HealthRow
                          key={a.app}
                          app={a}
                          state={stateOf(a)}
                          imageOnly={checked.imageOnly}
                          result={results.get(a.app)}
                          url={a.contextPath ? urlFor(checked.env, checked.tenant, a.contextPath) : ''}
                          version={versions ? versions[a.app] ?? null : undefined}
                          onRecheck={() => recheck([a])}
                        />
                      ))}
                      {!shown.length && (
                        <div className="hc-note">
                          {n.pending ? 'Still checking…' : <><Icon name="checkCircle" size={16} width={2.2} />No apps down</>}
                        </div>
                      )}
                    </article>
                  </ListItem>
                );
              })}
            </AnimatePresence>
          )}
        </div>
      </section>
    </div>
    <CompareView config={config} loadError={loadError} hidden={mode !== 'compare'} tabs={<ModeTabs mode={mode} onChange={changeMode} id="hc-mode-b" />} />
    </>
  );
}

type Mode = 'check' | 'compare';

function ModeTabs({ mode, onChange, id }: { mode: Mode; onChange: (m: Mode) => void; id: string }) {
  const tabs: { id: Mode; label: string }[] = [{ id: 'check', label: 'Health check' }, { id: 'compare', label: 'Compare 2 env builds' }];
  return (
    <div className="segmented" role="group" aria-label="Mode">
      {tabs.map((t) => (
        <button key={t.id} type="button" aria-pressed={mode === t.id} onClick={() => onChange(t.id)}>
          {mode === t.id && <motion.span layoutId={id} className="seg-thumb" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Compare 2 env builds ----------
// Reads the deployed image tag of every app in two environments (GET /api/health/versions, one Skooner call each) and
// lines them up side by side. Rows whose builds differ are highlighted.

type Diff = 'same' | 'different' | 'only-baseline' | 'only-other' | 'none';
interface CompareRow { app: string; group: string; baseline: DeployedVersion | null; other: DeployedVersion | null; diff: Diff }
interface Compared { baselineEnv: string; otherEnv: string; rows: CompareRow[]; errors: string[]; comparedAt: number }
const tagOf = (v: DeployedVersion | null) => (v ? v.tag || v.image : '');

function CompareView({ config, loadError, hidden, tabs }: { config: HealthConfig | null; loadError: string; hidden: boolean; tabs: ReactNode }) {
  const [baselineEnv, setBaselineEnv] = useState<string>(() => store.get<string>('compareBaseline', ''));
  const [otherEnv, setOtherEnv] = useState<string>(() => store.get<string>('compareOther', ''));
  const [groups, setGroups] = useState<Set<string> | null>(() => { const g = store.get<string[] | null>('compareGroups', null); return g ? new Set(g) : null; });
  const [result, setResult] = useState<Compared | null>(null);
  const [loading, setLoading] = useState(false);
  const [diffOnly, setDiffOnly] = useState(false);
  const token = useRef(0);
  const copy = useCopy();

  const envItems = useMemo(() => (config ? config.envs.map((value) => ({ value })) : []), [config]);
  // Until the user changes it, every group is selected.
  const selected = useMemo(() => new Set(groups ?? (config ? config.groups.map((g) => g.name) : [])), [groups, config]);
  const valid = !!config && !!baselineEnv && !!otherEnv && baselineEnv !== otherEnv && config.envs.includes(baselineEnv) && config.envs.includes(otherEnv) && selected.size > 0;

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!config || !valid || loading) return;
    const my = ++token.current;
    setLoading(true);
    const [a, b] = await Promise.allSettled([
      api<DeployedVersions>(`/api/health/versions?env=${enc(baselineEnv)}`),
      api<DeployedVersions>(`/api/health/versions?env=${enc(otherEnv)}`),
    ]);
    if (my !== token.current) return;
    const errors = [[baselineEnv, a], [otherEnv, b]].flatMap(([env, r]) => ((r as PromiseSettledResult<DeployedVersions>).status === 'rejected'
      ? [`${env}: ${((r as PromiseRejectedResult).reason as Error).message}`] : []));
    const va = a.status === 'fulfilled' ? a.value.versions : {};
    const vb = b.status === 'fulfilled' ? b.value.versions : {};
    const rows: CompareRow[] = config.groups.filter((g) => selected.has(g.name)).flatMap((g) => [...g.apps]
      .sort((x, y) => x.app.localeCompare(y.app, undefined, { numeric: true, sensitivity: 'base' }))
      .map((app) => {
        const baseline = va[app.app] ?? null;
        const other = vb[app.app] ?? null;
        const diff: Diff = !baseline && !other ? 'none' : !other ? 'only-baseline' : !baseline ? 'only-other'
          : tagOf(baseline) === tagOf(other) ? 'same' : 'different';
        return { app: app.app, group: g.name, baseline, other, diff };
      }));
    setResult({ baselineEnv, otherEnv, rows: errors.length ? [] : rows, errors, comparedAt: Date.now() });
    setLoading(false);
  };

  const count = (rows: CompareRow[]) => { const n = { same: 0, different: 0, only: 0, none: 0 }; rows.forEach((r) => { if (r.diff === 'same') n.same++; else if (r.diff === 'different') n.different++; else if (r.diff === 'none') n.none++; else n.only++; }); return n; };
  const all = result ? count(result.rows) : null;
  const groupNames = result ? [...new Set(result.rows.map((r) => r.group))] : [];
  const mismatches = result ? result.rows.filter((r) => r.diff === 'different' || r.diff === 'only-baseline' || r.diff === 'only-other') : [];
  const mismatchLines = result ? mismatches.map((r) => `${r.app}: ${result.baselineEnv} ${tagOf(r.baseline) || '(not deployed)'} -> ${result.otherEnv} ${tagOf(r.other) || '(not deployed)'}`) : [];

  return (
    <div className="layout" hidden={hidden}>
      <form className="card" autoComplete="off" noValidate onSubmit={run}>
        <CardHead icon="pulse" title="Compare 2 env builds" />
        {tabs}
        <Field label="Baseline environment" htmlFor="cmpBaseInput">
          <Combobox id="cmpBaseInput" label="Baseline environment" icon="globe" items={envItems} value={baselineEnv} disabled={!config}
            placeholder={config ? 'Select baseline environment' : loadError ? 'Unavailable' : 'Loading…'}
            onCommit={(v) => { setBaselineEnv(v); store.set('compareBaseline', v); }} />
        </Field>
        <Field label="Compare with environment" htmlFor="cmpOtherInput">
          <Combobox id="cmpOtherInput" label="Compare with environment" icon="globe" items={envItems} value={otherEnv} disabled={!config}
            placeholder={config ? 'Select environment to compare' : loadError ? 'Unavailable' : 'Loading…'}
            onCommit={(v) => { setOtherEnv(v); store.set('compareOther', v); }} />
        </Field>
        <Field label="Apps">
          <div className="checks" role="group" aria-label="Apps">
            {config ? config.groups.map((g) => (
              <CheckRow key={g.name} checked={selected.has(g.name)} onChange={(on) => {
                const next = new Set(selected);
                if (on) next.add(g.name); else next.delete(g.name);
                setGroups(next);
                store.set('compareGroups', [...next]);
              }}>
                {g.name}<span className="check-meta">{plural(g.apps.length, 'app')}</span>
              </CheckRow>
            )) : <div className="apps-empty">{loadError ? 'App groups unavailable.' : 'Loading…'}</div>}
          </div>
        </Field>
        <PrimaryButton type="submit" disabled={!valid || loading} labelKey={loading ? 'busy' : 'run'}>
          {loading ? <><Spinner />Comparing…</> : <><Icon name="pulse" size={18} />Compare builds</>}
        </PrimaryButton>
        <Notice message={loadError || (baselineEnv && baselineEnv === otherEnv ? 'Choose two different environments.' : '')} />
      </form>

      <section aria-labelledby="cmpTitle">
        <div className="runs-head">
          <h2 id="cmpTitle">Comparison</h2>
          {result && <span className="count-badge">{result.baselineEnv} ↔ {result.otherEnv}</span>}
          {all && !result!.errors.length && (
            <span className="tags" aria-live="polite">
              {all.different + all.only > 0 && <span className="pill failed"><Icon name="x" size={13} width={3} />{all.different + all.only} differ</span>}
              {all.same > 0 && <span className="pill success"><Icon name="check" size={13} width={3} />{all.same} same</span>}
            </span>
          )}
          <div className="tools">
            <span className="hc-when">{result ? `Compared ${new Date(result.comparedAt).toLocaleTimeString()}` : ''}</span>
            {mismatchLines.length > 0 && (
              <button type="button" className="tool-btn hc-text-btn" title="Copy every difference as app: baseline -> other lines" onClick={() => void copy(mismatchLines.join('\n'), `Copied ${plural(mismatchLines.length, 'difference')}`)}>
                <Icon name="copy" size={15} />Copy differences
              </button>
            )}
            <label className="check tool-btn hc-only">
              <input type="checkbox" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} />
              <span className="box"><Icon name="check" size={14} width={3} /></span>
              <span>Differences only</span>
            </label>
          </div>
        </div>
        <div className="scroll-list">
          {!result ? (
            <EmptyState icon="pulse" title="No comparison yet" action={{ label: 'Choose baseline environment', onClick: () => document.getElementById('cmpBaseInput')?.focus() }}>
              Choose two environments to see which builds are deployed in each and where they differ.
            </EmptyState>
          ) : result.errors.length ? (
            <article className="card hc-group"><div className="hc-note cmp-error">{result.errors.map((m) => <div key={m}>{m}</div>)}</div></article>
          ) : groupNames.map((name) => {
            const rows = result.rows.filter((r) => r.group === name);
            const n = count(rows);
            const shown = diffOnly ? rows.filter((r) => r.diff !== 'same' && r.diff !== 'none') : rows;
            const counts = [n.different + n.only && `${n.different + n.only} differ`, n.same && `${n.same} same`, n.none && `${n.none} not deployed`].filter(Boolean).join(' · ');
            return (
              <ListItem key={name}>
                <article className="card hc-group">
                  <div className="hc-group-head"><h3>{name}</h3><span className="hc-counts">{counts}</span></div>
                  <div className="cmp-cols" aria-hidden="true"><span>App</span><span>{result.baselineEnv}</span><span>{result.otherEnv}</span><span>Result</span></div>
                  {shown.map((r) => <CompareRowView key={r.app} row={r} baselineEnv={result.baselineEnv} otherEnv={result.otherEnv} />)}
                  {!shown.length && <div className="hc-note"><Icon name="checkCircle" size={16} width={2.2} />No differences</div>}
                </article>
              </ListItem>
            );
          })}
        </div>
      </section>
    </div>
  );
}

const DIFF_LABEL: Record<Diff, string> = { same: 'Same build', different: 'Different build', 'only-baseline': 'Only in baseline', 'only-other': 'Only in compared env', none: 'Not deployed' };

const CompareRowView = memo(function CompareRowView({ row: r, baselineEnv, otherEnv }: { row: CompareRow; baselineEnv: string; otherEnv: string }) {
  const cell = (v: DeployedVersion | null, env: string) => (v
    ? <span className="cmp-cell" data-label={env}>{tagOf(v).split(', ').map((t) => <span key={t} className="hc-chip">{t}</span>)}{v.ready < v.replicas && <span className="hc-chip is-warn">{v.ready}/{v.replicas} ready</span>}</span>
    : <span className="cmp-cell cmp-missing" data-label={env}>Not deployed</span>);
  return (
    <div className={`hc-row cmp-row is-${r.diff}`}>
      <div className="hc-app" title={r.app}>{r.app}</div>
      {cell(r.baseline, baselineEnv)}
      {cell(r.other, otherEnv)}
      <span className="cmp-result">{DIFF_LABEL[r.diff]}</span>
    </div>
  );
});

const STATE_LABEL: Record<State, string> = { up: 'Up', down: 'Down', pending: 'Checking', skip: 'Not configured' };

const HealthRow = memo(function HealthRow({ app, state: s, result: r, url, version, imageOnly, onRecheck }: {
  app: CheckedApp; imageOnly: boolean; state: State; result?: HealthResult; url: string; version?: DeployedVersion | null; onRecheck: () => void;
}) {
  const mark = s === 'up' ? <Icon name="checkCircle" size={20} width={2.2} />
    : s === 'down' ? <Icon name="xCircle" size={20} width={2.2} />
    : s === 'pending' ? <Spinner size={18} width={2.4} />
    : <Icon name="minusCircle" size={20} />;
  const text = s === 'up' ? (imageOnly ? 'Running' : `${r?.status} · ${r?.ms} ms`) : s === 'down' ? (r?.status ? `HTTP ${r.status}` : imageOnly ? 'Not running' : 'Down') : s === 'pending' ? 'Checking…' : 'Skipped';
  return (
    <div className={`hc-row is-${s}`}>
      <span className="hc-icon" role="img" aria-label={STATE_LABEL[s]}>
        <motion.span key={s} style={{ display: 'grid' }} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 26 }}>{mark}</motion.span>
      </span>
      <div className="hc-main">
        <div className="hc-app" title={app.app}>{app.app}</div>
        {url && !imageOnly ? <a className="hc-url" href={url} target="_blank" rel="noopener noreferrer" title={url}>{url}</a>
          : imageOnly ? null : <span className="hc-url">No ping path in health-endpoints.json</span>}
        {version !== undefined && (version ? (
          <div className="hc-ver" title={version.image}>
            {version.link ? <a className="hc-ver-link" href={version.link} target="_blank" rel="noopener noreferrer" title="Open this app's pod in Skooner">Deployed<Icon name="external" size={11} width={2.4} /></a> : <span className="hc-ver-label">Deployed</span>}
            {(version.tag || version.image).split(', ').map((t) => <span key={t} className="hc-chip">{t}</span>)}
            {version.ready < version.replicas && <span className="hc-chip is-warn">{version.ready}/{version.replicas} pods ready</span>}
            <CopyButton size={13} className="hc-copy" label={`Copy ${app.app} version`} title="Copy app and version" what={`Copied ${app.app} version`} text={`${app.app}: ${version.tag || version.image}`} />
          </div>
        ) : (
          <div className="hc-url" title='No running pod matches this app in Skooner (not deployed here, or named differently: see "aliases" in skooner.json)'>No pod running in Skooner</div>
        ))}
        {s === 'down' && r?.error && <div className="hc-error">{r.status ? r.error.replace(/^HTTP \d+:?\s*/, '') : r.error}</div>}
      </div>
      <span className="hc-result">{text}</span>
      {url || imageOnly ? (
        <button type="button" className="icon-btn" aria-label={`Check ${app.app} again`} title="Check again" disabled={s === 'pending'} onClick={onRecheck}>
          <Icon name="refresh" size={15} />
        </button>
      ) : <span />}
    </div>
  );
});
