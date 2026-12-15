import { useEffect, useState } from 'react';
import { DEFAULT_THEME, themeOf, themeVars, type ThemeId } from './theme.logic.ts';

/** Kept on this Mac, in the app's own storage: a look is a person's, not the team's or the skills'. */
const KEY = 'skiller.theme';
const EVENT = 'skiller-theme';

export function savedTheme(): ThemeId {
  try { return themeOf(localStorage.getItem(KEY) ?? DEFAULT_THEME).id; } catch { return DEFAULT_THEME; }
}

/** Puts a theme's colours on :root, so every class follows. Called before the first paint, and on every change. */
export function applyTheme(id: ThemeId, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(themeVars(themeOf(id)))) root.style.setProperty(name, value);
  root.dataset['theme'] = id;
}

/** The theme in use and a way to change it: applies at once, remembers it, and tells any other picker. */
export function useTheme(): [ThemeId, (id: ThemeId) => void] {
  const [id, setId] = useState(savedTheme);
  useEffect(() => {
    const read = () => setId(savedTheme());
    window.addEventListener(EVENT, read);
    return () => window.removeEventListener(EVENT, read);
  }, []);
  const set = (next: ThemeId) => {
    try { localStorage.setItem(KEY, next); } catch { /* storage off: it still applies for this session */ }
    applyTheme(next);
    setId(next);
    window.dispatchEvent(new Event(EVENT));
  };
  return [id, set];
}
