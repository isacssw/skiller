import type { KeyboardEvent } from 'react';

/**
 * Arrow keys in a list: put this on the list's onKeyDown and ↑ / ↓ (Home / End) move focus between the controls in it
 * that match `selector`, one a row. Tab still leaves the list as usual.
 */
export function arrowFocus(e: KeyboardEvent<HTMLElement>, selector: string): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.hasAttribute('disabled'));
  const at = items.findIndex((el) => el === document.activeElement || el.contains(document.activeElement));
  if (at < 0) return;
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.min(items.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)));
  e.preventDefault();
  items[to]?.focus();
}
