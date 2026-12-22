// What an agent finds reading your sessions: whether a session followed a skill it loaded (`checkFollowed`), and which
// prompts should have loaded a skill or repeat with no skill to cover them (`startSessionReview`). Every finding quotes
// the session word for word, and Skiller drops one whose quote is not there.
import type { ScanResult } from '../core/types.ts';
import type { Receipts } from './receipts.ts';
import type { CheckPrompt, CheckView, ReceiptDetail, SessionReviewView } from './types.ts';

export type SessionReviewContext = {
  home: string;
  scan: () => ScanResult;
  receipts: Receipts;
  check: (skill: string) => Promise<CheckView>;
  saveCheckPrompts: (input: { skill: string; prompts: CheckPrompt[] }) => Promise<CheckView>;
  now?: () => Date;
  log?: (line: string) => void;
  /** Tests: a stand-in for T3 Code's `t3` command. */
  t3Bin?: string;
};

export type SessionReviews = {
  receipt(id: string): Promise<ReceiptDetail>;
  checkFollowed(input: { id: string; skill: string }): Promise<ReceiptDetail>;
  sessionReview(): Promise<SessionReviewView>;
  startSessionReview(options?: { days?: number }): Promise<SessionReviewView>;
  cancelSessionReview(): Promise<SessionReviewView>;
  judgeFinding(input: { id: string; right: boolean }): Promise<SessionReviewView>;
  addMissToTest(findingId: string): Promise<CheckView>;
  close(): Promise<void>;
};

export function createSessionReviews({ receipts, check }: SessionReviewContext): SessionReviews {
  const none: SessionReviewView = { status: 'none', error: null, judge: null, startedAt: null, endedAt: null, costUsd: null, days: 30, read: { prompts: 0, sessions: 0 }, misses: [], repeats: [], verdicts: { right: 0, wrong: 0 }, blocked: null };
  const receipt = async (id: string): Promise<ReceiptDetail> => ({ ...await receipts.detail(id), followed: [], followBlocked: null });
  return {
    receipt,
    checkFollowed: ({ id }) => receipt(id),
    sessionReview: async () => none,
    startSessionReview: async () => none,
    cancelSessionReview: async () => none,
    judgeFinding: async () => none,
    addMissToTest: (id) => check(id),
    close: async () => {},
  };
}
