// A "Does it do the job?" result read the same way everywhere: a run without the skill is said as one (the result's
// line, the score over time, Tests › History) and never offers Fix it; "vs last run" and a new baseline compare only
// runs of the same mode, by the one cohort rule the result page and the skill's work test share; the spend-limit note
// only on a run the cap cut short; a grade's name; and why Fix it is off for a skill that isn't yours to edit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentBackend, SessionState } from '../src/engine/agent/backend.ts';
import type { EvalTask, ScorePoint } from '../src/engine/model.ts';
import type { Comparison, EvalsView, RunRow, RunView } from '../src/engine/types.ts';
import { baselineWhy, compareWith, seriesMarks } from '../src/engine/evals/scores.ts';
import { judge } from '../src/engine/evals/graders.ts';
import { doneWhenCriterion, spendStop } from '../src/engine/evals/work.ts';
import { fixOff, fixWanted, gradeLabel, gradeLine, historyRows, setupWords, tryTitle, historyTest, resultSubtitle, scoreChips, vsLastRun } from '../app/renderer/screens/evals/evals.logic.ts';
import { vsLine } from '../app/renderer/ui/work-test.logic.ts';

const point = (run: string, number: number, extra: Partial<ScorePoint> = {}): ScorePoint => ({
  run, number, date: `2026-12-0${number}T00:00:00.000Z`, status: 'complete', suite: { id: 's', version: 1 }, completion: { passed: 2, ran: 3, errored: 0, scheduled: 3 },
  rubric: { score: null, graded: 0, ungraded: 3, unknown: 0, incomplete: false }, passAt3: null, passHat3: null,
  cohort: 's v1 · 3 tasks abc · acp:fake · default model · h1 · code-1+judge-1', verdict: 'fail', why: null, revisions: { skill: 'r1' }, ...extra,
});
const withoutPoint = (run: string, number: number): ScorePoint => point(run, number, { without: true, verdict: null, cohort: `${point('x', 1).cohort} · without the skill` });

test('a run without the skill says so on the result line, in the score over time and in Tests › History', () => {
  const day = (iso: string) => iso.slice(5, 10);
  assert.equal(resultSubtitle({ createdAt: '2026-12-12T00:00:00.000Z', agent: 'Scripted agent', model: null, without: true }, day), 'Does it do the job? · without the skill · 12-12 · Scripted agent');
  assert.equal(resultSubtitle({ createdAt: '2026-12-12T00:00:00.000Z', agent: 'Scripted agent', model: 'opus' }, day), 'Does it do the job? · 12-12 · Scripted agent · opus');
  assert.equal(resultSubtitle({ createdAt: '2026-12-12T00:00:00.000Z', agent: 'Scripted agent', model: 'scripted' }, day), 'Does it do the job? · 12-12 · Scripted agent', 'a model the agent already names is said once');

  const chips = scoreChips({ points: [point('r1', 1), withoutPoint('r2', 2)], gaps: [] }, 'r2', day);
  assert.deepEqual(chips.map((c) => [c.run, c.without, c.baseline]), [['r1', false, false], ['r2', true, false]]);

  const row = (id: string, without: boolean): RunRow => ({
    id, number: 1, suite: 's', version: 1, status: 'complete', partial: false, createdAt: '2026-12-01T00:00:00.000Z',
    counts: { scheduled: 3, completed: 3, passed: 1, failed: 2, infraErrors: 0 }, tasks: { done: 1, of: 3 }, spendUsd: 0.1, agent: 'Scripted agent', model: null, host: 'mac', verdict: null, smoke: false, without,
  });
  const suites: EvalsView['suites'] = [{ id: 's', title: 'grill-me', targetKind: 'skill', version: 1, status: 'approved', approved: null, tasks: 3, skills: ['grill-me'], where: 'This Mac', lastRun: null, updatedAt: null }];
  const rows = historyRows({ runs: [row('a', true), row('b', false)], suites }, [{ skill: 'tdd', last: { right: 5, total: 6, errors: 0, at: '2026-11-01T00:00:00.000Z' }, before: null, running: false, edited: false }]);
  assert.deepEqual(rows.map(historyTest), ['Does the job · without the skill', 'Does the job', 'Uses it']);
});

