// The Check tab as a user reads it: the cap before Run, the score and its before → after, each prompt's outcome, the
// Skills list's Used and Check cells, and the strip's counts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerMeta, askedNames, canImprove, capLine, checkCell, compareSetup, evidenceTasks, groupScore, hasScore, headline, listingCost, delta, outcome, pickWord, progress, runMeta, score, splitLine, stripCounts, usageSources, usesText, usesTip } from '../app/renderer/ui/check.logic.ts';
import type { CheckResultView, UsageView } from '../src/engine/types.ts';

const result = (state: CheckResultView['state'], should: boolean, right: boolean | null): Pick<CheckResultView, 'state' | 'right' | 'should'> => ({ state, should, right });

test('Run says its cap first; the score reads right of total, and before → after says how it moved', () => {
  assert.equal(capLine({ trials: 6, secondsEach: 120, spendUsd: 1, atOnce: 3 }), '≤ 2 min each · ≤ $1', 'the cap, not the prompt count: the prompts are on screen');
  assert.equal(capLine({ trials: 1, secondsEach: 45, spendUsd: 1, atOnce: 3 }), '≤ 45s each · ≤ $1');
  assert.equal(score({ right: 4, total: 6 }), '4/6');
  assert.deepEqual(delta({ right: 4 }, { right: 6 }), { text: '▲ +2', tone: 'up' });
  assert.deepEqual(delta({ right: 6 }, { right: 5 }), { text: '▼ −1', tone: 'down' });
  assert.deepEqual(delta({ right: 5 }, { right: 5 }), { text: '= same', tone: 'same' });
  assert.equal(delta(null, { right: 5 }), null, 'one run: nothing to compare');
  assert.equal(splitLine({ fires: { right: 1, of: 3 }, quiet: { right: 3, of: 3 }, errors: 0 }), "Used it 1 of 3 times it should · left it alone 3 of 3 times it shouldn't");
  assert.equal(splitLine({ fires: { right: 2, of: 2 }, quiet: { right: 0, of: 0 }, errors: 0 }), 'Used it 2 of 2 times it should', 'no half with no prompts');
  assert.deepEqual(groupScore({ fires: { right: 1, of: 3 }, quiet: { right: 3, of: 3 } }, true), { right: 1, of: 3 }, 'each list heads with its own count');
  assert.deepEqual(groupScore({ fires: { right: 1, of: 3 }, quiet: { right: 3, of: 3 } }, false), { right: 3, of: 3 });
  assert.equal(groupScore({ fires: { right: 2, of: 2 }, quiet: { right: 0, of: 0 } }, false), null, 'a half with no prompts has no count');
  assert.equal(splitLine({ fires: { right: 1, of: 3 }, quiet: { right: 2, of: 3 }, errors: 1 }), "Used it 1 of 3 times it should · left it alone 2 of 3 times it shouldn't · 1 got no answer", 'an error is said, never a pass');
});

test('each prompt: ✓ or ✗ with what the agent did; a should-load prompt left alone says missed', () => {
  assert.deepEqual(outcome(result('fired', true, true)), { glyph: '✓', word: 'used it', tone: 'right' });
  assert.deepEqual(outcome(result('fired', false, false)), { glyph: '✗', word: 'used it', tone: 'wrong' });
  assert.deepEqual(outcome(result('quiet', true, false)), { glyph: '✗', word: 'missed it', tone: 'wrong' });
  assert.deepEqual(outcome(result('quiet', false, true)), { glyph: '✓', word: 'left it alone', tone: 'right' });
  assert.equal(outcome(result('running', true, null)).word, 'checking');
  assert.equal(progress({ results: [{ state: 'fired' }, { state: 'running' }, { state: 'queued' }] as CheckResultView[] }), '1 of 3');
  assert.equal(canImprove({ last: { results: [{ right: false }] }, compares: [] } as never, true), true);
  assert.equal(canImprove({ last: { results: [{ right: false }] }, compares: [] } as never, false), false, 'not a skill you can edit');
  assert.equal(canImprove({ last: { results: [{ right: true }] }, compares: [] } as never, true), false, 'nothing missed');
  assert.equal(canImprove({ last: { results: [{ right: true }] }, compares: [{ pick: 'same' }] } as never, true), true, 'a 6/6 skill whose answer was no better: Improve');
  assert.equal(canImprove({ last: { results: [{ right: true }] }, compares: [{ pick: 'same', edited: true }] } as never, true), false, 'a judgment of an earlier version is no reason to edit this one');
});

