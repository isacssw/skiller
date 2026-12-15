import { useState, type ReactNode } from 'react';
import { cx } from './cx.ts';
import { usePopover } from './popover.ts';

/**
 * A `<details>` popover (More, Legend) whose panel is drawn only while it is open: closed, it holds no hidden words for
 * a screen reader or a count to trip on. Escape and a click outside close it (usePopover). `label` names the panel.
 */
export function Popover({ summary, label, children, className, summaryClassName, panelClassName }: {
  summary: ReactNode; label: string; children: ReactNode; className?: string; summaryClassName?: string; panelClassName?: string;
}) {
  const ref = usePopover();
  const [open, setOpen] = useState(false);
  return (
    <details ref={ref} data-popover className={cx('relative', className)} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className={cx('no-drag flex cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden', summaryClassName)}>{summary}</summary>
      <div className={cx('menu-in absolute top-9 right-0 z-20 rounded-xl border border-line-strong bg-panel p-3 shadow-2xl shadow-black', panelClassName)} role="group" aria-label={label}>
        {open ? children : null}
      </div>
    </details>
  );
}
