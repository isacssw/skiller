// The Check tab as a user reads it: the cap before Run, the score and its before → after, each prompt's outcome, the
// Skills list's Used and Check cells, and the strip's counts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerMeta, canImprove, capLine, checkCell, compareSetup, hasScore, headline, delta, isCoding, outcome, pickWord, progress, runCost, runMeta, score, splitLine, stripCounts, usageSources, usageWindow, usesText } from '../app/renderer/ui/check.logic.ts';
import type { CheckResultView, UsageView } from '../src/engine/types.ts';

const result = (state: CheckResultView['state'], should: boolean, right: boolean | null): Pick<CheckResultView, 'state' | 'right' | 'should'> => ({ state, should, right });

test('Run says its cap first; the score reads right of total, and before → after says how it moved', () => {
  assert.equal(capLine({ trials: 6, secondsEach: 120, spendUsd: 1, atOnce: 3 }), '6 prompts · ≤ 2 min each · ≤ $1');
  assert.equal(capLine({ trials: 1, secondsEach: 45, spendUsd: 1, atOnce: 3 }), '1 prompt · ≤ 45 s each · ≤ $1');
  assert.equal(score({ right: 4, total: 6 }), '4/6');
  assert.deepEqual(delta({ right: 4 }, { right: 6 }), { text: '▲ +2', tone: 'up' });
  assert.deepEqual(delta({ right: 6 }, { right: 5 }), { text: '▼ −1', tone: 'down' });
  assert.deepEqual(delta({ right: 5 }, { right: 5 }), { text: '= same', tone: 'same' });
  assert.equal(delta(null, { right: 5 }), null, 'one run: nothing to compare');
  assert.equal(splitLine({ fires: { right: 1, of: 3 }, quiet: { right: 3, of: 3 }, errors: 0 }), 'loaded for 1 of 3 it should · stayed off 3 of 3 it shouldn\'t');
  assert.equal(splitLine({ fires: { right: 2, of: 2 }, quiet: { right: 0, of: 0 }, errors: 0 }), 'loaded for 2 of 2 it should', 'no half with no prompts');
  assert.equal(splitLine({ fires: { right: 1, of: 3 }, quiet: { right: 2, of: 3 }, errors: 1 }), 'loaded for 1 of 3 it should · stayed off 2 of 3 it shouldn\'t · 1 error, not scored', 'an error is said, never a pass');
  assert.equal(runCost({ seconds: 48, costUsd: 0.18 }), '48 s · $0.18');
  assert.equal(runCost({ seconds: 0, costUsd: null }), '< 1 s', 'never "0 s"; no cost when the agent reports none');
  assert.equal(runCost({ seconds: 300, costUsd: null }), '5 min');
});

test('each prompt: ✓ or ✗ with what the agent did; a should-load prompt left alone says missed', () => {
  assert.deepEqual(outcome(result('fired', true, true)), { glyph: '✓', word: 'fired', tone: 'right' });
  assert.deepEqual(outcome(result('fired', false, false)), { glyph: '✗', word: 'fired', tone: 'wrong' });
  assert.deepEqual(outcome(result('quiet', true, false)), { glyph: '✗', word: 'missed', tone: 'wrong' });
  assert.deepEqual(outcome(result('quiet', false, true)), { glyph: '✓', word: 'stayed off', tone: 'right' });
  assert.equal(outcome(result('running', true, null)).word, 'checking');
  assert.equal(progress({ results: [{ state: 'fired' }, { state: 'running' }, { state: 'queued' }] as CheckResultView[] }), '1 of 3');
  assert.equal(canImprove({ last: { results: [{ right: false }] }, compares: [] } as never, true), true);
  assert.equal(canImprove({ last: { results: [{ right: false }] }, compares: [] } as never, false), false, 'not a skill you can edit');
  assert.equal(canImprove({ last: { results: [{ right: true }] }, compares: [] } as never, true), false, 'nothing missed');
  assert.equal(canImprove({ last: { results: [{ right: true }] }, compares: [{ pick: 'same' }] } as never, true), true, 'a 6/6 skill whose answer was no better: Improve');
  assert.equal(canImprove({ last: { results: [{ right: true }] }, compares: [{ pick: 'same', edited: true }] } as never, true), false, 'a judgment of an earlier version is no reason to edit this one');
});

