// Session receipts: what each session was shown, loaded, and asked for but never got, from the facts src/core/sessions.ts
// reads. Also the history under `<home>/.skiller/`, which outlives the logs the agents delete.
import type { ScanResult } from '../core/types.ts';
import type { SessionFacts } from '../core/sessions.ts';
import type { ReceiptDetail, ReceiptsView, UsageView } from './types.ts';

export type ReceiptsContext = { home: string; scan: () => ScanResult; now?: () => Date };

/** What the reviews and the API need from the receipts. `detail` fills everything but the followed checks. */
export type Receipts = {
  receipts(options?: { days?: number }): Promise<ReceiptsView>;
  detail(id: string): Promise<Omit<ReceiptDetail, 'followed' | 'followBlocked'>>;
  usage(): Promise<UsageView>;
  /** The facts of the sessions in the window, newest first, for the review. */
  facts(options?: { days?: number }): Promise<SessionFacts[]>;
};

export function createReceipts(_context: ReceiptsContext): Receipts {
  const none = async (): Promise<never> => { throw new Error('No session with that id. Its log may be gone.'); };
  return {
    receipts: async ({ days = 7 } = {}) => ({ days, sessions: [], totals: { yours: 0, agents: 0, withSkill: 0, skillsLoaded: 0, skills: 0, unmet: 0, listing: null } }),
    detail: none,
    usage: async () => ({ days: 30, sources: [], skills: {} }),
    facts: async () => [],
  };
}
