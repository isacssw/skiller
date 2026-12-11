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
