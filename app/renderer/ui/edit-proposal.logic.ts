// The words around an edit the agent proposes to a skill: where it is, whether to keep reading, what Approve does.
import type { EditProposalView, Plan } from '../../../src/engine/types.ts';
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

/** Why Approve and apply can't be clicked yet, in words; null when it can, while it applies, or after an error (shown instead). */
export function approveBlock({ plan, error, busy }: { plan: Plan | undefined; error: string | undefined; busy: boolean }): string | null {
  if (busy || error) return null;
  if (!plan) return 'Checking the skill on disk…';
  if (runnable(plan) === 0) return 'Nothing to write: the skill already has this edit.';
  return null;
}

/** The link back to the result a proposal was asked from. */
export const BACK_TO_RESULT = '← Back to the result';