test('a run says where it ran: the agent, alone or with your other skills, and cost', () => {
  assert.equal(runMeta({ agent: 'Claude Code', others: 0, costUsd: 0.18 }), 'Claude Code · alone · $0.18');
  assert.equal(runMeta({ agent: 'Codex', others: 7, costUsd: null }), 'Codex · with your 7 skills', 'no cost when the agent reports none');
  assert.equal(runMeta({ agent: 'Codex', others: 1, costUsd: null }), 'Codex · with your 1 skill');
});

test('compare answers: each side says whether it loaded the skill; the pick is one word on the row', () => {
  const a = { state: 'done' as const, loaded: true, seconds: 12, costUsd: 0.04, reason: null };
  assert.equal(answerMeta(a, true), 'used it · $0.04');
  assert.equal(answerMeta({ ...a, loaded: false }, true), 'missed it · $0.04');
  assert.equal(answerMeta({ ...a, loaded: false }, false), '$0.04', 'without the skill there is nothing to fire');
  assert.equal(answerMeta({ ...a, state: 'running' }, true), 'answering…');
  assert.equal(answerMeta({ ...a, state: 'error', reason: 'No answer within 2 min.' }, false), 'No answer within 2 min.');
  assert.deepEqual(pickWord('with'), { word: 'helps', tone: 'right' });
  assert.deepEqual(pickWord('without'), { word: 'hurts', tone: 'wrong' });
  assert.deepEqual(pickWord('same'), { word: 'no difference', tone: 'quiet' });
  assert.equal(pickWord(null), null);
});

test('Skills: the Used and Check cells, and the strip counts used, quiet and checked', () => {
  assert.equal(usesText(30), '30×');
  assert.equal(usesText(0), '');
  assert.deepEqual(checkCell(undefined), { text: '', delta: null, label: 'not tested' });
  assert.deepEqual(checkCell(undefined, 'pass', { done: 3, of: 3 }), { text: '3/3 done', delta: null, label: '3/3 done' }, 'no quick test score: the work test result, said as its result says it');
  assert.equal(checkCell(undefined, 'fail', { done: 1, of: 3 }).text, '1/3 done');
  assert.equal(checkCell(undefined, 'stale', { done: 2, of: 3 }).label, '2/3 done, edited since');
  assert.equal(checkCell(undefined, 'pass').text, 'done', 'no task count: the verdict alone');
  assert.equal(evidenceTasks({ state: 'fail', suites: [{ state: 'pass', tasks: { done: 3, of: 3 } }, { state: 'fail', tasks: { done: 1, of: 2 } }] })?.done, 1, 'the suite the skill\'s state comes from');
  assert.equal(evidenceTasks(undefined), null);
  for (const deep of ['pass', 'fail', 'stale'] as const) assert.doesNotMatch(checkCell(undefined, deep, { done: 1, of: 2 }).text, /job|tries|passed/, 'one phrase per outcome: never "job done" or "tries passed"');
  const at = '';
  assert.equal(checkCell({ skill: 'a', last: { right: 6, total: 6, errors: 0, at }, before: { right: 4, total: 6 }, running: false, edited: false }).label, '6/6 right, ▲ +2 from 4/6');
  assert.equal(checkCell({ skill: 'a', last: null, before: null, running: true, edited: false }).text, 'testing…');
  const usage: UsageView = { days: 30, sources: [{ source: 'claude-code', label: 'Claude Code', sessions: 312 }, { source: 'codex', label: 'Codex', sessions: 40 }], skills: { a: { uses: 3, byYou: 3, last: '' } }, older: {} };
  assert.deepEqual(stripCounts(['a', 'b', 'b'], usage, [{ skill: 'b', last: { right: 1, total: 2, errors: 0, at }, before: null, running: false, edited: false }]), { used: 1, quiet: 1, checked: 1 });
  assert.deepEqual(stripCounts(['a'], undefined, []), { used: null, quiet: null, checked: 0 }, 'no logs: no used or quiet, never 0');
  assert.deepEqual(stripCounts(['a', 'b'], undefined, [], ['a']), { used: null, quiet: null, checked: 1 }, 'a deep check result counts as checked');
  assert.equal(usageSources(usage), 'Claude Code (312 sessions), Codex (40)');
});

