// Where the app can go: Skills (home) and Settings, and three views opened from a skill or a line on Skills: a
// router's Map (`workflows`), a Deep check (`evals`) and the team's Inbox. Pure.
import type { EvalTarget } from '../../../src/engine/types.ts';

export type Screen = 'skills' | 'workflows' | 'evals' | 'inbox' | 'settings';

/** Skills narrowed to a few names (from ⌘K), with a label that says why. */
export type SkillsFocus = { label: string; names: string[]; select?: string };

/** A skill to select once Skills shows, and the tab to open (Content in edit mode right after a create). */
export type SkillSelect = { name: string; tab?: 'content' | 'check' | 'map' | 'installs' | 'history'; edit?: boolean };

/** What Evals opens on: Eval Studio drafting for a target, a suite in Eval Studio, or a run. */
export type EvalOpen =
  /** `tasks`: how many seed tasks to draft (a quick draft is 3); left out, the agent picks 6 to 8. */
  | { kind: 'draft'; target: EvalTarget; tasks?: number }
  /** `approve`: opens with its Approve summary, as the Inbox's Approve… does. */
  | { kind: 'suite'; id: string; approve?: boolean }
  | { kind: 'run'; id: string; trial?: { task: string; attempt: number } };

/** Two runs of a workflow's suite to open Before / after on, expanded. */
export type CompareOpen = { before: string; after: string };

export type Target =
  | { screen: 'skills'; focus?: SkillsFocus; select?: SkillSelect }
  /** `compare`: open Before / after on these two runs, expanded, for `entry` (a workflow id, e.g. `built:fix-a-reported-bug`). */
  | { screen: 'workflows'; entry?: string; compare?: CompareOpen }
  | { screen: 'evals'; open?: EvalOpen }
  | { screen: Exclude<Screen, 'skills' | 'workflows' | 'evals'> };

/** The places in the sidebar. */
export const SCREENS: { id: Screen; label: string }[] = [
  { id: 'skills', label: 'Skills' },
  { id: 'settings', label: 'Settings' },
];

/** What a view opened in context is called on its way-back bar. */
export const VIEW_LABEL: Record<Exclude<Screen, 'skills' | 'settings'>, string> = { workflows: 'Map', evals: 'Deep checks', inbox: 'Inbox' };

/** When the skills were last read, as people say it: "Skills checked just now", "… 2 min ago", "… 3 h ago". */
export function checkedAgo(at: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(at)) / 1000));
  const ago = s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86_400)} d ago`;
  return `Skills checked ${ago}`;
}

/** The refresh button's tooltip: what it reads again, one folder a line (only folders that are there). */
export function rescanTip(folders: { path: string; exists: boolean; kind: string }[], home: string): string {
  const tilde = (p: string) => (p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
  const list = [...new Set(folders.filter((f) => f.exists && f.kind !== 'catalog').map((f) => tilde(f.path)))];
  return ['Read your skills again from:', ...list].join('\n');
}
