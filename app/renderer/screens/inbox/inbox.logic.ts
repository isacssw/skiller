// The Inbox in words: its filters, what each item says, its actions, and what counts. Pure. Only items you can act on count.
import type { Proposal } from '../../../../src/engine/model.ts';
import type { InboxItem } from '../../../../src/engine/types.ts';

export type InboxFilter = 'all' | 'team' | 'evals' | 'updates';

const isEvalItem = (i: InboxItem): boolean => i.kind === 'eval-draft' || (i.kind === 'proposal' && i.proposal.kind === 'eval-suite');

export function inFilter(i: InboxItem, f: InboxFilter): boolean {
  switch (f) {
    case 'all': return true;
    case 'team': return i.kind === 'proposal' && i.proposal.kind !== 'eval-suite';
    case 'evals': return isEvalItem(i);
    case 'updates': return i.kind === 'update';
  }
}

/** Each filter's count: the items in it you can act on. */
export function inboxCounts(items: InboxItem[]): Record<InboxFilter, number> {
  const count = (f: InboxFilter): number => items.filter((i) => i.act && inFilter(i, f)).length;
  return { all: count('all'), team: count('team'), evals: count('evals'), updates: count('updates') };
}

export const KIND_WORD: Record<Proposal['kind'], string> = { share: 'Share', edit: 'Suggestion', reversal: 'Undo', 'eval-suite': 'Team suite' };

/** What a proposal is, as a noun after "your": "your suggestion for tdd". */
const YOUR: Record<Proposal['kind'], string> = { share: 'share of', edit: 'suggestion for', reversal: 'undo of', 'eval-suite': 'deep check for' };

/** What the item is, in one plain sentence: "Ben suggested a change to tdd." */
export function itemSentence(i: InboxItem): string {
  switch (i.kind) {
    case 'eval-draft': return `Your agent wrote test tasks for ${i.title}. Approve them so Skiller can score it.`;
    case 'update': return `The team updated ${i.skill} to v${i.to}. You have v${i.from}${i.edits ? ', with your own edits' : ''}.`;
    case 'proposal': {
      const p = i.proposal;
      if (i.why === 'changes-requested') return `${p.reviewerName ?? 'A reviewer'} asked for changes to your ${YOUR[p.kind]} ${p.name}.`;
      if (i.why === 'waiting') return `Your ${YOUR[p.kind]} ${p.name} waits for an owner or admin.`;
      switch (p.kind) {
        case 'share': return `${p.authorName} wants to share ${p.name} with the team.`;
        case 'edit': return `${p.authorName} suggested a change to ${p.name}.`;
        case 'reversal': return `${p.authorName} wants to undo ${p.name} to an earlier version.`;
        case 'eval-suite': return `${p.authorName} proposed a deep check for ${p.name}.`;
      }
    }
  }
}

/** The small line under the sentence: what kind of item, and when (no date for an update, which has none). */
export function itemMeta(i: InboxItem): { kind: string; at: string | null } {
  switch (i.kind) {
    case 'eval-draft': return { kind: `Deep check draft · v${i.version}`, at: i.createdAt };
    case 'update': return { kind: 'Team update', at: null };
    case 'proposal': return { kind: `#${i.proposal.number} ${KIND_WORD[i.proposal.kind]}`, at: i.proposal.createdAt };
  }
}

/**
 * The actions on the row itself. `approve` / `reject`: a teammate's proposal, reviewed right there; `approve-draft` opens
 * the deep check with its Approve summary (approving binds what you saw); `discard-draft` drops the draft; `open`: the
 * detail beside the list holds the action (an update's diff, a resubmit).
 */
export type InboxAction = 'approve' | 'reject' | 'approve-draft' | 'discard-draft';

export function itemActions(i: InboxItem): InboxAction[] {
  if (!i.act) return [];
  switch (i.kind) {
    case 'eval-draft': return ['approve-draft', 'discard-draft'];
    // An update or a change asked of you opens from the row itself: no button that does the same.
    case 'update': return [];
    case 'proposal': return i.why === 'review' ? ['approve', 'reject'] : [];
  }
}

export const ACTION_WORD: Record<InboxAction, string> = { approve: 'Approve', reject: 'Reject', 'approve-draft': 'Approve…', 'discard-draft': 'Discard' };

/** What lands in the Inbox, said once under its title, with how many need you. */
export function inboxSummary(count: number): string {
  return count === 0 ? 'Deep check drafts and team changes that need your OK land here.'
    : `${count} need${count === 1 ? 's' : ''} your OK · deep check drafts and team changes land here`;
}

/** The empty Inbox: what will show up here and where it comes from. */
export function inboxEmpty(paired: boolean): { head: string; lines: string[] } {
  return {
    head: 'Nothing needs you right now.',
    lines: [
      'When your agent drafts a deep check for a skill, it waits here for your OK before it can run.',
      paired ? 'When a teammate shares a skill, suggests a change or the team updates one, it shows up here too.'
        : 'Connect to a team in Settings, and teammates\' shares, suggestions and updates show up here too.',
    ],
  };
}
