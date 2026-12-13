import { useRef, type KeyboardEvent } from 'react';
import { cx } from './cx.ts';

/**
 * A row of tabs: one Tab stop, the arrow keys (and Home, End) move between them and select, as ARIA tabs do. A `live`
 * tab has an agent at work in it: a small spirit dot beside its label.
 */
export function Tabs<T extends string>({ label, value, tabs, onChange, className }: {
  label: string; value: T; tabs: readonly { id: T; label: string; live?: boolean }[]; onChange: (id: T) => void; className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === value);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const t = tabs[(next + tabs.length) % tabs.length];
    if (!t) return;
    onChange(t.id);
    row.current?.querySelector<HTMLElement>(`[data-tab="${t.id}"]`)?.focus();
  };
  return (
    <div ref={row} role="tablist" aria-label={label} className={cx('flex gap-5 border-b border-line', className)} onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1} onClick={() => onChange(t.id)}
          className={cx('no-drag -mb-px border-b px-1 pb-2 text-[13px] font-medium', value === t.id ? 'border-bone text-bone' : 'border-transparent text-grave hover:text-bone')}>
          {t.label}
          {t.live ? <><span aria-hidden className="ml-1.5 inline-block size-1.5 -translate-y-px rounded-full bg-spirit align-middle shadow-[0_0_6px_var(--color-spirit)]" data-testid="tab-live" /><span className="sr-only">, working</span></> : null}
        </button>
      ))}
    </div>
  );
}
