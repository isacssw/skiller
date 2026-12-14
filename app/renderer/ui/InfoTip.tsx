import { useId, useRef, useState, type ReactNode } from 'react';
import { cx } from './cx.ts';
import { useFloat } from './float.ts';

/**
 * An explanation kept out of the way: a small ⓘ that shows its text on hover or keyboard focus, and reads it to a screen
 * reader through aria-describedby. Escape hides it. For rules, definitions and plumbing a screen shouldn't narrate.
 * The text is drawn in the top layer (a manual popover), so no card, column or drawer cuts it off: on `side` when there
 * is room there, else flipped, and kept 8 px inside the window.
 */
export function InfoTip({ label, children, className, side = 'below' }: { label: string; children: ReactNode; className?: string; side?: 'below' | 'above' }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // A click shows it by hover already; only focus that didn't come from a pointer opens it (Tab, or focus moved by code).
  const pointer = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  useFloat(button, tip, open, { side });
  return (
    <span className={cx('relative inline-flex align-middle', className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-describedby={id}
        data-testid="info-tip"
        onPointerDown={() => { pointer.current = true; }}
        onFocus={() => { if (!pointer.current) setOpen(true); pointer.current = false; }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}
        className="group/tip no-drag -m-1 inline-flex size-6 items-center justify-center rounded-full"
      >
        {/* A 16 px mark in a 24 px target. */}
        <span aria-hidden className="inline-flex size-4 items-center justify-center rounded-full border border-line-strong text-[10px] leading-none font-semibold text-grave group-hover/tip:border-fog group-hover/tip:text-bone">i</span>
      </button>
      <span
        ref={tip}
        role="tooltip"
        id={id}
        popover="manual"
        className="m-0 w-72 overflow-visible rounded-lg border border-line-strong bg-panel px-3 py-2 text-left text-xs leading-relaxed font-normal whitespace-normal text-fog shadow-lg"
      >
        {children}
      </span>
    </span>
  );
}
