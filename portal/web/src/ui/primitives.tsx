import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

// ---- text highlight for search results ----
export function Highlight({ text, query }: { text: string; query: string }) {
  const term = query.trim().split(/\s+/)[0];
  const i = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length)}
    </>
  );
}

// ---- checkbox visual: put it right after nothing else inside a <label>; the CSS targets `input + .box` ----
export function Box({ checked, indeterminate, disabled, onChange, value, name }: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  value?: string;
  name?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // "Some selected" can only be set from script.
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);
  return (
    <>
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        value={value}
        name={name}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="box">
        <Icon name="check" size={14} width={3} className="i-check" />
        <Icon name="minus" size={14} width={3} className="i-minus" />
      </span>
    </>
  );
}

export function CheckRow({ checked, onChange, children, title, disabled }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <label className="check" title={title}>
      <Box checked={checked} onChange={onChange} disabled={disabled} />
      <span>{children}</span>
    </label>
  );
}

export function Radio({ checked, onChange, name, children }: { checked: boolean; onChange: () => void; name: string; children: ReactNode }) {
  return (
    <label className="radio">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span className="dot-ring" />
      {children}
    </label>
  );
}

// ---- height + fade collapse used for conditional form fields, logs and expandable rows ----
export function Collapse({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          className={`collapse${className ? ` ${className}` : ''}`}
          // Clipped only while the height animates, so dropdowns inside a finished field are never cut off.
          initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
          animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
          exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---- icon tile / field pieces ----
export const Tile = ({ icon, size = 17 }: { icon: IconName; size?: number }) => (
  <span className="tile" aria-hidden="true">
    <Icon name={icon} size={size} />
  </span>
);

export function CardHead({ icon, title }: { icon: IconName; title: string }) {
  return (
    <div className="card-head">
      <Tile icon={icon} />
      <h2>{title}</h2>
    </div>
  );
}

export function Field({ label, htmlFor, children, note }: { label: ReactNode; htmlFor?: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="field">
      {htmlFor ? <label className="field-label" htmlFor={htmlFor}>{label}</label> : <div className="field-label">{label}</div>}
      {children}
      {note}
    </div>
  );
}

export function Notice({ message }: { message: string }) {
  return (
    <AnimatePresence initial={false}>
      {message && (
        <motion.div
          className="alert"
          role="alert"
          initial={{ height: 0, opacity: 0, marginTop: 0 }}
          animate={{ height: 'auto', opacity: 1, marginTop: 14 }}
          exit={{ height: 0, opacity: 0, marginTop: 0 }}
          transition={{ duration: 0.22 }}
        >
          <Icon name="alert" size={16} />
          <span className="alert-text">{message}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function FieldNote({ children, show = true }: { children: ReactNode; show?: boolean }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          className="field-note"
          role="status"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// Submit button: the label cross-fades when it changes (idle -> starting -> done).
export function PrimaryButton({ children, labelKey, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { labelKey: string }) {
  return (
    <button className={`btn-primary${rest.className ? ` ${rest.className}` : ''}`} {...rest}>
      <motion.span key={labelKey} className="btn-label" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
        {children}
      </motion.span>
    </button>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: { label: string; onClick: () => void } }) {
  return (
    <motion.div className="card empty" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <span className="tile">
        <Icon name={icon} size={22} />
      </span>
      <strong>{title}</strong>
      {children}
      {action && <button type="button" className="btn is-primary empty-action" onClick={action.onClick}>{action.label}</button>}
    </motion.div>
  );
}

// Placeholder for a loading checklist (apps / repositories): a group header and a few rows.
export function SkeletonChecklist({ rows = 6 }: { rows?: number }) {
  const widths = [62, 48, 70, 55, 66, 44, 58, 50];
  return (
    <div aria-hidden="true">
      <div className="sk-grouphead"><div className="skeleton sk-box" /><div className="skeleton sk-line" style={{ width: 90 }} /></div>
      {Array.from({ length: rows }, (_, i) => (
        <div className="sk-row" key={i}>
          <div className="skeleton sk-box" />
          <div className="skeleton sk-line" style={{ width: `${widths[i % widths.length]}%` }} />
          <div className="skeleton sk-line" style={{ width: 36 }} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="list-item" key={i}>
          <div className="card sk-card">
            <div className="skeleton sk-tile" />
            <div className="sk-lines">
              <div className="skeleton sk-line" style={{ width: `${55 - i * 8}%` }} />
              <div className="skeleton sk-line" style={{ width: '32%' }} />
            </div>
            <div className="skeleton sk-line" style={{ height: 22, borderRadius: 999 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---- copy-to-clipboard button that confirms with a check mark ----
export function useFlash(ms = 1500) {
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (set: (on: boolean) => void) => {
    set(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => set(false), ms);
  };
}
