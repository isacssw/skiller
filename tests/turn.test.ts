// When a watched agent's turn has ended, after a message is sent: a stale idle waits, a new failure shows at once, and a
// broken read stops being retried.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionState } from '../src/engine/agent/backend.ts';
import { endTurn, expectTurn, newTurnWatch, noteState, replyDue, retryRead, stateSignature } from '../src/engine/agent/turn.ts';

const state = (status: SessionState['status'], replies: string[], error: string | null = null): SessionState => ({
  status, error, entries: replies.map((text) => ({ role: 'assistant' as const, text, runId: 'r', at: '2026-12-03T23:05:00Z' })), live: null, waiting: [], cost: null, answer: null,
});

test('a stale idle from the last turn keeps the watch going; the new reply ends it', () => {
  const t = newTurnWatch();
  const done = state('idle', ['first reply']);
  expectTurn(t, stateSignature(done));
  noteState(t, done);
  assert.equal(replyDue(t), true, 'the same idle as at send: the new turn has not started');
  noteState(t, state('idle', ['first reply', 'second reply']));
  assert.equal(replyDue(t), false);
});

test('a turn that fails before the first look shows as failed at once, not after the wait', () => {
  const t = newTurnWatch();
  expectTurn(t, stateSignature(state('idle', ['first reply'])));
  noteState(t, state('failed', ['first reply'], 'Not signed in'));
  assert.equal(replyDue(t), false);
  const fresh = newTurnWatch();
  expectTurn(fresh, '');
  noteState(fresh, state('failed', [], 'Not signed in'));
  assert.equal(replyDue(fresh), false, 'a new session had no earlier turn to fail');
});

test('a new session that reads idle at first waits for its turn', () => {
  const t = newTurnWatch();
  expectTurn(t, '');
  noteState(t, state('idle', []));
  assert.equal(replyDue(t), true);
  noteState(t, state('running', []));
  noteState(t, state('idle', []));
  assert.equal(replyDue(t), false, 'it ran and ended without a reply');
});

test('a failed read is retried a limited number of times, and not at all once the turn has ended', () => {
  const t = newTurnWatch();
  expectTurn(t, '');
  let tries = 0;
  while (retryRead(t)) tries++;
  assert.equal(tries, 100);
  endTurn(t);
  const after = newTurnWatch();
  noteState(after, state('running', []));
  endTurn(after);
  assert.equal(retryRead(after), false, 'a session whose reply was read is not polled when it breaks');
});
