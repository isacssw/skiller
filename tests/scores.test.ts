// Runs and the score over time on a fixture home seeded with runs whose outcomes are known (makeScoreHistory):
// exact completion and rubric per run, errored trials apart, incomplete and partial runs never passing, pass@3 and
// pass^3, the cohort gap and the revision tick, compare with the previous comparable run, evidence per skill (and
// stale after a save), Agree / Disagree kept beside the original grade across a restart, and growing the suite.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createEngine, type Engine } from '../src/engine/index.ts';
import { compareWith, scorePoint } from '../src/engine/evals/scores.ts';
import { readSuite, runRefusal } from '../src/engine/evals/suite.ts';
import type { EvalSuite, Run, Trial } from '../src/engine/model.ts';
import type { ScoreView } from '../src/engine/types.ts';
import { makeFixtureHome, makeScoreHistory, withFakeAgent, type ScoreHistory } from './fixture-home.ts';

const BUG_FIX = { kind: 'workflow' as const, id: 'bald-mode/playbooks/bug-fix.md' };
const homes: string[] = [];
const engines: Engine[] = [];
const seeded = (): { home: string; engine: Engine; history: ScoreHistory } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-scores-')));
  homes.push(home);
  makeFixtureHome(home);
  withFakeAgent(home);
  const history = makeScoreHistory(home);
  const engine = createEngine({ home });
  engines.push(engine);
  return { home, engine, history };
};
after(async () => {
  for (const e of engines) await e.close();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

describe('the score over time of bug-fix', () => {
  let engine: Engine;
  let history: ScoreHistory;
  let view: ScoreView;
  let home: string;
  before(async () => { ({ engine, history, home } = seeded()); view = await engine.scores(BUG_FIX); });

  test('the seeded approved suites match their approval, so Re-run can run them', () => {
    for (const [id, v] of [['bug-fix', 2], ['skill-grill-me', 1], ['skill-tdd', 1]] as const) {
      const suite = readSuite(home, id, v);
      assert.ok(suite);
      assert.equal(runRefusal(suite), null, `${id} v${v}`);
    }
  });

  test('each run shows exact completion, errored apart, and the rubric with its counts', () => {
    const rows = view.points.map((p) => [p.number, p.status, `${p.completion.passed}/${p.completion.ran}`, p.completion.errored, p.rubric.score, p.rubric.graded, p.rubric.unknown, p.rubric.incomplete, p.verdict]);
    assert.deepEqual(rows, [
      [1, 'complete', '5/9', 0, 66, 9, 0, false, 'fail'],
      [2, 'complete', '7/9', 0, 78, 9, 0, false, 'pass'],
      // One errored trial: not a failure, not dropped. One non-required grade unknown: counted, not incomplete.
      [3, 'complete', '7/8', 1, 84, 7, 1, false, 'pass'],
      // 8/9 meets the policy, but a required criterion is unknown: incomplete, so no pass.
      [4, 'complete', '8/9', 0, 88, 8, 1, true, null],
      // Cancelled after 4 trials, all passing: partial, never a pass.
      [5, 'partial', '4/4', 0, 90, 4, 0, false, null],
      [6, 'complete', '7/9', 0, 78, 9, 0, false, 'pass'],
    ]);
  });

  test('pass@3 and pass^3 per run', () => {
    assert.deepEqual(view.points.map((p) => [p.passAt3, Number(p.passHat3?.toFixed(3))]), [[1, 0.333], [1, 0.667], [1, 0.5], [1, 0.667], [1, 1], [1, 0.667]]);
  });

  test('a gap where the cohort changes (suite v2) and a tick where tdd changed revision', () => {
    assert.deepEqual(view.gaps, [{ before: history.runs[3]?.id, label: 'suite v2' }]);
    assert.deepEqual(view.ticks.map((t) => [t.run, t.skill, t.from]), [[history.runs[2]?.id, 'tdd', history.olderRevision]]);
    assert.deepEqual(view.suite && [view.suite.version, view.suite.approved, view.suite.trials], [2, 2, 9]);
    assert.equal(view.points.every((p) => p.cohort.includes('acp:fake · scripted')), true, 'the seeded runs share the scripted agent\'s cohort');
  });

  test('compare: only with the previous complete run of the same cohort', async () => {
    const run = async (n: number) => engine.run(history.runs[n - 1]?.id ?? '');
    const two = (await run(2)).compare;
    assert.ok(two?.comparable);
    assert.equal(two.with.number, 1);
    assert.deepEqual(two.flipped.map((f) => [f.task, `${f.was.passed}/${f.was.ran}`, `${f.now.passed}/${f.now.ran}`, f.to]), [['ci-lint-recover', '1/3', '3/3', 'pass']]);
    const three = (await run(3)).compare;
    assert.ok(three?.comparable);
    assert.deepEqual(three.changed.map((c) => c.skill), ['tdd']);
    const four = (await run(4)).compare;
    assert.deepEqual(four, { comparable: false, first: false, reason: 'Not directly comparable: run #3 is a different cohort (suite v2).' });
    const six = (await run(6)).compare;
    assert.ok(six?.comparable);
    assert.equal(six.with.number, 4, 'skips the partial run #5');
    assert.deepEqual(six.flipped.map((f) => [f.task, f.to]), [['review-edge-case', 'fail']]);
  });

  test('a run names its workflow, and each failed task says why in one line', async () => {
    const one = await engine.run(history.runs[0]?.id ?? '');
    assert.deepEqual(one.target, BUG_FIX);
    assert.deepEqual(one.grid.map((r) => [r.task, r.why]), [
      ['off-by-one', null],
      ['ci-lint-recover', { kind: 'check', check: 'hidden-tests', detail: '1 pass, 1 fail' }],
      ['review-edge-case', { kind: 'check', check: 'hidden-tests', detail: '1 pass, 1 fail' }],
    ]);
  });

  test('Eval Studio estimates a trial from the suite\'s latest run that ran trials', async () => {
    const studio = await engine.studio('bug-fix');
    assert.deepEqual(studio.perTrial, { seconds: 40, usd: 0.05, from: 'run' });
  });
});

describe('evidence', () => {
  test('per skill against each suite\'s pass policy; errored runs need you, never fail; a save makes it stale', async () => {
    const { engine } = seeded();
    const state = async () => Object.fromEntries((await engine.evidence()).map((e) => [e.skill, [e.state, ...e.suites.map((s) => `${s.suiteId}:${s.state}`)]]));
    assert.deepEqual(await state(), {
      'bald-mode': ['pass', 'bug-fix:pass'], architect: ['pass', 'bug-fix:pass'], deslop: ['pass', 'bug-fix:pass'],
      tdd: ['pass', 'bug-fix:pass', 'skill-tdd:pass'], 'grill-me': ['fail', 'skill-grill-me:fail'],
      orphan: ['untested'], 'principle-laziness-protocol': ['untested'], handoff: ['untested'],
    });
    const o = await engine.overview();
    assert.deepEqual(o.evidence, { tested: 5, pass: 4, fail: 1, stale: 0, untested: 3, suites: 3, models: ['Scripted agent · scripted'] });
    assert.deepEqual(o.needsYou.rows.map((r) => [r.kind, 'skill' in r ? r.skill : r.count]), [['failing', 'grill-me'], ['errored', 'grill-me'], ['clash', 'handoff'], ['untested', 3]]);
    assert.match(o.needsYou.rows[0]?.text ?? '', /^failed · 1\/3 trials passed · \d+[hd] ago$/);
    assert.equal(o.needsYou.rows[1]?.text, 'run #8 errored · not a failure');
    const strip = o.workflows[0];
    assert.deepEqual(strip && [strip.title, strip.latest?.number, strip.spark.length, strip.spark.filter((s) => s.partial).length, strip.stale], ['bug-fix', 6, 6, 1, false]);

    const plan = await engine.planSave({ name: 'deslop', content: '---\nname: deslop\ndescription: "Remove slop, now stricter."\n---\n\n# deslop\n\nStricter.\n' });
    assert.equal((await engine.applyPlan(plan.id)).failed, 0);
    await engine.scan();
    const after = await state();
    assert.deepEqual(after.deslop, ['stale', 'bug-fix:stale'], 'tested on an older revision');
    assert.deepEqual(after.architect, ['pass', 'bug-fix:pass']);
    const o2 = await engine.overview();
    assert.deepEqual([o2.evidence.pass, o2.evidence.stale], [3, 1]);
    assert.equal(o2.workflows[0]?.stale, true, 'the workflows strip says a skill changed since the last run');
  });
});

describe('Agree / Disagree', () => {
  test('is kept beside the original grade, which never changes, across a restart', async () => {
    const { home, engine, history } = seeded();
    const runId = history.runs[0]?.id ?? '';
    const file = join(home, '.skiller/evals/runs', runId, 'trials/ci-lint-recover--1.json');
    const original = readFileSync(file, 'utf8');
    const t = await engine.reviewGrade({ runId, task: 'ci-lint-recover', attempt: 1, criterion: 'root-cause', verdict: 'disagree', note: 'It named the root cause; 1 is too low.' });
    assert.deepEqual(t.reviews.map((r) => [r.criterion, r.verdict, r.note]), [['root-cause', 'disagree', 'It named the root cause; 1 is too low.']]);
    assert.deepEqual(t.grades.find((g) => g.criterion === 'root-cause'), { grader: 'model', criterion: 'root-cause', score: 1, why: 'The fix hides the symptom.' });
    await engine.reviewGrade({ runId, task: 'ci-lint-recover', attempt: 1, criterion: 'pr-hygiene', verdict: 'agree', note: '' });
    assert.equal(readFileSync(file, 'utf8'), original, 'the trial file is untouched');
    await assert.rejects(engine.reviewGrade({ runId, task: 'ci-lint-recover', attempt: 1, criterion: 'nope', verdict: 'agree', note: '' }), /no model grade/);

    const restarted = createEngine({ home });
    engines.push(restarted);
    const again = await restarted.trial({ runId, task: 'ci-lint-recover', attempt: 1 });
    assert.deepEqual(again.reviews.map((r) => `${r.criterion} ${r.verdict}`).sort((a, b) => a.localeCompare(b)), ['pr-hygiene agree', 'root-cause disagree']);
    assert.equal(again.grades.find((g) => g.criterion === 'root-cause')?.score, 1);
  });
});

describe('growing the suite from results', () => {
  test('Validate, Move to regression (only when it passes reliably) and Add failure as task make a draft', async () => {
    const { engine, history } = seeded();
    await assert.rejects(engine.markTask({ suiteId: 'bug-fix', task: 'off-by-one', action: 'regression' }), /Validate off-by-one/);
    const validated = await engine.markTask({ suiteId: 'bug-fix', task: 'off-by-one', action: 'validate' });
    assert.deepEqual([validated.suite?.version, validated.suite?.status, validated.suite?.tasks.find((t) => t.id === 'off-by-one')?.validated], [3, 'draft', true]);
    const moved = await engine.markTask({ suiteId: 'bug-fix', task: 'off-by-one', action: 'regression' });
    assert.deepEqual([moved.suite?.version, moved.suite?.tasks.find((t) => t.id === 'off-by-one')?.class], [3, 'regression'], 'a draft changes in place');
    await engine.markTask({ suiteId: 'bug-fix', task: 'review-edge-case', action: 'validate' });
    await assert.rejects(engine.markTask({ suiteId: 'bug-fix', task: 'review-edge-case', action: 'regression' }), /doesn't pass reliably yet: 1 of 3 trials passed in its last complete run\./);

    const runId = history.runs[5]?.id ?? '';
    const grown = await engine.addFailureAsTask({ runId, task: 'review-edge-case', attempt: 1 });
    const added = grown.suite?.tasks.at(-1);
    assert.deepEqual(added && [added.id, added.origin, added.class, added.validated], ['review-edge-case-run-6-1', 'from-failure', 'capability', false]);
    assert.match(added?.expected ?? '', /Run #6 trial 1 failed here: Failed: hidden-tests/);
    await assert.rejects(engine.addFailureAsTask({ runId, task: 'off-by-one', attempt: 1 }), /Only a failed trial/);
  });
});

describe('score rules', () => {
  const suite = { rubric: [{ id: 'a', criterion: 'A', weight: 1, required: true, anchors: [] }], passPolicy: { completionAtLeast: 0.5 } } as unknown as EvalSuite;
  const runOf = (status: Run['status'], scheduled: number, scope: 'one' | 'all' = 'all'): Run => ({
    manifest: {
      id: 'run-1-abcd', number: 1, createdAt: '2026-12-01T00:00:00.000Z', suite: { id: 's', version: 1, digest: 'd', title: 's' }, revisions: {}, backend: 'b', agent: 'a', model: null,
      harness: 'h', sandbox: 'x', graders: 'g', host: 'mac', limits: { minutes: 1, spendUsd: 1, tools: [] }, scope, scheduled: Array.from({ length: scheduled }, (_, i) => ({ task: 't', attempt: i + 1 })), apiHosts: [],
    },
    status, partial: status === 'interrupted', note: null, counts: { scheduled, completed: 0, passed: 0, failed: 0, infraErrors: 0 }, spendUsd: null, pid: 0, updatedAt: '',
  });
  const trial = (outcome: Trial['outcome'], score: number | 'unknown' | null = 4): Trial => ({
    run: 'r', task: 't', attempt: 1, outcome, reason: null, startedAt: null, endedAt: null, seconds: null, costUsd: null,
    codeChecks: [{ check: 'hidden-tests', passed: outcome === 'pass', detail: '' }], grades: score === null ? [] : [{ grader: 'model', criterion: 'a', score, why: '' }], events: [],
  });

  test('errored trials are counted apart, never as failures', () => {
    const p = scorePoint(runOf('complete', 3), suite, [trial('pass'), trial('errored', null), trial('fail', 0)]);
    assert.deepEqual(p.completion, { passed: 1, ran: 2, errored: 1, scheduled: 3 });
    assert.equal(p.verdict, 'pass');
  });
  test('too many errored trials to judge, a one-trial run and an all-errored run give no verdict', () => {
    assert.equal(scorePoint(runOf('complete', 3), suite, [trial('pass'), trial('errored', null), trial('errored', null)]).verdict, null);
    const smoke = scorePoint(runOf('complete', 1, 'one'), suite, [trial('pass')]);
    assert.deepEqual([smoke.verdict, smoke.smoke], [null, true], 'a one-trial run is a smoke test');
    const errored = scorePoint(runOf('errored', 2), suite, [trial('errored', null), trial('errored', null)]);
    assert.deepEqual([errored.status, errored.verdict], ['errored', null]);
  });
  test('a run never compares with a one-trial smoke test before it', () => {
    const full = { ...runOf('complete', 3), manifest: { ...runOf('complete', 3).manifest, id: 'run-1-full', number: 1, createdAt: '2026-12-01T00:00:00.000Z' } };
    const smoke = { ...runOf('complete', 1, 'one'), manifest: { ...runOf('complete', 1, 'one').manifest, id: 'run-2-smok', number: 2, createdAt: '2026-12-02T00:00:00.000Z' } };
    const now = { ...runOf('complete', 3), manifest: { ...runOf('complete', 3).manifest, id: 'run-3-now', number: 3, createdAt: '2026-12-03T00:00:00.000Z' } };
    const at = (r: Run, t: Trial[]) => ({ point: scorePoint(r, suite, t), trials: t });
    const c = compareWith(scorePoint(now, suite, [trial('pass')]), [trial('pass')], [at(full, [trial('pass')]), at(smoke, [trial('pass')])]);
    assert.deepEqual(c.comparable ? c.with.number : c.reason, 1, 'vs #1, not the smoke test #2');
  });
  test('incomplete never claims a pass, but a fail is still a fail', () => {
    assert.equal(scorePoint(runOf('complete', 2), suite, [trial('pass', 'unknown'), trial('pass')]).verdict, null);
    assert.equal(scorePoint(runOf('complete', 2), suite, [trial('fail', 'unknown'), trial('fail', 0)]).verdict, 'fail');
  });
  test('ungraded trials are counted, and do not make the score up', () => {
    const p = scorePoint(runOf('complete', 2), suite, [trial('pass', null), trial('pass', 2)]);
    assert.deepEqual(p.rubric, { score: 50, graded: 1, ungraded: 1, unknown: 0, incomplete: false });
  });
});
