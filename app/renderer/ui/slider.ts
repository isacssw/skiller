import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Where the lit choice sits in its row, for an indicator that slides to it (Tabs, Segmented): its left edge and width,
 * measured again when the choice or the row's size changes. `still` is true for the first placement, so the indicator
 * appears where it belongs instead of sliding in from the row's edge.
 */
export function useSlider(row: RefObject<HTMLElement | null>, selector: string): { x: number; w: number; rowW: number; still: boolean } | undefined {
  const [at, setAt] = useState<{ x: number; w: number; rowW: number; still: boolean }>();
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const lit = el.querySelector<HTMLElement>(selector);
      const rowW = el.clientWidth;
      if (!lit || rowW <= 0) { setAt(undefined); return; }
      const next = { x: lit.offsetLeft, w: lit.offsetWidth, rowW, still: !placed.current };
      placed.current = true;
      setAt((a) => (a && a.x === next.x && a.w === next.w && a.rowW === next.rowW ? a : next));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, [row, selector]);
  return at;
}
