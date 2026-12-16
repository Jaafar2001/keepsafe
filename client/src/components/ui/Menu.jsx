import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn';

/**
 * Small dropdown menu. `trigger` receives props to spread on the button.
 * Items: { label, icon, onClick, tone: 'danger', hidden }
 */
export function Menu({ trigger, items, align = 'right', className }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        rootRef.current?.querySelector('button')?.focus();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const nodes = [...(listRef.current?.querySelectorAll('[role="menuitem"]') || [])];
        const index = nodes.indexOf(document.activeElement);
        const next = e.key === 'ArrowDown' ? (index + 1) % nodes.length : (index - 1 + nodes.length) % nodes.length;
        nodes[next]?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    listRef.current?.querySelector('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const visible = items.filter((i) => !i.hidden);

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      {trigger({
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        onClick: (e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        },
      })}
      {open && (
        <div
          ref={listRef}
          role="menu"
          className={cn(
            'animate-pop absolute z-40 mt-1 min-w-48 rounded-xl border border-line bg-surface p-1 shadow-xl shadow-ink/10',
            align === 'right' ? 'right-0' : 'left-0',
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {visible.map((item) =>
            item.divider ? (
              <div key={item.key || item.label} className="my-1 h-px bg-line" role="separator" />
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onClick?.();
                }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm outline-none',
                  'hover:bg-sunken focus-visible:bg-sunken',
                  item.tone === 'danger' ? 'text-danger' : 'text-ink',
                )}
              >
                {item.icon && <item.icon className="size-4 shrink-0 opacity-80" aria-hidden />}
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
