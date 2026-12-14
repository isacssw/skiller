import { useLayoutEffect, type RefObject } from 'react';
import { placeFloat, type Align, type Side } from './float.logic.ts';

/**
 * Keeps a floating box beside its anchor: placed on open, and again on any scroll or resize while open (placeFloat
 * flips and shifts it inside the window). A box with a `popover` attribute is shown in the top layer while open, so no
 * card, column or drawer clips it; it stays where it is in the DOM, for aria and for tests.
 */
export function useFloat(anchor: RefObject<HTMLElement | null>, float: RefObject<HTMLElement | null>, open: boolean, opts: { side?: Side; align?: Align; capHeight?: boolean } = {}) {
  const { side = 'below', align = 'center', capHeight = false } = opts;
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current;
      const f = float.current;
      if (!a || !f) return;
      // Measured at its natural size: a cap from an earlier place must not shrink it.
      Object.assign(f.style, { maxWidth: '', maxHeight: '' });
      const r = a.getBoundingClientRect();
      const p = placeFloat({
        anchor: { left: r.left, top: r.top, width: r.width, height: r.height },
        size: { width: f.offsetWidth, height: f.offsetHeight },
        viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
        side,
        align,
      });
      Object.assign(f.style, { position: 'fixed', inset: 'auto', left: `${p.left}px`, top: `${p.top}px`, maxWidth: `${p.maxWidth}px`, ...(capHeight ? { maxHeight: `${p.maxHeight}px` } : {}) });
      f.dataset['side'] = p.side;
    };
    const f = float.current;
    if (f?.popover && !f.matches(':popover-open')) f.showPopover();
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      if (f?.popover && f.isConnected && f.matches(':popover-open')) f.hidePopover();
    };
  }, [anchor, float, open, side, align, capHeight]);
}
