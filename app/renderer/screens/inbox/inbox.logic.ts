// The Inbox in words: its filters, what each item says, and what counts. Pure. Only items you can act on count.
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

/** The row's title and the line under it. */
export function itemText(i: InboxItem): { title: string; line: string } {
  switch (i.kind) {
    case 'proposal': {
      const p = i.proposal;
      const base = p.kind === 'share' ? 'new to the team' : p.kind === 'eval-suite' ? 'deep check' : `on v${p.baseVersion ?? '?'}`;
      const why = i.why === 'review' ? `by ${p.authorName}`
        : i.why === 'changes-requested' ? `${p.reviewerName ?? 'A reviewer'} asked for changes`
          : 'waiting for review';
      return { title: `#${p.number} ${KIND_WORD[p.kind]} · ${p.name}`, line: `${base} · ${why}` };
    }
    case 'update': return { title: `Update ${i.skill}`, line: `team v${i.to} · here v${i.from}${i.edits ? ' · local edits' : ''}` };
    case 'eval-draft': return { title: `Deep check draft · ${i.title}`, line: `v${i.version} · waiting for your approval` };
  }
}

/** The summary line under the title. */
export function inboxSummary(count: number): string {
  return count === 0 ? 'Nothing to act on' : `${count} to act on`;
}