test('a run without the skill never offers Fix it, even with tasks not done', () => {
  const grid: RunView['grid'] = [{ task: 'a', title: 'a', cells: [{ attempt: 1, outcome: 'fail' }], why: null, more: [] }];
  assert.equal(fixWanted(false, grid), true);
  assert.equal(fixWanted(false, grid, true), false);
});

test('vs last run and a new baseline compare only runs of the same mode', () => {
  const w1 = point('w1', 1);
  const o1 = withoutPoint('o1', 2);
  const w2 = point('w2', 3);
  const o2 = withoutPoint('o2', 4);
  const earlier = (...ps: ScorePoint[]) => ps.map((p) => ({ point: p, trials: [] }));

  const firstWithout = compareWith(o1, [], earlier(w1));
  assert.equal(firstWithout.comparable, false);
  assert.equal(!firstWithout.comparable && firstWithout.first, true, 'the first run without the skill is a first run, not "setup changed"');
  assert.equal(vsLastRun(firstWithout), null);

  const withAgain = compareWith(w2, [], earlier(w1, o1));
  assert.equal(withAgain.comparable && withAgain.with.run, 'w1', 'a run with the skill skips the run without it');
  const withoutAgain = compareWith(o2, [], earlier(w1, o1, w2));
  assert.equal(withoutAgain.comparable && withoutAgain.with.run, 'o1');

  const { gaps } = seriesMarks([w1, o1, w2, o2]);
  assert.deepEqual(gaps, [], 'switching between with and without is never a new baseline');
  const agent = point('w3', 5, { cohort: w1.cohort.replace('acp:fake', 'acp:other') });
  assert.deepEqual(seriesMarks([w1, o1, agent]).gaps.map((g) => g.before), ['w3'], 'a change within one mode still is');
});

test('one cohort rule: the work test and the result page name the same new baseline', () => {
  const cases: [string, string | null][] = [
    ['Not directly comparable: run #3 is a different cohort (suite v2).', 'tasks changed'],
    ['Not directly comparable: run #3 is a different cohort (task set).', 'tasks changed'],
    ['Not directly comparable: run #3 is a different cohort (model a → b).', 'model changed'],
    ['Not directly comparable: run #3 is a different cohort (backend acp:fake → acp:other).', 'agent changed'],
    ['Not directly comparable: run #3 is a different cohort (harness h1 → h2).', 'agent changed'],
    ['Not directly comparable: run #3 is a different cohort (graders a → b).', 'grading changed'],
    ['Not directly comparable: the earlier runs in this cohort are partial (run #5).', 'last run stopped early'],
  ];
  for (const [reason, words] of cases) {
    const c: Comparison = { comparable: false, first: false, reason };
    assert.equal(baselineWhy(c), words, reason);
    assert.equal(vsLine({ vsLast: null, newBaseline: baselineWhy(c) })?.text, vsLastRun(c)?.text, `both say the same: ${reason}`);
  }
  assert.equal(baselineWhy({ comparable: false, first: true, reason: 'no earlier run' }), null);
  assert.equal(baselineWhy(null), null);

  // The agent changed between two runs with the skill: a new baseline naming the agent, never a "vs last run".
  const before = point('w1', 1);
  const after = point('w2', 2, { cohort: before.cohort.replace('acp:fake', 'acp:other') });
  const c = compareWith(after, [], [{ point: before, trials: [] }]);
  assert.equal(c.comparable, false);
  assert.equal(baselineWhy(c), 'agent changed');
  assert.equal(vsLastRun(c)?.text, 'agent changed: new baseline');
});

