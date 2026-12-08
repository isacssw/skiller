// Where the app can go: the five places, Settings, and a focused view of Skills, Workflows or Evals. Pure.
import type { EvalTarget } from '../../../src/engine/types.ts';

export type Screen = 'overview' | 'skills' | 'workflows' | 'evals' | 'inbox' | 'settings';

/** Skills narrowed to a few names (a coverage gap, one drifted skill), with a label that says why. */
/** Skills narrowed to `names`, or, with no names, to an evidence state (the untested skills, from the Overview). */
export type SkillsFocus = { label: string; names: string[]; select?: string; evidence?: 'untested' };

/** A skill to select once Skills shows, and the tab to open (Content in edit mode right after a create). */
export type SkillSelect = { name: string; tab?: 'content' | 'installs' | 'history'; edit?: boolean };

/** What Evals opens on: Eval Studio drafting for a target, a suite in Eval Studio, or a run. */
export type EvalOpen =
  /** `tasks`: how many seed tasks to draft (a quick draft is 3); left out, the agent picks 6 to 8. */
  | { kind: 'draft'; target: EvalTarget; tasks?: number }
  | { kind: 'suite'; id: string }
  | { kind: 'run'; id: string; trial?: { task: string; attempt: number } };

/** Two runs of a workflow's suite to open Before / after on, expanded. */
export type CompareOpen = { before: string; after: string };

export type Target =
  | { screen: 'skills'; focus?: SkillsFocus; select?: SkillSelect }
  /** `compare`: open Before / after on these two runs, expanded, for `entry` (a workflow id, e.g. `built:fix-a-reported-bug`). */
  | { screen: 'workflows'; entry?: string; compare?: CompareOpen }
  | { screen: 'evals'; open?: EvalOpen }
  | { screen: Exclude<Screen, 'skills' | 'workflows' | 'evals'> };

export const SCREENS: { id: Screen; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'skills', label: 'Skills' },
  { id: 'workflows', label: 'Workflows' },
  { id: 'evals', label: 'Evals' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'settings', label: 'Settings' },
];

/** How many runs are live (queued, running or waiting): the sidebar's Evals shows a mark while any is. */
export const evalsLive = (evals: { runs: { status: string }[] } | undefined): number =>
  (evals?.runs ?? []).filter((r) => r.status === 'queued' || r.status === 'running' || r.status === 'waiting').length;
