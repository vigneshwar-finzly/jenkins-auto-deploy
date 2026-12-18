import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, enc } from '../lib/api';
import { humanize, isBool, isField } from '../lib/format';
import type { ParamDef, ParamValues } from '../lib/types';
import { CheckRow } from '../ui/primitives';

// The branch Jenkinsfile's parameters, read from Jenkins for a project + branch (cached server-side).
// Values the user changed survive a re-render of the list; `resetOnChange` drops them when the project/branch changes.
export function useBuildParams(project: string, branch: string, { enabled = true, resetOnChange = true, hide }: { enabled?: boolean; resetOnChange?: boolean; hide?: string | null } = {}) {
  const key = enabled && project && branch ? `${project}|${branch}` : '';
  const [loaded, setLoaded] = useState<{ key: string; defs: ParamDef[] }>({ key: '', defs: [] });
  const [values, setValues] = useState<Record<string, boolean | string>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!key) { setLoaded({ key: '', defs: [] }); return; }
    let cancelled = false;
    setError('');
    api<ParamDef[]>(`/api/build-params?project=${enc(project)}&branch=${enc(branch)}`)
      .then((defs) => { if (!cancelled) { if (resetOnChange) setValues({}); setLoaded({ key, defs }); } })
      .catch((err: Error) => { if (!cancelled) { setLoaded({ key, defs: [] }); setError(err.message); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const defs = loaded.key === key ? loaded.defs : [];
  // A self-deploying project's environment parameter (STAGE) is driven by the Environment field, not shown here.
  const bools = useMemo(() => defs.filter(isBool), [defs]);
  const fields = useMemo(() => defs.filter((d) => isField(d) && d.name !== hide), [defs, hide]);

  const valueOf = (d: ParamDef): boolean | string =>
    values[d.name] !== undefined ? values[d.name] : isBool(d) ? d.default === true : d.default == null ? '' : String(d.default);

  const selected = (): ParamValues => Object.fromEntries([
    ...bools.map((d) => [d.name, valueOf(d) === true] as const),
    ...fields.map((d) => [d.name, String(valueOf(d)).trim()] as const),
  ]);

  return {
    defs, bools, fields, error, loading: Boolean(key) && loaded.key !== key,
    valueOf, selected,
    set: (name: string, v: boolean | string) => setValues((prev) => ({ ...prev, [name]: v })),
  };
}

export type BuildParamsState = ReturnType<typeof useBuildParams>;

// Dropdowns / inputs, then checkboxes, for whatever the branch job defines. Nothing is hard-coded per project.
export function BuildParamFields({ params, idPrefix, hints, lead }: { params: BuildParamsState; idPrefix: string; hints?: boolean; lead?: ReactNode }) {
  const { fields, bools, valueOf, set } = params;
  return (
    <>
      {fields.length > 0 && (
        <div className="param-fields">
          {fields.map((d) => {
            const id = `${idPrefix}-${d.name}`;
            const value = String(valueOf(d));
            return (
              <div className="field" key={d.name}>
                <label className="field-label" htmlFor={id} title={d.name}>{humanize(d.name)}</label>
                {d.choices ? (
                  <select id={id} className="tool-select" value={value} onChange={(e) => set(d.name, e.target.value)}>
                    {d.choices.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                ) : d.type === 'TextParameterDefinition' ? (
                  <textarea id={id} className="param-text" rows={2} spellCheck={false} value={value} onChange={(e) => set(d.name, e.target.value)} />
                ) : (
                  <input id={id} className="param-text" spellCheck={false} value={value} onChange={(e) => set(d.name, e.target.value)} />
                )}
                {hints && d.description && <div className="param-hint">{d.description}</div>}
              </div>
            );
          })}
        </div>
      )}
      {(lead || bools.length > 0) && (
        <div className="checks">
          {lead}
          {lead && bools.length > 0 && <div className="check-sep" />}
          {bools.length > 0 && (
            <div className="checks param-checks" role="group" aria-label="Jenkins build parameters">
              {bools.map((d) => (
                <CheckRow key={d.name} checked={valueOf(d) === true} onChange={(on) => set(d.name, on)} title={`${d.name}${d.description ? `\n${d.description}` : ''}`}>
                  {humanize(d.name)}
                </CheckRow>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
