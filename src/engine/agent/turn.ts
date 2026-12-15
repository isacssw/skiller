// When a watched agent session's turn has ended. After a send, the first reads can still show the last turn's idle or
// failed state; the watch goes on until the new turn shows (any change from the state at send, or running), or until
// its reply is overdue. Shared by Eval Studio and edit proposals.
import type { SessionState } from './backend.ts';

/** How long a reply is waited for when the new turn never shows. */
const REPLY_WAIT_MS = 120_000;
/** Failed reads in a row (about 30 s at one look per 300 ms) before the watch gives up until the next view or send. */
const MAX_FAILED_READS = 100;

export type TurnWatch = {
  /** Until when (ms) a reply is due: before it, a stale idle or failed doesn't end the watch. */
  expectUntil: number;
  /** Whether the new turn has shown: from then, idle or failed is its real end. */
  sawTurn: boolean;
  /** The state's signature when the message was sent; null when no state had been read yet. */
  before: string | null;
  failedReads: number;
};

export const newTurnWatch = (): TurnWatch => ({ expectUntil: 0, sawTurn: false, before: null, failedReads: 0 });

/** Each entry's length, the status and the error: a reply still streaming, or a new failure, changes it. */
export const stateSignature = (state: SessionState): string =>
  `${state.status}:${state.error ?? ''}:${state.entries.map((e) => e.text.length).join(',')}`;

/** A message was just sent; `last` is the signature of the state read before it ('' when none was). */
export function expectTurn(t: TurnWatch, last: string): void {
  t.expectUntil = Date.now() + REPLY_WAIT_MS;
  t.sawTurn = false;
  t.before = last || null;
  t.failedReads = 0;
}

/** Notes a state just read: whether it shows the new turn. */
export function noteState(t: TurnWatch, state: SessionState): void {
  t.failedReads = 0;
  if (t.sawTurn) return;
  const signature = stateSignature(state);
  if (state.status === 'running' || state.status === 'waiting') t.sawTurn = true;
  // Nothing was read before the send (a new session): it had no earlier turn to fail, so a failure is this one's.
  else if (t.before === null) { if (state.status === 'failed') t.sawTurn = true; else t.before = signature; }
  else if (signature !== t.before) t.sawTurn = true;
}

/** Idle or failed with nothing new, but the new turn hasn't shown and its reply is still due: look again. */
export const replyDue = (t: TurnWatch): boolean => !t.sawTurn && Date.now() < t.expectUntil;

/** After a failed read: look again while a turn is under way or a reply is due, a limited number of times in a row. */
export const retryRead = (t: TurnWatch): boolean => (t.sawTurn || Date.now() < t.expectUntil) && ++t.failedReads <= MAX_FAILED_READS;

/** The turn ended (its reply read, or it stopped): nothing more is due until the next send. */
export function endTurn(t: TurnWatch): void {
  t.expectUntil = 0;
  t.sawTurn = false;
  t.before = null;
}