test('a run with errors is incomplete, never a score; an all-errored run is not checked', () => {
  const at = '';
  assert.deepEqual(headline({ right: 4, total: 6, errors: 0 }), { text: '4/6', complete: true });
  assert.deepEqual(headline({ right: 0, total: 2, errors: 2 }), { text: 'Incomplete', complete: false });
  assert.equal(checkCell({ skill: 'a', last: { right: 0, total: 2, errors: 2, at }, before: null, running: false, edited: false }).text, 'incomplete');
  assert.deepEqual(stripCounts(['a'], undefined, [{ skill: 'a', last: { right: 0, total: 2, errors: 2, at }, before: null, running: false, edited: false }]), { used: null, quiet: null, checked: 0 });
  assert.deepEqual(stripCounts(['a'], undefined, [{ skill: 'a', last: { right: 1, total: 2, errors: 1, at }, before: null, running: false, edited: false }]), { used: null, quiet: null, checked: 1 }, 'some answers: still checked, shown as incomplete');
});

test('Compare answers says what it compares', () => {
  assert.equal(compareSetup(0), 'Empty folder, read and search only');
  assert.equal(compareSetup(7), 'Your 7 other skills on both sides · empty folder, read and search only');
});

test('Checked: one predicate for the count and the filter', () => {
  const at = '';
  assert.equal(hasScore({ skill: 'a', last: { right: 0, total: 2, errors: 2, at }, before: null, running: false, edited: false }), false, 'all errors: not checked');
  assert.equal(hasScore({ skill: 'a', last: { right: 1, total: 2, errors: 1, at }, before: null, running: false, edited: false }), true);
  assert.equal(hasScore(undefined), false);
});

test('a skill that loads only when asked is not quiet, and Used says whose sessions loaded a skill', () => {
  const usage: UsageView = { days: 30, sources: [{ source: 'claude-code', label: 'Claude Code', sessions: 9 }], skills: { tdd: { uses: 12, byYou: 4, last: '2026-12-20T10:00:00Z' }, why: { uses: 2, byYou: 2, last: '2026-12-20T10:00:00Z' }, council: { uses: 3, byYou: 0, last: '' } }, older: { deslop: '2026-10-03T10:00:00Z' } };
  const asked = askedNames([{ name: 'why', loading: 'asked' }, { name: 'orphan', loading: 'asked' }, { name: 'tdd', loading: 'automatic' }]);
  assert.deepEqual([...asked], ['why', 'orphan']);
  assert.deepEqual(stripCounts(['tdd', 'why', 'orphan', 'deslop'], usage, [], [], asked), { used: 2, quiet: 1, checked: 0 }, 'only deslop is quiet; why was used, orphan waits to be asked for');
  assert.equal(usesTip(usage, 'tdd'), '4 in your sessions · 8 in sessions your agents started');
  assert.equal(usesTip(usage, 'why'), '2 in your sessions');
  assert.equal(usesTip(usage, 'council'), '3 in sessions your agents started');
  assert.match(usesTip(usage, 'deslop') ?? '', /^Last used \D*3\D.*2026$/, 'quiet now, and used before');
  assert.match(usesTip(usage, 'deslop', 90) ?? '', /^Last used .* · Its description takes about 90 tokens in every session$/, 'not used, and it costs all the same');
  assert.equal(usesTip(usage, 'tdd', 90), '4 in your sessions · 8 in sessions your agents started', 'one that is used earns its place');
  assert.equal(usesTip(usage, 'orphan'), undefined);
  assert.equal(usesTip(undefined, 'tdd'), undefined);
  assert.deepEqual([listingCost({ name: 'tdd', description: 'x'.repeat(352) }), listingCost({ name: 'a', description: '' })], [90, 10], 'to the nearest ten, never nothing');
});
