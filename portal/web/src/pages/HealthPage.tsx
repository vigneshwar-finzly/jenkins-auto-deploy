import { AnimatePresence, motion } from 'framer-motion';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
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
    <div className="layout">
      <form className="card" autoComplete="off" noValidate onSubmit={onSubmit}>
        <CardHead icon="pulse" title="Health check" />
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
  );
}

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
