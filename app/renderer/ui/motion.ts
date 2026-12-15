import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { landed, springEasing, SPRINGS } from './motion.logic.ts';

/** Puts the springs on :root (`--spring-snap` and `--spring-snap-ms`, …) for styles.css. Once, before the first paint. */
export function applyMotionTokens(root: HTMLElement = document.documentElement): void {
  for (const [name, spring] of Object.entries(SPRINGS)) {
    const { easing, ms } = springEasing(spring);
    root.style.setProperty(`--spring-${name}`, easing);
    root.style.setProperty(`--spring-${name}-ms`, `${ms}ms`);
  }
}

/** True when the person asked for less motion (System Settings › Accessibility › Display › Reduce motion). */
export const lessMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * True while the run you watched here has just landed as the result shown (`landed`): give the id of the run going
 * now (or undefined) and of the result shown. Decided before the first paint of that result (a layout effect), so the
 * score never shows still for a frame before its reveal. A new run clears it.
 */
export function useLanded(running: string | undefined, result: string | undefined): boolean {
  const watched = useRef<string | undefined>(running);
  const [fresh, setFresh] = useState(false);
  useLayoutEffect(() => {
    if (running !== undefined) { watched.current = running; setFresh(false); return; }
    if (landed(watched.current, running, result)) setFresh(true);
    else if (result !== watched.current) setFresh(false);
  }, [running, result]);
  return fresh;
}

/**
 * Keeps something on screen for its exit: `shown` follows `open` at once when it opens, and `ms` later when it closes,
 * while `leaving` is true so it can play its way out. With less motion it leaves at once.
 */
export function usePresence(open: boolean, ms: number): { shown: boolean; leaving: boolean } {
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) { setShown(true); return; }
    if (lessMotion()) { setShown(false); return; }
    const t = setTimeout(() => setShown(false), ms);
    return () => clearTimeout(t);
  }, [open, ms]);
  return { shown: open || shown, leaving: !open && shown };
}

/**
 * Lets a panel play its way out when React removes it: as it unmounts, a still copy of it (inert, out of the
 * accessibility tree) runs `.exit-out` (styles.css), then removes itself. A panel that sat beside another (a drawer
 * beside the list) leaves its copy in its place in the layout, so the list keeps its width until the exit ends; one
 * that filled its parent or floated over it (a full-width page, an overlay) leaves the copy over the same box, so what
 * returns under it is already in its final place. A panel that opens again mid-exit clears the copy first. When any
 * panel matching `selector` replaces it in the same commit (a drawer switching skills), there is no copy.
 * React state is untouched, so focus and effects behave as if it left at once. With less motion, no copy.
 */
export function useExitGhost(ref: { current: HTMLElement | null }, selector: string): void {
  useLayoutEffect(() => {
    const node = ref.current;
    for (const old of node?.parentElement?.querySelectorAll(':scope > .exit-out') ?? []) old.remove();
    return () => {
      const parent = node?.parentElement;
      if (!node || !parent || lessMotion()) return;
      const box = node.getBoundingClientRect();
      const from = parent.getBoundingClientRect();
      if (box.width === 0) return;
      const next = node.nextSibling;
      const beside = box.width < from.width - 1 && !['absolute', 'fixed'].includes(getComputedStyle(node).position);
      // Where its scrolling parts were (a copy starts at the top), read now while the panel is still in the page.
      const scrollers = [...node.querySelectorAll('[class*="overflow-y-auto"]')];
      const tops = scrollers.map((el) => el.scrollTop);
      // After the commit, still before paint: a panel that took its place (a switch) means no exit, and no copy made.
      queueMicrotask(() => {
        // A panel that left because its whole screen was hidden (kept mounted, inert) has no exit to show.
        if (!parent.isConnected || parent.closest('[inert]') || parent.querySelector(selector)) return;
        const ghost = node.cloneNode(true);
        if (!(ghost instanceof HTMLElement)) return;
        ghost.inert = true;
        ghost.setAttribute('aria-hidden', 'true');
        for (const named of [ghost, ...ghost.querySelectorAll('[data-testid], [id], [aria-label]')]) {
          named.removeAttribute('data-testid'); named.removeAttribute('id'); named.removeAttribute('aria-label');
        }
        ghost.removeAttribute('data-swap');
        for (const played of ghost.querySelectorAll('[data-cut], [data-enter]')) { played.removeAttribute('data-cut'); played.removeAttribute('data-enter'); }
        ghost.classList.remove('slide-in');
        ghost.classList.add('exit-out');
        Object.assign(ghost.style, beside
          ? { width: `${box.width}px`, flex: 'none', zIndex: '40' }
          : { position: 'absolute', top: `${box.top - from.top}px`, left: `${box.left - from.left}px`, width: `${box.width}px`, height: `${box.height}px`, margin: '0', zIndex: '40' });
        if (beside) parent.insertBefore(ghost, next?.parentNode === parent ? next : null);
        else parent.append(ghost);
        const copies = [...ghost.querySelectorAll('[class*="overflow-y-auto"]')];
        tops.forEach((top, i) => { if (top > 0 && copies[i]) copies[i].scrollTop = top; });
        const gone = () => ghost.remove();
        // Its own exit only: a copied child's animation ending bubbles here too.
        ghost.addEventListener('animationend', (e) => { if (e.target === ghost) gone(); });
        setTimeout(gone, 400);
      });
    };
  }, [ref, selector]);
}
