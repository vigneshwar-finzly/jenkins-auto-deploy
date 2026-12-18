import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';

export interface MenuItem {
  key: string;
  label: ReactNode;
  icon: IconName;
  onSelect?: () => void;
  href?: string;
  danger?: boolean;
}

// "⋮" menu. The popover is rendered in a portal with fixed coordinates, so scrolling lists never clip it and it flips
// upward when there is no room below. Arrow keys move, Escape closes and returns focus to the trigger.
export function ActionMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = useCallback((focusTrigger = false) => {
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const t = trigger.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const up = t.bottom + 4 + m.height > window.innerHeight - 8 && t.top - 4 - m.height > 8;
    setPos({
      top: up ? t.top - 4 - m.height : t.bottom + 4,
      left: Math.max(8, Math.min(window.innerWidth - m.width - 8, t.right - m.width)),
      up,
    });
  }, [open]);

  useEffect(() => {
    if (!open) { setPos(null); return; }
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
      if (e.key === 'Tab') { close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const els = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        if (!els.length) return;
        e.preventDefault();
        const i = els.indexOf(document.activeElement as HTMLElement);
        els[e.key === 'ArrowDown' ? (i + 1) % els.length : (i - 1 + els.length) % els.length].focus();
      }
    };
    const onScroll = (e: Event) => { if (!menu.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, close]);

  return (
    <div className="menu-wrap">
      <button
        ref={trigger}
        type="button"
        className="icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Icon name="more" size={18} width={2.4} />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={menu}
              role="menu"
              aria-label={label}
              className={`menu is-portal${pos?.up ? ' is-up' : ''}`}
              // Measured off-screen first (visibility hidden), then placed.
              style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
              transition={{ duration: 0.14, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {items.map((it) => {
                const cls = it.danger ? 'is-danger' : undefined;
                const inner = (<><Icon name={it.icon} size={16} />{it.label}</>);
                return it.href ? (
                  <a key={it.key} role="menuitem" className={cls} href={it.href} target="_blank" rel="noopener noreferrer" onClick={() => close()}>{inner}</a>
                ) : (
                  <button key={it.key} type="button" role="menuitem" className={cls} onClick={() => { close(); it.onSelect?.(); }}>{inner}</button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}
