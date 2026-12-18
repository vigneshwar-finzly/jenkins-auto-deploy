import { AnimatePresence, motion } from 'framer-motion';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';
import { useFlash } from './primitives';

// ======================= toasts =======================
type ToastKind = 'info' | 'error' | 'ok';
interface ToastItem { id: number; message: string; kind: ToastKind }
interface Feedback {
  toast: (message: string, kind?: ToastKind) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  icon?: IconName;
}

const FeedbackContext = createContext<Feedback | null>(null);
export const useFeedback = () => {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error('useFeedback outside <FeedbackProvider>');
  return ctx;
};

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    // Errors stay a little longer: they usually need reading.
    window.setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 2600);
  }, [dismiss]);

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => {
    setDialog({ ...options, resolve });
  }), []);

  const value = useMemo(() => ({ toast, confirm }), [toast, confirm]);
  const answer = (ok: boolean) => {
    dialog?.resolve(ok);
    setDialog(null);
  };

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {createPortal(
        <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
          <AnimatePresence initial={false}>
            {toasts.map((t) => (
              <motion.div
                key={t.id}
                layout
                className={`toast is-${t.kind}`}
                role={t.kind === 'error' ? 'alert' : 'status'}
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
                transition={{ type: 'spring', stiffness: 520, damping: 34 }}
              >
                <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'ok' ? 'checkCircle' : 'check'} size={16} />
                <span>{t.message}</span>
                <button type="button" className="icon-btn toast-x" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                  <Icon name="x" size={14} width={2.4} />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>,
        document.body,
      )}
      <AnimatePresence>{dialog && <ConfirmDialog key="confirm" options={dialog} onAnswer={answer} />}</AnimatePresence>
    </FeedbackContext.Provider>
  );
}

// ======================= confirm dialog =======================
function ConfirmDialog({ options, onAnswer }: { options: ConfirmOptions; onAnswer: (ok: boolean) => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const root = document.getElementById('root') as (HTMLElement & { inert: boolean }) | null;
    // Everything behind the dialog becomes inert: no clicks, no tabbing into the page, hidden from screen readers.
    if (root) root.inert = true;
    // A destructive action starts on Cancel so a stray Enter never confirms it.
    (options.danger ? cancelRef : confirmRef).current?.focus();
    return () => {
      if (root) root.inert = false;
      opener?.focus?.();
    };
  }, [options.danger]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onAnswer(false); }
      if (e.key === 'Tab' && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onAnswer]);

  return createPortal(
    <motion.div
      className="overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onAnswer(false); }}
    >
      <motion.div
        ref={dialogRef}
        className="dialog"
        role={options.danger ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby="dlg-title"
        aria-describedby={options.message ? 'dlg-body' : undefined}
        initial={{ opacity: 0, y: 16, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.14 } }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
      >
        <div className="dialog-head">
          <span className={`dialog-icon${options.danger ? ' is-danger' : ''}`}>
            <Icon name={options.icon ?? (options.danger ? 'alert' : 'rocket')} size={19} />
          </span>
          <h2 id="dlg-title">{options.title}</h2>
        </div>
        {options.message && <div className="dialog-body" id="dlg-body">{options.message}</div>}
        <div className="dialog-actions">
          <button ref={cancelRef} type="button" className="btn" onClick={() => onAnswer(false)}>{options.cancelLabel ?? 'Cancel'}</button>
          <button ref={confirmRef} type="button" className={`btn ${options.danger ? 'is-danger' : 'is-primary'}`} onClick={() => onAnswer(true)}>
            {options.confirmLabel}
          </button>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

// ======================= copy =======================
export function useCopy() {
  const { toast } = useFeedback();
  return useCallback(async (text: string, what = 'Copied') => {
    try {
      await navigator.clipboard.writeText(text);
      toast(what, 'ok');
      return true;
    } catch {
      toast('Could not copy: the browser blocked clipboard access.', 'error');
      return false;
    }
  }, [toast]);
}

// Icon button that turns into a check mark for a moment after copying.
export function CopyButton({ text, label, title, size = 14, className = '', what }: {
  text: string | (() => string);
  label: string;
  title?: string;
  size?: number;
  className?: string;
  what?: string;
}) {
  const copy = useCopy();
  const [done, setDone] = useState(false);
  const flash = useFlash();
  return (
    <button
      type="button"
      className={`icon-btn ${className}${done ? ' copy-ok' : ''}`}
      aria-label={label}
      title={title ?? label}
      onClick={async (e) => {
        e.stopPropagation();
        const value = typeof text === 'function' ? text() : text;
        if (value && (await copy(value, what))) flash(setDone);
      }}
    >
      <Icon name={done ? 'check' : 'copy'} size={size} width={done ? 2.6 : 1.9} />
    </button>
  );
}
