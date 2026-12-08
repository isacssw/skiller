import { useEffect, useRef } from 'react';

/** The box a popover must stay inside: its nearest ancestor that clips, else the window. */
function boundsOf(el: HTMLElement): { left: number; right: number } {
  for (let a = el.parentElement; a; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (/(hidden|auto|scroll|clip)/.test(`${s.overflowX} ${s.overflowY}`)) { const r = a.getBoundingClientRect(); return { left: r.left, right: r.right }; }
  }
  return { left: 0, right: window.innerWidth };
}

/**
 * A `<details>` used as a popover (Legend, More, Draft eval) closes as a menu does: Escape (focus goes back to its
 * summary) or a click outside it. When it opens, its panel (the `<div>` after the summary) lines up with the
 * summary's right edge, or its left edge when that would run past the pane: never cut off, wherever the row wraps.
 */
export function usePopover() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    const place = () => {
      const panel = el?.querySelector<HTMLElement>(':scope > div');
      if (!el?.open || !panel) return;
      Object.assign(panel.style, { left: 'auto', right: '0px' });
      const bounds = boundsOf(el);
      if (panel.getBoundingClientRect().left < bounds.left + 8) Object.assign(panel.style, { left: '0px', right: 'auto' });
    };
    const onDown = (e: MouseEvent) => { if (el?.open && e.target instanceof Node && !el.contains(e.target)) el.open = false; };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !el?.open || !(e.target instanceof Node) || !el.contains(e.target)) return;
      e.preventDefault();
      el.open = false;
      el.querySelector('summary')?.focus();
    };
    el?.addEventListener('toggle', place);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => { el?.removeEventListener('toggle', place); document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true); };
  }, []);
  return ref;
}
