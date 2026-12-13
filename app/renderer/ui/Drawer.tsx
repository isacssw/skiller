import { useEffect, useRef, type HTMLAttributes } from 'react';
import { Icon } from './Icon.tsx';
import { cx } from './cx.ts';

/**
 * A detail drawer beside a screen. In a narrow window (under 1100 px) it becomes a full-width detail view with Back,
 * and the screen behind it hides, keeping its search, selection and map position (plan.md section 3). Give the
 * screen's own pane `behindDrawer` while a drawer is open. It slides in from the right edge as it opens (180 ms).
 */
export const drawerClass = (width: string): string => cx('slide-in flex shrink-0 flex-col overflow-auto border-l border-line', width, 'max-[1100px]:w-auto max-[1100px]:flex-1 max-[1100px]:border-l-0');
export const behindDrawer = 'max-[1100px]:hidden';

/**
 * @public Adopted by the skill drawer in its own change; exported now so every drawer shares one header.
 * The top of a drawer that stays in view while its body scrolls: the title, its actions and the tabs. Put it as the
 * first child of the scrolling drawer (`drawerClass`, which scrolls) with the rest after it:
 *
 *   <aside className={drawerClass('w-[520px]')}>
 *     <DrawerHeader><h2>…</h2><Tabs … /></DrawerHeader>
 *     <div className="p-6">…the body…</div>
 *   </aside>
 *
 * It carries the drawer's side padding (px-6) and its own surface, so rows pass under it cleanly; a soft shade shows along
 * its foot once the body has scrolled under it (end it with the tabs' own hairline). Give `className` the drawer's background if it isn't `panel`
 * (`bg-void`), and more top room where the window's title bar sits over it.
 */
export function DrawerHeader({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const scroller = el?.parentElement;
    if (!el || !scroller) return;
    const mark = () => { if (scroller.scrollTop > 0) el.dataset.stuck = ''; else delete el.dataset.stuck; };
    mark();
    scroller.addEventListener('scroll', mark, { passive: true });
    return () => scroller.removeEventListener('scroll', mark);
  }, []);
  return (
    <div ref={ref} data-testid="drawer-header" className={cx('sticky top-0 z-10 bg-panel px-6 pt-5 transition-shadow data-[stuck]:shadow-[0_10px_16px_-12px_black]', className)} {...rest}>
      {children}
    </div>
  );
}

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