test('a run says where it ran: the agent, alone or with your other skills, time and cost', () => {
  assert.equal(runMeta({ agent: 'Claude Code', others: 0, seconds: 48, costUsd: 0.18 }), 'on Claude Code · alone · 48 s · $0.18');
  assert.equal(runMeta({ agent: 'Codex', others: 7, seconds: 60, costUsd: null }), 'on Codex · with your 7 skills · 60 s');
  assert.equal(runMeta({ agent: 'Codex', others: 1, seconds: null, costUsd: null }), 'on Codex · with your 1 skill');
});

test('compare answers: each side says whether it loaded the skill; the pick is one word on the row', () => {
  const a = { state: 'done' as const, loaded: true, seconds: 12, costUsd: 0.04, reason: null };
  assert.equal(answerMeta(a, true), 'loaded it · 12 s · $0.04');
  assert.equal(answerMeta({ ...a, loaded: false }, true), 'didn\'t load it · 12 s · $0.04');
  assert.equal(answerMeta({ ...a, loaded: false }, false), '12 s · $0.04', 'without the skill there is nothing to load');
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
  assert.deepEqual(checkCell(undefined), { text: '', delta: null, label: 'not checked' });
  assert.deepEqual(checkCell(undefined, 'pass'), { text: 'deep pass', delta: null, label: 'deep check: pass' }, 'no fire score: the deep check result');
  const at = '';
  assert.equal(checkCell({ skill: 'a', last: { right: 6, total: 6, errors: 0, at }, before: { right: 4, total: 6 }, running: false, edited: false }).label, '6/6 right, ▲ +2 from 4/6');
  assert.equal(checkCell({ skill: 'a', last: null, before: null, running: true, edited: false }).text, 'checking…');
  const usage: UsageView = { days: 30, sources: [{ source: 'claude-code', label: 'Claude Code', sessions: 312 }, { source: 'codex', label: 'Codex', sessions: 40 }], skills: { a: { uses: 3, last: '' } } };
  assert.deepEqual(stripCounts(['a', 'b', 'b'], usage, [{ skill: 'b', last: { right: 1, total: 2, errors: 0, at }, before: null, running: false, edited: false }]), { used: 1, quiet: 1, checked: 1 });
  assert.deepEqual(stripCounts(['a'], undefined, []), { used: null, quiet: null, checked: 0 }, 'no logs: no used or quiet, never 0');
  assert.deepEqual(stripCounts(['a', 'b'], undefined, [], ['a']), { used: null, quiet: null, checked: 1 }, 'a deep check result counts as checked');
  assert.equal(usageSources(usage), 'Claude Code (312 sessions), Codex (40)');
});

test('the deep check is offered for skills about code', () => {
  assert.equal(isCoding('tdd', 'Test first.'), true);
  assert.equal(isCoding('fix-bugs', ''), true);
  assert.equal(isCoding('grill-me', 'Interview the user about a plan.'), false);
});

test('Sync N missing counts each agent\'s gaps', async () => {
  const { missingLinks } = await import('../app/renderer/screens/skills/skills.logic.ts');
  const gap = (missing: string[]) => ({ missing }) as unknown as Parameters<typeof missingLinks>[0][number];
  assert.equal(missingLinks([gap(['notes']), gap([]), gap(['a', 'b'])]), 3);
  assert.equal(missingLinks([]), 0);
});

test('the uses window names the logs it read', () => {
  const src = (label: string) => ({ source: 'codex' as const, label, sessions: 1 });
  assert.equal(usageWindow({ days: 30, sources: [src('Claude Code'), src('Codex')] }), 'last 30 days of Claude Code and Codex logs');
  assert.equal(usageWindow({ days: 30, sources: [src('Claude Code')] }), 'last 30 days of Claude Code logs');
  assert.equal(usageWindow({ days: 30, sources: [] }), 'last 30 days');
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
  assert.equal(compareSetup(0, 'tdd'), 'tdd alone, against no skills · an empty folder, read and search only');
  assert.equal(compareSetup(7, 'tdd'), 'Both sides have your 7 other skills; only tdd differs · an empty folder, read and search only');
});

test('Checked: one predicate for the count and the filter', () => {
  const at = '';
  assert.equal(hasScore({ skill: 'a', last: { right: 0, total: 2, errors: 2, at }, before: null, running: false, edited: false }), false, 'all errors: not checked');
  assert.equal(hasScore({ skill: 'a', last: { right: 1, total: 2, errors: 1, at }, before: null, running: false, edited: false }), true);
  assert.equal(hasScore(undefined), false);
});
