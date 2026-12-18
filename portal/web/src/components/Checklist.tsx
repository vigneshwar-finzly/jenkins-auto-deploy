import { memo, type ReactNode } from 'react';
import { Collapse, Box, Highlight, SkeletonChecklist } from '../ui/primitives';
import { Icon } from '../ui/Icon';

export interface ChecklistItem {
  key: string;
  disabled?: boolean;
  title?: string;
  meta?: ReactNode;
}

export interface ChecklistGroup {
  name: string;
  items: ChecklistItem[];
  /** Tooltip on the header, e.g. which configured apps are not on this branch. */
  headTitle?: string;
  /** Extra text after "n of m". */
  countNote?: string;
  /** Extra header controls (e.g. a copy button). */
  extra?: ReactNode;
}

interface Props {
  groups: ChecklistGroup[];
  selected: Set<string>;
  collapsed: Set<string>;
  filter: string;
  ariaLabel: string;
  onToggle: (key: string, on: boolean) => void;
  onToggleGroup: (group: string, on: boolean) => void;
  onToggleCollapse: (group: string) => void;
  /** Shown instead of the list (loading, errors, "choose a branch first"). */
  message?: string;
  /** Show skeleton rows instead of the list while the items load. */
  loading?: boolean;
  emptyFilter: string;
}

// Grouped checklist with a tri-state group checkbox and collapsible groups; shared by Release rollout and Branch creation.
export function Checklist({ groups, selected, collapsed, filter, ariaLabel, onToggle, onToggleGroup, onToggleCollapse, message, loading, emptyFilter }: Props) {
  const filtering = Boolean(filter.trim());
  const shown = groups.filter((g) => g.items.length);
  return (
    <div className="apps-list" role="group" aria-label={ariaLabel} aria-busy={loading || undefined}>
      {loading ? (
        <SkeletonChecklist />
      ) : message ? (
        <div className="apps-empty" role="status">{message}</div>
      ) : shown.length ? (
        shown.map((g) => {
          const ok = g.items.filter((i) => !i.disabled);
          const sel = ok.filter((i) => selected.has(i.key)).length;
          const isCollapsed = !filtering && collapsed.has(g.name);
          return (
            <div className={`app-group${isCollapsed ? ' is-collapsed' : ''}`} key={g.name}>
              <div className="group-head" title={g.headTitle}>
                <label>
                  <Box
                    checked={ok.length > 0 && sel === ok.length}
                    indeterminate={sel > 0 && sel < ok.length}
                    disabled={!ok.length}
                    onChange={(on) => onToggleGroup(g.name, on)}
                  />
                  <span>{g.name}</span>
                </label>
                <span className="group-count">{sel} of {ok.length}{g.countNote ? ` · ${g.countNote}` : ''}</span>
                {g.extra ?? <span />}
                <button
                  type="button"
                  className="icon-btn"
                  aria-expanded={!isCollapsed}
                  aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${g.name}`}
                  onClick={() => onToggleCollapse(g.name)}
                >
                  <Icon name="chevronDown" size={15} width={2.2} />
                </button>
              </div>
              <Collapse show={!isCollapsed}>
                {g.items.map((it) => (
                  <Row key={it.key} item={it} checked={!it.disabled && selected.has(it.key)} filter={filter} onToggle={onToggle} />
                ))}
              </Collapse>
            </div>
          );
        })
      ) : (
        <div className="apps-empty">{emptyFilter}</div>
      )}
    </div>
  );
}

const Row = memo(function Row({ item, checked, filter, onToggle }: { item: ChecklistItem; checked: boolean; filter: string; onToggle: (key: string, on: boolean) => void }) {
  return (
    <label className={`app-row${item.disabled ? ' is-disabled' : ''}`} title={item.title}>
      <Box checked={checked} disabled={item.disabled} onChange={(on) => onToggle(item.key, on)} value={item.key} />
      <span className="app-name"><Highlight text={item.key} query={filter} /></span>
      <span className="app-meta">{item.meta}</span>
    </label>
  );
});
