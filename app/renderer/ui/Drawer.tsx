import { useEffect, useRef } from 'react';
import { Icon } from './Icon.tsx';
import { cx } from './cx.ts';

/**
 * A detail drawer beside a screen. In a narrow window (under 1100 px) it becomes a full-width detail view with Back,
 * and the screen behind it hides, keeping its search, selection and map position (plan.md section 3). Give the
 * screen's own pane `behindDrawer` while a drawer is open. It slides in from the right edge as it opens (180 ms).
 */
export const drawerClass = (width: string): string => cx('slide-in flex shrink-0 flex-col overflow-auto border-l border-line', width, 'max-[1100px]:w-auto max-[1100px]:flex-1 max-[1100px]:border-l-0');
export const behindDrawer = 'max-[1100px]:hidden';

/** The drawer's close control: × beside a screen, ← Back when the drawer is the whole view. */
export function DrawerClose({ onClose, label = 'Close detail', full = false }: { onClose: () => void; label?: string; full?: boolean }) {
  if (full) return <button type="button" onClick={onClose} className="no-drag inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-fog hover:bg-ink hover:text-bone">← Back</button>;
  return (
    <>
      <button type="button" onClick={onClose} aria-label={label} className="no-drag grid size-7 shrink-0 place-items-center rounded-lg text-grave hover:bg-ink hover:text-bone max-[1100px]:hidden"><Icon name="close" /></button>
      <button type="button" onClick={onClose} className="no-drag hidden h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-fog hover:bg-ink hover:text-bone max-[1100px]:inline-flex">← Back</button>
    </>
  );
}

/** Escape on a screen with a drawer open closes it, unless a dialog or popover above it takes the key. A fold (History) is not a popover. */
export const escapeClosesDrawer = (e: { key: string; target: EventTarget | null; defaultPrevented: boolean }): boolean =>
  e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"]')
  && !(e.target instanceof Element && e.target.closest('details[open][data-popover], [role="dialog"]'));

/**
 * Put on the drawer's `<aside>`. When the drawer opens as the whole view, the row or node that opened it is hidden and
 * focus would fall to the page: move it into the drawer instead, so Tab and Escape keep working. `shown` changes when
 * an open drawer shows something else (a workflow's detail stays mounted as you pick another node).
 */
export function useDrawerFocus(shown: unknown = true) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const active = document.activeElement;
      // Hidden (no boxes) covers an SVG map node too, which has no offsetParent.
      const lost = !active || active === document.body || !active.isConnected || active.getClientRects().length === 0;
      if (lost) ref.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [shown]);
  return ref;
}
