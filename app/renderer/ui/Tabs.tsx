import { useRef, type KeyboardEvent } from 'react';
import { cx } from './cx.ts';
import { useSlider } from './slider.ts';

/**
 * A row of tabs: one Tab stop, the arrow keys (and Home, End) move between them and select, as ARIA tabs do. The bone
 * underline slides to the chosen tab on a spring instead of jumping. A `live` tab has an agent at work in it: a small
 * spirit dot beside its label, drawn in the gap after it so the tabs never shift when it comes and goes.
 */
export function Tabs<T extends string>({ label, value, tabs, onChange, className }: {
  label: string; value: T; tabs: readonly { id: T; label: string; live?: boolean }[]; onChange: (id: T) => void; className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const at = useSlider(row, `[data-tab="${value}"]`);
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
    <div ref={row} role="tablist" aria-label={label} className={cx('relative flex gap-5 border-b border-line', className)} onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1} onClick={() => onChange(t.id)}
          className={cx('no-drag relative -mb-px border-b border-transparent px-1 pb-2 text-[13px] font-medium transition-colors', value === t.id ? 'text-bone' : 'text-grave hover:text-fog', !at && value === t.id && 'border-bone')}>
          {t.label}
          {t.live ? <><span aria-hidden className="pointer-events-none absolute top-[7px] -right-2 size-1.5 rounded-full bg-spirit shadow-[0_0_6px_var(--color-spirit)]" data-testid="tab-live" /><span className="sr-only">, working</span></> : null}
        </button>
      ))}
      {/* A 100 px line scaled to the tab: it moves by transform alone. */}
      {at ? <span aria-hidden data-still={at.still || undefined} className="slider bottom-[-1px] left-0 h-0.5 w-[100px] origin-left rounded-full bg-bone" style={{ transform: `translateX(${at.x}px) scaleX(${at.w / 100})` }} /> : null}
    </div>
  );
}
