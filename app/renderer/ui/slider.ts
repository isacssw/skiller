import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Where the lit choice sits in its row: its offset box, and the row's own width and height. */
export interface SliderAt { x: number; y: number; w: number; h: number; rowW: number; still: boolean }

/**
 * Where the lit choice sits in its row, for an indicator that slides to it (Tabs, Segmented, the sidebar's mark): its
 * offset box and the row's size, measured again when the choice or the row's size changes. `still` is true for the
 * first placement, so the indicator appears where it belongs instead of sliding in from the row's edge. The indicator
 * moves by transform (or a clip), never by width or left, so a move costs the compositor, not a layout.
 */
export function useSlider(row: RefObject<HTMLElement | null>, selector: string): SliderAt | undefined {
  const [at, setAt] = useState<SliderAt>();
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const lit = el.querySelector<HTMLElement>(selector);
      const rowW = el.clientWidth;
      if (!lit || rowW <= 0) { setAt(undefined); return; }
      const next = { x: lit.offsetLeft, y: lit.offsetTop, w: lit.offsetWidth, h: lit.offsetHeight, rowW, still: !placed.current };
      placed.current = true;
      setAt((a) => (a && a.x === next.x && a.y === next.y && a.w === next.w && a.h === next.h && a.rowW === next.rowW ? a : next));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, [row, selector]);
  return at;
}
