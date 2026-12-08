// What the Inbox count stands for, in words: the sidebar badge's label and the Overview's Inbox row. Pure.
import type { InboxItem } from '../../../src/engine/types.ts';

const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/**
 * The items that need you, by kind: "2 eval drafts to review", "1 team update". Only items you can act on count, as the
 * badge counts them. Without the items (before the Inbox is read), just the number.
 */
export function inboxWords(items: InboxItem[] | undefined, count: number): string {
  if (!items) return `${count} waiting in the Inbox`;
  const act = items.filter((i) => i.act);
  const drafts = act.filter((i) => i.kind === 'eval-draft').length;
  const review = act.filter((i) => i.kind === 'proposal' && i.why === 'review').length;
  const back = act.filter((i) => i.kind === 'proposal' && i.why === 'changes-requested').length;
  const updates = act.filter((i) => i.kind === 'update').length;
  const parts = [
    drafts ? n(drafts, 'eval draft to review', 'eval drafts to review') : '',
    review ? n(review, 'team proposal to review', 'team proposals to review') : '',
    back ? n(back, 'of yours sent back with changes', 'of yours sent back with changes') : '',
    updates ? n(updates, 'team update', 'team updates') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : `${count} waiting in the Inbox`;
}

/**
 * The Inbox as the badge counts it while you look at one eval draft (`viewing`, its suite id): that draft is in front
 * of you, so it doesn't wait in the Inbox. Only items you can act on count.
 */
export function inboxNow(items: InboxItem[] | undefined, count: number, viewing: string | null): { items: InboxItem[] | undefined; count: number } {
  if (!items || !viewing) return { items, count };
  const rest = items.filter((i) => !(i.kind === 'eval-draft' && i.suiteId === viewing));
  return { items: rest, count: rest.filter((i) => i.act).length };
}
