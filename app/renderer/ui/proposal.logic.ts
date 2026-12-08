// What happened to something you sent the team, in words. Pure. The owner's share, suggestion, undo and team suite
// publish directly (plan section 7, decision 1); anyone else's is a proposal another owner or admin reviews.
import type { Proposal, Role, TeamVersion } from '../../../src/engine/model.ts';

/** The line after sending: published (the owner's) or waiting for review. */
export function sentText(p: Proposal, team: string): string {
  const published = p.status === 'approved' && p.published !== null;
  switch (p.kind) {
    case 'share': return published
      ? `Published ${p.name} on ${team} as v${p.published}: you own ${team}, so it needs no review.`
      : `Shared ${p.name} as proposal #${p.number}: another owner or admin approves it before ${team} has it.`;
    case 'edit': return published
      ? `Published your change to ${p.name} as ${team} v${p.published}.`
      : `Suggestion #${p.number} sent: another owner or admin reviews it.`;
    case 'reversal': return published
      ? `Undo published: ${team} has ${p.name} v${p.published}, with v${(p.baseVersion ?? 2) - 1}'s files.`
      : `Undo #${p.number} proposed: approved, ${team} gets v${(p.baseVersion ?? 2) - 1}'s files as v${(p.baseVersion ?? 1) + 1}.`;
    case 'eval-suite': return published
      ? `Published ${p.name} on ${team} as team suite v${p.published}.`
      : `Proposed as #${p.number}: another owner or admin approves it.`;
  }
}

/** Before sending: who has to approve it. */
export const reviewLine = (role: Role | undefined, team: string): string => (role === 'owner'
  ? `You own ${team}: it publishes right away, and Undo can reverse it.`
  : 'Another owner or admin approves it; nothing changes on the team until then.');

/** A version's line in a team skill's history: who wrote it and who approved it, or that its owner published it. */
export const versionBy = (v: TeamVersion): string => (v.approvedBy === v.author
  ? `${v.kind === 'reversal' ? 'undo' : v.kind} published by ${v.authorName} (owner)`
  : `${v.kind === 'reversal' ? 'undo' : v.kind} by ${v.authorName} · approved by ${v.approvedByName}`);
