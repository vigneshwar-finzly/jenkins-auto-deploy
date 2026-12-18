import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { Highlight } from './primitives';

export interface ComboItem { value: string }

interface Props<T extends ComboItem> {
  label: string;               // accessible name (the visible label is a separate <label htmlFor={id}>)
  id: string;
  icon: IconName;
  items: T[];
  value: string;
  onCommit: (value: string, item: T | undefined) => void;
  placeholder: string;
  disabled?: boolean;
  renderOption?: (item: T, query: string) => ReactNode;
  /** Extra controls rendered inside the field, before the chevron (e.g. a scan button). */
  adornment?: ReactNode;
}

// Searchable select following the ARIA 1.2 combobox pattern: type to filter, arrows + Enter to choose, Escape to revert.
export function Combobox<T extends ComboItem>({ label, id, icon, items, value, onCommit, placeholder, disabled, renderOption, adornment }: Props<T>) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [text, setText] = useState(value);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  // The committed value can change from outside (restored from storage, a scan selecting a branch, a reset).
  useEffect(() => setText(value), [value]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return items;
    const starts = (it: T) => it.value.toLowerCase().startsWith(terms[0]);
    return items.filter((it) => terms.every((t) => it.value.toLowerCase().includes(t))).sort((a, b) => Number(starts(b)) - Number(starts(a)));
  }, [items, query]);

  const activeIndex = Math.min(active, filtered.length - 1);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    listRef.current?.querySelector(`[data-i="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, filtered]);

  const show = (q: string, keepCurrent: boolean) => {
    setQuery(q);
    setOpen(true);
    if (keepCurrent) setActive(Math.max(0, items.findIndex((it) => it.value === value)));
    else setActive(0);
  };

  const commit = (item: T) => {
    setText(item.value);
    setOpen(false);
    if (item.value !== value) onCommit(item.value, item);
  };

  const close = () => setOpen(false);

  return (
    <div className="combo">
      <div className="input-shell">
        <Icon name={icon} />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          disabled={disabled}
          value={text}
          onFocus={(e) => { e.target.select(); show('', true); }}
          onChange={(e) => { setText(e.target.value); show(e.target.value, false); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) return show('', true);
              if (!filtered.length) return;
              setActive(e.key === 'ArrowDown' ? Math.min(filtered.length - 1, activeIndex + 1) : Math.max(0, activeIndex - 1));
            } else if (e.key === 'Enter' && open) {
              e.preventDefault();
              if (filtered[activeIndex]) commit(filtered[activeIndex]);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setText(value);
              close();
            } else if (e.key === 'Tab') {
              close();
            }
          }}
          // Leaving the field keeps an exact typed match, otherwise restores the last valid choice.
          onBlur={() => {
            const typed = text.trim().toLowerCase();
            const exact = typed ? items.find((it) => it.value.toLowerCase() === typed) : undefined;
            if (exact) commit(exact);
            else { setText(value); close(); }
          }}
        />
        {adornment}
        <button
          type="button"
          className="icon-btn combo-toggle"
          tabIndex={-1}
          aria-label={`Show ${label.toLowerCase()} options`}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (disabled) return;
            if (open) close();
            else if (document.activeElement === inputRef.current) show('', true);
            else inputRef.current?.focus();
          }}
        >
          <Icon name="chevronDown" size={16} width={2.2} />
        </button>
      </div>
      <AnimatePresence>
        {open && (
          <motion.ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={label}
            className="combo-list"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
            transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
            // Keep focus in the input while clicking an option.
            onMouseDown={(e) => e.preventDefault()}
          >
            {filtered.length ? filtered.map((it, i) => (
              <li
                key={it.value}
                id={`${listId}-${i}`}
                role="option"
                data-i={i}
                aria-selected={i === activeIndex}
                className={`combo-opt${it.value === value ? ' is-current' : ''}`}
                onMouseMove={() => { if (i !== activeIndex) setActive(i); }}
                onClick={() => commit(it)}
              >
                {renderOption ? renderOption(it, query) : <span className="opt-text"><Highlight text={it.value} query={query} /></span>}
              </li>
            )) : <li className="combo-empty" role="presentation">No matches</li>}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
