// Content's "Open in" picker and what follows it: the menu's groups, and how long Skiller looks for your edits.
import type { EditorApp, FileChange } from '../../../src/engine/types.ts';

/** While the window has focus after Open in, Skiller looks for changed files this often, for this long. */
export const LOOK_EVERY_MS = 3000;
const LOOK_FOR_MS = 5 * 60_000;

/** Still looking for changes `now`, after opening at `openedAt`. */
export const stillLooking = (openedAt: number, now: number): boolean => now - openedAt < LOOK_FOR_MS;

/** The menu's groups, in order: editors, terminals, the file manager. Empty groups are left out. */
export const appGroups = (apps: readonly EditorApp[]): EditorApp[][] =>
  (['editor', 'terminal', 'files'] as const).map((k) => apps.filter((a) => a.kind === k)).filter((g) => g.length > 0);

/** The letter shown for an app without an icon. */
export const appInitial = (name: string): string => name.trim().charAt(0).toUpperCase() || '?';

/** The same list of changed files, so a poll that finds nothing new changes nothing on screen. */
export const sameChanges = (a: readonly FileChange[] | undefined, b: readonly FileChange[]): boolean =>
  a !== undefined && a.length === b.length && a.every((f, i) => f.path === b[i]?.path && f.change === b[i]?.change);