test('the spend-limit note only on a run the cap cut short', () => {
  assert.deepEqual(spendStop({ spendUsd: 3.2, limitUsd: 3, doneWhen: true, left: 0 }), { stop: false, note: null }, 'every try ran: no note');
  assert.deepEqual(spendStop({ spendUsd: 3, limitUsd: 3, doneWhen: true, left: 2 }), { stop: true, note: 'Stopped at the spend limit of $3: 2 tries not run.' });
  assert.deepEqual(spendStop({ spendUsd: 3, limitUsd: 3, doneWhen: true, left: 1 }).note, 'Stopped at the spend limit of $3: 1 try not run.');
  assert.equal(spendStop({ spendUsd: 3, limitUsd: 3, doneWhen: false, left: 2 }).stop, false, 'a deep check stops only past its limit');
  assert.equal(spendStop({ spendUsd: 3.01, limitUsd: 3, doneWhen: false, left: 2 }).stop, true);
  assert.equal(spendStop({ spendUsd: null, limitUsd: 3, doneWhen: true, left: 2 }).stop, false, 'unknown spend never stops a run');
  assert.equal(spendStop({ spendUsd: 1, limitUsd: 3, doneWhen: true, left: 2 }).stop, false);
});

test('a work test\'s grade reads "Done when", never its id', () => {
  assert.equal(gradeLabel('done-when', {}), 'Done when');
  assert.equal(gradeLabel('clarity', { clarity: 'The fix is clear' }), 'The fix is clear');
  assert.equal(gradeLabel('other', {}), 'other');
});

test('the transcript card says Done once, a try only when there were several, and setup in plain words', () => {
  assert.deepEqual(gradeLine({ criterion: 'done-when', score: 4, why: 'Done: each day gets one goal.' }, {}), { head: 'Done when 4/4', why: 'Each day gets one goal.' });
  assert.deepEqual(gradeLine({ criterion: 'done-when', score: 'unknown', why: '' }, {}), { head: 'Done when: can\'t tell', why: '' });
  assert.deepEqual(gradeLine({ criterion: 'root', score: 1, why: 'Hides the symptom.' }, { root: 'Root cause' }), { head: 'Root cause 1/4', why: 'Hides the symptom.' });
  assert.equal(tryTitle('Plan the launch week', 1, 1), 'Plan the launch week');
  assert.equal(tryTitle('Plan the launch week', 2, 3), 'Plan the launch week · Try 2');
  assert.equal(setupWords('Sandbox ready · 3 steps'), 'Set up · 3 steps');
});

test('Fix it is off, with why, for a skill that isn\'t yours to edit', () => {
  assert.equal(fixOff({ imported: false, readOnly: null }), null);
  assert.match(fixOff({ builtIn: 'claude-code', imported: false, readOnly: null }) ?? '', /built-in/);
  assert.equal(fixOff({ imported: false, readOnly: 'A link to a folder Skiller doesn\'t own.' }), 'A link to a folder Skiller doesn\'t own.');
  assert.match(fixOff({ imported: true, readOnly: null }) ?? '', /GitHub/);
  assert.ok(fixOff(null));
});

test('a cancelled run\'s judge never starts, and one already grading is interrupted, never read as a grade', async () => {
  const idle: SessionState = { status: 'idle', error: null, entries: [], live: null, waiting: [], cost: null, answer: '```skiller-grade\n{"score": 4, "why": "done"}\n```' };
  const calls: string[] = [];
  const stub = (wait: () => Promise<SessionState>): AgentBackend => ({
    id: 'acp', key: 'acp:stub', label: 'Stub', model: null, capabilities: { sandboxable: true, readOnly: true, interrupt: true, cost: true },
    start: async () => { calls.push('start'); return 'j1'; },
    send: async () => {}, interrupt: async () => { calls.push('interrupt'); }, read: async () => idle, wait, answer: async () => {}, close: async () => {},
  });
  const input = { task: { id: 't' } as EvalTask, criterion: doneWhenCriterion('It is done.'), transcript: '', diff: '', cwd: '/tmp', timeoutMs: 1000 };

  const gone = new AbortController();
  gone.abort();
  const before = await judge(stub(async () => idle), { ...input, signal: gone.signal });
  assert.equal(before.score, 'unknown');
  assert.deepEqual(calls, [], 'no judge starts on a cancelled run');

  const during = new AbortController();
  const graded = await judge(stub(async () => { during.abort(); return idle; }), { ...input, signal: during.signal });
  assert.equal(graded.score, 'unknown', 'a judge cut off by Cancel gives no grade');
  assert.deepEqual(calls, ['start', 'interrupt']);

  assert.equal((await judge(stub(async () => idle), input)).score, 4, 'without a cancel it grades');
});
