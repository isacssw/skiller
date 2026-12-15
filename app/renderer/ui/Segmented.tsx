import { useRef, type KeyboardEvent } from 'react';
import { cx } from './cx.ts';
import { useSlider } from './slider.ts';

/**
 * A row of choices, one selected (a raised fill). `label` names the group for screen readers. One Tab stop; the arrow
 * keys (and Home, End) move the choice, as an ARIA radio group does. The raised pill slides to the choice on a spring.
 */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const at = useSlider(row, `[data-value="${value}"]`);
  const onKey = (e: KeyboardEvent) => {
    const i = options.findIndex((o) => o.value === value);
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : back ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const o = options[(next + options.length) % options.length];
    if (!o) return;
    onChange(o.value);
    row.current?.querySelector<HTMLElement>(`[data-value="${o.value}"]`)?.focus();
  };
  return (
    <div ref={row} role="radiogroup" aria-label={label} onKeyDown={onKey} className="no-drag relative inline-flex h-8 items-center rounded-lg border border-line bg-void p-0.5">
      {/* The pill spans the row and is clipped to the choice, so it moves without a layout and keeps its round corners. */}
      {at ? <span aria-hidden data-still={at.still || undefined} className="slider edge-raised inset-y-0.5 left-0 w-full bg-ink-hot" style={{ clipPath: `inset(0 ${at.rowW - at.x - at.w}px 0 ${at.x}px round 6px)` }} /> : null}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          data-value={o.value}
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
          className={cx('relative h-full rounded-md px-2.5 text-xs font-medium transition-colors', o.value === value ? 'text-bone' : 'text-grave hover:text-bone', o.value === value && !at && 'bg-ink-hot')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
