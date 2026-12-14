/** A box in window coordinates. */
export interface Box { left: number; top: number; width: number; height: number }

export type Side = 'below' | 'above';
/** Which edge of the anchor the floating box lines up with: its middle, its left edge, or its right edge. */
export type Align = 'center' | 'start' | 'end';

export interface Placed { left: number; top: number; side: Side; maxWidth: number; maxHeight: number }

/** How far a floating box stays inside the window. */
export const MARGIN = 8;
/** The gap between the anchor and the floating box. */
export const GAP = 6;

/**
 * Where a tooltip or menu goes: on its preferred side of the anchor, or the other side when that has no room and the
 * other has more (flip); then moved sideways and up or down to stay MARGIN inside the window (shift). A box wider or
 * taller than the window is capped by maxWidth / maxHeight and pinned to the margin.
 */
export function placeFloat({ anchor, size, viewport, side = 'below', align = 'center', gap = GAP, margin = MARGIN }: {
  anchor: Box; size: { width: number; height: number }; viewport: { width: number; height: number }; side?: Side; align?: Align; gap?: number; margin?: number;
}): Placed {
  const maxWidth = Math.max(0, viewport.width - 2 * margin);
  const width = Math.min(size.width, maxWidth);
  const roomBelow = viewport.height - margin - (anchor.top + anchor.height + gap);
  const roomAbove = anchor.top - gap - margin;
  const fits = (s: Side) => (s === 'below' ? roomBelow : roomAbove) >= size.height;
  const other: Side = side === 'below' ? 'above' : 'below';
  const chosen: Side = fits(side) || (!fits(other) && (side === 'below' ? roomBelow >= roomAbove : roomAbove >= roomBelow)) ? side : other;
  const maxHeight = Math.max(0, chosen === 'below' ? roomBelow : roomAbove);
  const height = Math.min(size.height, maxHeight);

  const wanted = align === 'start' ? anchor.left : align === 'end' ? anchor.left + anchor.width - width : anchor.left + anchor.width / 2 - width / 2;
  const left = clamp(wanted, margin, viewport.width - margin - width);
  const wantedTop = chosen === 'below' ? anchor.top + anchor.height + gap : anchor.top - gap - height;
  const top = clamp(wantedTop, margin, viewport.height - margin - height);
  return { left, top, side: chosen, maxWidth, maxHeight };
}

/** Between lo and hi; lo wins when the range is empty (the box is wider than the room). */
function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(n, hi));
}
