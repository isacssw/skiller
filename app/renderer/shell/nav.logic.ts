import type { EvalTarget } from '../../../src/engine/types.ts';

export type Screen = 'sessions' | 'skills' | 'evals' | 'inbox' | 'settings';

/** Skills narrowed to a few names (from ⌘K), with a label that says why. */
export type SkillsFocus = { label: string; names: string[]; select?: string };

/** A skill to select once Skills shows, and the tab to open (Skill in edit mode right after a create). */
export type SkillSelect = { name: string; tab?: 'content' | 'check' | 'installs'; suiteId?: string; fixRun?: string; edit?: boolean; /** Editing starts at the line that opens with this. */ at?: string };

/** What New skill opens with: a request you repeat, from Sessions. */
export type NewSkillStart = { name: string; description: string; body: string };

export type EvalOpen =
  /** `tasks`: how many seed tasks to draft (a quick draft is 3); left out, the agent picks 6 to 8. */
  | { kind: 'draft'; target: EvalTarget; tasks?: number }
  | { kind: 'suite'; id: string; approve?: boolean }
  | { kind: 'run'; id: string; trial?: { task: string; attempt: number } };

export type Target =
  | { screen: 'skills'; focus?: SkillsFocus; select?: SkillSelect }
  | { screen: 'evals'; open?: EvalOpen }
  | { screen: Exclude<Screen, 'skills' | 'evals'> };

/** The places in the sidebar. */
export const SCREENS: { id: Screen; label: string }[] = [
  { id: 'sessions', label: 'Sessions' },
  { id: 'skills', label: 'Skills' },
  { id: 'evals', label: 'Tests' },
  { id: 'settings', label: 'Settings' },
];

/** What a view opened in context is called on its way-back bar. */
export const VIEW_LABEL: Record<Exclude<Screen, 'sessions' | 'skills' | 'settings'>, string> = { evals: 'Tests', inbox: 'Inbox' };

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

/** The key that opens each place with ⌘ (Ctrl on Linux): the order of the sidebar, and ⌘, for Settings as on a Mac. */
export const PLACE_KEY: Record<Screen, string> = { sessions: '1', skills: '2', evals: '3', inbox: '4', settings: ',' };

/** The place a ⌘-key opens, if any; Inbox only with a team. */
export function placeForKey(key: string, paired: boolean): Screen | undefined {
  const hit = SCREENS.map((s) => s.id).concat('inbox').find((s) => PLACE_KEY[s] === key);
  return hit === 'inbox' && !paired ? undefined : hit;
}
