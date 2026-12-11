// The words around an edit the agent proposes to a skill: where it is, whether to keep reading, what Approve does.
import type { CodeCheck } from '../../../src/engine/model.ts';
import type { BuiltWorkflow } from '../../../src/core/types.ts';
import type { EditProposalView, Plan, RunView } from '../../../src/engine/types.ts';
import { runnable } from './plan.logic.ts';

/** Read the proposal again while the agent is on it. */
export const proposalBusy = (p: Pick<EditProposalView, 'status' | 'agent'>): boolean =>
  p.status === 'drafting' || p.agent.status === 'running' || p.agent.status === 'waiting';

/** Approve is offered only for a ready proposal made on the skill as it is now. */
export const canApprove = (p: Pick<EditProposalView, 'status' | 'stale' | 'files'>): boolean => p.status === 'ready' && p.stale === null && p.files.length > 0;

/** One line for where the proposal is. */
export function proposalLine(p: Pick<EditProposalView, 'status' | 'agent' | 'error' | 'stale' | 'files'>): string {
  switch (p.status) {
    case 'drafting':
      // While it works, the working mark says who and for how long; only a question waiting for you needs words.
      if (p.agent.status === 'waiting') return `${p.agent.label} is waiting on an answer in its own app.`;
      return '';
    case 'ready':
      if (p.stale) return p.stale;
      return ''; // the mark says it is proposed; the file list under it says what changed
    case 'failed': return p.error ?? 'The agent stopped. Ask again.';
    case 'applied': return 'Applied to your skill.';
    case 'discarded': return 'Discarded.';
  }
}

type Grid = RunView['grid'];
const failedRows = (grid: Grid): Grid => grid.filter((r) => r.cells.some((c) => c.outcome === 'fail'));

/** The tasks of a run with a failed trial, by title (the id when a task has none), failures first as the grid has them. */
export const failedTasks = (grid: Grid): string[] => failedRows(grid).map((r) => r.title || r.task);

const CHECK_WORDS: Record<CodeCheck, string> = {
  'hidden-tests': 'the hidden tests', 'other-tests': 'the other tests', 'no-weakened-test': 'the no-weakened-test check',
  'pr-green': 'a green PR', 'threads-answered': 'review threads answered', 'qa-proof': 'QA proof',
};

/** Why the failed tasks failed, in a few words, when they all failed the same code check; else null. */
function sharedFailure(grid: Grid): string | null {
  const whys = failedRows(grid).map((r) => r.why);
  const first = whys[0];
  if (whys.length < 2 || first?.kind !== 'check' || !whys.every((w) => w?.kind === 'check' && w.check === first.check)) return null;
  const detail = first.detail.trim().replace(/[.\s]+$/, '');
  return `${CHECK_WORDS[first.check]}${detail ? `, ${detail}` : ''}`;
}

/**
 * The goal the dialog starts with when you ask from a run: the failed tasks by title and, given the run's grid, the
 * failure they share.
 */
export function fixGoal(run: number, failed: string[] | Grid): string {
  const isGrid = (v: string[] | Grid): v is Grid => v.some((x) => typeof x !== 'string');
  const grid = isGrid(failed) ? failed : null;
  const tasks = isGrid(failed) ? failedTasks(failed) : failed;
  if (tasks.length === 0) return `Make run #${run}'s tasks pass more reliably.`;
  const shared = grid ? sharedFailure(grid) : null;
  const list = tasks.map((t) => `"${t}"`).join(', ');
  return `Make the failed task${tasks.length === 1 ? '' : 's'} of run #${run} pass: ${list}.${shared ? ` All failed on ${shared}.` : ''}`;
}

type Agent = EditProposalView['agent'];

/** What the agent is doing right now, in one short line: its open tool, else its latest step. Null before it starts. */
export function latestStep(a: Pick<Agent, 'live' | 'entries'>): string | null {
  const tool = a.live?.tools.at(-1)?.title;
  const text = tool ?? [...a.entries].reverse().find((e) => e.role !== 'user')?.text ?? '';
  const line = text.split('\n').map((s) => s.trim()).find(Boolean) ?? '';
  if (!line) return null;
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

/** When the agent's current turn began: the latest ask, else when the proposal was made. */
export const workingSince = (p: Pick<EditProposalView, 'createdAt' | 'agent'>): string =>
  [...p.agent.entries].reverse().find((e) => e.role === 'user')?.at || p.createdAt;

/** Time since `from`, as a clock: "0:07", "3:05", "1:02:09". */
export function elapsed(from: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(from)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

type Milestone = { label: string; state: 'done' | 'now' | 'todo' };

/**
 * Where the agent is, from what its session reports: reading the skill until its reply starts, then writing the edit,
 * then the edit is ready. Ask again starts over from its latest ask. Null for a failed, applied or discarded proposal.
 */
export function proposalMilestones(p: Pick<EditProposalView, 'status' | 'agent'>): Milestone[] | null {
  if (p.status !== 'drafting' && p.status !== 'ready') return null;
  const turn = p.agent.entries.slice(p.agent.entries.findLastIndex((e) => e.role === 'user') + 1);
  const writing = turn.some((e) => e.role === 'assistant' && e.text.trim() !== '') || (p.agent.live?.reply.trim() ?? '') !== '';
  const at = p.status === 'ready' ? 3 : writing ? 1 : 0;
  return ['Reading the skill', 'Writing the edit', 'Edit ready'].map((label, i) => ({ label, state: i < at ? 'done' : i === at ? 'now' : 'todo' }));
}

/** Why Approve and apply can't be clicked yet, in words; null when it can, while it applies, or after an error (shown instead). */
export function approveBlock({ plan, error, busy }: { plan: Plan | undefined; error: string | undefined; busy: boolean }): string | null {
  if (busy || error) return null;
  if (!plan) return 'Checking the skill on disk…';
  if (runnable(plan) === 0) return 'Nothing to write: the skill already has this edit.';
  return null;
}

/**
 * Each skill a run tested, with its role in the workflow you built: the entry starts it, a step says when it runs and
 * what it does. The hint under the Skill picker, so the skill to fix is chosen by what failed, not by habit. Skills
 * the workflow doesn't name keep an empty role; none at all without a built workflow.
 */
export function skillRoles(skills: string[], built: Pick<BuiltWorkflow, 'entry' | 'steps'> | undefined): { skill: string; role: string }[] {
  if (!built) return [];
  const clean = (s: string) => s.trim().replace(/[.\s]+$/, '');
  return skills.map((skill) => {
    if (skill === built.entry) return { skill, role: 'Starts the workflow' };
    const step = built.steps.find((s) => s.skill === skill);
    if (!step) return { skill, role: '' };
    const when = clean(step.when);
    const how = clean(step.how);
    return { skill, role: [when ? `${when[0]?.toUpperCase()}${when.slice(1)}` : '', how].filter(Boolean).join(': ') };
  });
}

/** Whether the agent's explanation runs past the four lines the panel shows at first: then Show all opens the rest. */
export const isLong = (text: string): boolean => text.length > 240 || text.split('\n').length > 4;

/** The Ask dialog's skill rows: each offered skill with its role (empty when unknown), the chosen one marked. */
export const skillPickerRows = (skills: string[], roles: { skill: string; role: string }[], chosen: string): { skill: string; role: string; chosen: boolean }[] =>
  skills.map((skill) => ({ skill, role: roles.find((r) => r.skill === skill)?.role ?? '', chosen: skill === chosen }));

/** The link back to the run a proposal was asked from. */
export const backToRun = (number: number): string => `← Back to run #${number}`;

/** The working mark on the agent's edit: who, and for how long ("Claude Code is working · 0:42"). */
export const workingLine = (label: string, clock: string): string => `${label} is working · ${clock}`;
