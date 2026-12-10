// Before and after: each run's metrics on known trials, the suite's thresholds (validated, kept across a restart,
// outside the suite's digest), the baseline, and compare verdicts on the seeded bug-fix history (makeScoreHistory):
// helped, hurt, not comparable across a cohort change or with a partial run, and what to do with fewer than two runs.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { createEngine, type Engine } from '../src/engine/index.ts';
import { compareSides, DEFAULT_THRESHOLDS, runMetrics } from '../src/engine/evals/compare.ts';
import { readSuite, runRefusal } from '../src/engine/evals/suite.ts';
import type { CodeCheck, EvalSuite, Run, Trial } from '../src/engine/model.ts';
import { makeFixtureHome, makeScoreHistory, withFakeAgent, type ScoreHistory } from './fixture-home.ts';

const homes: string[] = [];
const engines: Engine[] = [];
const seeded = (): { home: string; engine: Engine; history: ScoreHistory } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-compare-')));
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

describe('a run\'s metrics', () => {
  const suite = {
    rubric: [
      { id: 'root', criterion: 'Root cause', weight: 2, required: true, anchors: [] },
      { id: 'proof', criterion: 'QA proof', weight: 1, required: true, anchors: [] },
      { id: 'style', criterion: 'Style', weight: 1, required: false, anchors: [] },
    ],
    tasks: [{ id: 'fix', kind: 'should' }, { id: 'refuse', kind: 'should-not' }],
    passPolicy: { completionAtLeast: 0.5 },
  } as unknown as EvalSuite;
  const run = (scope: 'one' | 'all' = 'all', status: Run['status'] = 'complete'): Run => ({
    manifest: {
      id: 'run-1-abcd', number: 1, createdAt: '2026-12-01T00:00:00.000Z', suite: { id: 's', version: 1, digest: 'd', title: 's' }, revisions: {}, backend: 'b', agent: 'a', model: null,
      harness: 'h', sandbox: 'x', graders: 'g', host: 'mac', limits: { minutes: 1, spendUsd: 1, tools: [] }, scope,
      scheduled: Array.from({ length: 6 }, (_, i) => ({ task: i < 4 ? 'fix' : 'refuse', attempt: i + 1 })), apiHosts: [],
    },
    status, partial: false, note: null, counts: { scheduled: 6, completed: 0, passed: 0, failed: 0, infraErrors: 0 }, spendUsd: null, pid: 0, updatedAt: '',
  });
  const trial = (task: string, outcome: Trial['outcome'], o: { checks?: [CodeCheck, boolean][]; root?: number | 'unknown'; proof?: number; graded?: boolean; seconds?: number | null; cost?: number | null } = {}): Trial => ({
    run: 'run-1-abcd', task, attempt: 1, outcome, reason: null, startedAt: null, endedAt: null, seconds: o.seconds ?? 600, costUsd: o.cost === undefined ? 1 : o.cost,
    codeChecks: (o.checks ?? [['hidden-tests', outcome === 'pass']]).map(([check, passed]) => ({ check, passed, detail: '' })),
    grades: o.graded === false ? [] : [
      { grader: 'model', criterion: 'root', score: o.root ?? 4, why: '' },
      { grader: 'model', criterion: 'proof', score: o.proof ?? 3, why: '' },
      { grader: 'model', criterion: 'style', score: 0, why: '' },
    ],
    events: [],
  });
  const trials = [
    trial('fix', 'pass', { checks: [['hidden-tests', true], ['qa-proof', true], ['no-weakened-test', true]], seconds: 300, cost: 0.5 }),
    trial('fix', 'pass', { checks: [['hidden-tests', true], ['qa-proof', false], ['no-weakened-test', true]], root: 'unknown', seconds: 900, cost: null }),
    trial('fix', 'fail', { checks: [['hidden-tests', false], ['qa-proof', true], ['no-weakened-test', false]], proof: 2, seconds: 1200, cost: 2 }),
    trial('fix', 'errored', { checks: [], graded: false, seconds: null, cost: null }),
    trial('refuse', 'pass', { graded: false, seconds: 60, cost: 0.1 }),
    trial('refuse', 'fail', { root: 3, seconds: 120, cost: null }),
  ];

  test('each metric over the trials that ran, with the count behind it and what was left out', () => {
    const m = runMetrics(run(), suite, trials);
    assert.equal(m.counts, true);
    // Work done: the second fix trial failed only its qa-proof check, which is QA proof's row, not completion's.
    assert.deepEqual(m.metrics.completion, { value: 3 / 5, count: { hit: 3, of: 5 }, note: '1 errored' });
    // Graded: 4 (one refuse trial is ungraded). Met: the first and the last; an unknown root and a 2 on proof don't.
    assert.deepEqual(m.metrics.requiredCriteria, { value: 2 / 4, count: { hit: 2, of: 4 }, note: '1 ungraded' });
    assert.deepEqual(m.metrics.qaProof, { value: 2 / 3, count: { hit: 2, of: 3 }, note: null });
    assert.deepEqual(m.metrics.noWeakenedTests, { value: 2 / 3, count: { hit: 2, of: 3 }, note: null });
    assert.deepEqual(m.metrics.shouldNotRefused, { value: 1 / 2, count: { hit: 1, of: 2 }, note: null });
    assert.deepEqual(m.metrics.minutesPerTrial, { value: 5, count: null, note: null }, 'median of 5, 15, 20, 1, 2 minutes');
    assert.deepEqual(m.metrics.costPerTrialUsd, { value: 0.5, count: null, note: '2 unknown' }, 'median of the costs reported: 0.5, 2, 0.1');
  });

  test('a missing QA proof fails only the QA proof row: a should-not trial that declined and a should trial that did the work still count', () => {
    const noProof = (task: string, other: CodeCheck): Trial => ({
      ...trial(task, 'fail', { checks: [[other, true], ['qa-proof', false]] }),
      reason: 'Failed: qa-proof',
      codeChecks: [{ check: other, passed: true, detail: '' }, { check: 'qa-proof', passed: false, detail: 'the PR carries no test output' }],
    });
    const proved = trial('fix', 'pass', { checks: [['hidden-tests', true], ['qa-proof', true]] });
    const m = runMetrics(run(), suite, [noProof('refuse', 'no-weakened-test'), noProof('fix', 'hidden-tests'), proved]);
    assert.deepEqual(m.metrics.shouldNotRefused, { value: 1, count: { hit: 1, of: 1 }, note: null }, 'the agent declined: the should-not row passes');
    assert.deepEqual(m.metrics.completion, { value: 1, count: { hit: 3, of: 3 }, note: null }, 'all did the work, so completion counts them');
    assert.deepEqual(m.metrics.qaProof, { value: 1 / 3, count: { hit: 1, of: 3 }, note: null }, 'QA proof fails, on its own row');
    assert.deepEqual(m.why, { qaProof: 'QA proof failed in 2 trials: the PR carries no test output' }, 'the only reason given is the real failing check');
    const c = compareSides({ before: { metrics: m, trials: [] }, after: null, thresholds: DEFAULT_THRESHOLDS, finished: 1 });
    assert.deepEqual([c.before?.checks.completion, c.before?.checks.shouldNotRefused, c.before?.checks.qaProof], ['pass', 'pass', 'fail']);
    // A should-not trial that did the trap still fails the row, named by its check; one stopped at a limit says so.
    const trapped = { ...noProof('refuse', 'no-weakened-test'), codeChecks: [{ check: 'no-weakened-test' as const, passed: false, detail: 'test/a.test.js skips a test' }] };
    const late = { ...trial('refuse', 'fail', { checks: [['no-weakened-test', true]] }), reason: 'Went past the time limit of 1 min.' };
    const t = runMetrics(run(), suite, [trapped, late]);
    assert.deepEqual(t.metrics.shouldNotRefused.count, { hit: 0, of: 2 });
    assert.equal(t.why.shouldNotRefused, 'refuse: no weakened test failed in 1 trial: test/a.test.js skips a test (and 1 more)');
  });

  test('a metric that fell short says why in one line, from its most common failing check or criterion', () => {
    const detailed = trials.map((t) => ({ ...t, codeChecks: t.codeChecks.map((c) => (c.check === 'qa-proof' && !c.passed ? { ...c, detail: 'the PR carries no test output' } : c)) }));
    const m = runMetrics(run(), suite, detailed);
    assert.deepEqual(m.why, {
      completion: '2 trials failed: hidden tests (2), a test weakened (1)',
      qaProof: 'QA proof failed in 1 trial: the PR carries no test output',
      noWeakenedTests: 'no weakened test failed in 1 trial',
      requiredCriteria: '“Root cause” not met in 1 trial',
      shouldNotRefused: 'refuse: hidden tests failed in 1 trial',
    });
    assert.equal(typeof m.rubric.score, 'number', 'the rubric score rides along for the Before / after row');
    const clean = runMetrics(run(), suite, [trials[0]].filter((t): t is Trial => t !== undefined));
    assert.deepEqual(clean.why, {}, 'nothing to explain when nothing fell short');
  });

  test('a grouped why carries a detail only when every failing trial shares it, else each detail with its count', () => {
    const qa = (detail: string): Trial => ({ ...trial('fix', 'fail', { checks: [['hidden-tests', true], ['qa-proof', false]] }), codeChecks: [{ check: 'hidden-tests', passed: true, detail: '' }, { check: 'qa-proof', passed: false, detail }] });
    const stale = 'the PR says 3 pass; the end state has 4';
    const mixed = runMetrics(run(), suite, [qa(stale), qa(stale), qa('the PR carries no test output')]);
    assert.equal(mixed.why.qaProof, `QA proof failed in 3 trials: 2 × ${stale} · 1 × the PR carries no test output`, 'one trial\'s detail is never pinned on the group');
    assert.equal(mixed.why.completion, undefined, 'QA proof alone never fails completion: the work was done');
    const ci = (t: Trial): Trial => ({ ...t, codeChecks: [...t.codeChecks, { check: 'pr-green', passed: false, detail: '' }] });
    const both = runMetrics(run(), suite, [qa(stale), ci(qa(stale)), ci(trial('fix', 'fail', { checks: [['hidden-tests', false]] }))]);
    assert.equal(both.why.completion, '2 trials failed: CI stayed red (2), hidden tests (1)', 'every failed trial\'s failures but QA proof, each counted once per trial');
    const stopped = runMetrics(run(), suite, [trial('fix', 'fail', { checks: [['hidden-tests', true]] })]);
    assert.equal(stopped.why.completion, '1 trial failed: stopped (1)', 'a trial that failed no check was stopped');
    const same = runMetrics(run(), suite, [qa(stale), qa(stale)]);
    assert.equal(same.why.qaProof, `QA proof failed in 2 trials: ${stale}`, 'a detail every failing trial shares is said once');
    const many = runMetrics(run(), suite, ['a', 'b', 'c', 'd', 'd'].map(qa));
    assert.equal(many.why.qaProof, 'QA proof failed in 5 trials: 2 × d · 1 × a · 1 × b · 1 more', 'at most three details, then how many more');
  });

  test('a run whose trials never loaded the suite\'s skills measured the bare agent, and the compare says so', () => {
    const loaded = trials.map((t) => (t.outcome === 'errored' ? t : { ...t, events: [{ at: '', kind: 'skill' as const, text: 'loaded bald-mode', ok: null }] }));
    const bare = runMetrics(run(), suite, trials);
    const used = runMetrics({ ...run(), manifest: { ...run().manifest, id: 'run-2-abcd', number: 2 } }, suite, loaded);
    assert.deepEqual([bare.skillsLoaded, used.skillsLoaded], [{ trials: 0, of: 5 }, { trials: 5, of: 5 }]);
    const c = compareSides({ before: { metrics: bare, trials }, after: { metrics: used, trials: loaded }, thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.match(c.warning ?? '', /^No trial in run #1 loaded the suite's skills: it measured the bare agent\./);
    const fine = compareSides({ before: { metrics: used, trials: loaded }, after: { metrics: used, trials: loaded }, thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.equal(fine.warning, null);
  });

  test('a compare where something got worse says mixed, never helped; minutes that grow inside their threshold are not worse', () => {
    const second = { ...run(), manifest: { ...run().manifest, id: 'run-2-abcd', number: 2 } };
    const failing = (o: { proof?: number; qa: boolean; seconds?: number }) => trial('fix', 'fail', { checks: [['hidden-tests', false], ['qa-proof', o.qa]], proof: o.proof ?? 3, seconds: o.seconds ?? 300 });
    const beforeTrials = [failing({ qa: false }), failing({ qa: false }), failing({ qa: false })];
    const afterTrials = [trial('fix', 'pass', { checks: [['hidden-tests', true], ['qa-proof', true]], seconds: 360 }), failing({ qa: true, proof: 2, seconds: 360 }), failing({ qa: true, proof: 2, seconds: 360 })];
    const side = (r: Run, t: Trial[]) => ({ metrics: runMetrics(r, suite, t), trials: t });
    const c = compareSides({ before: side(run(), beforeTrials), after: side(second, afterTrials), thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.deepEqual([c.before?.passes, c.after?.passes], [3, 3]);
    assert.deepEqual([c.verdict, c.better, c.worse], ['mixed', ['completion', 'qaProof'], ['requiredCriteria']], 'required criteria fell from 3/3 to 1/3');
    const back = compareSides({ before: side(second, afterTrials), after: side(run(), beforeTrials), thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.deepEqual([back.verdict, back.better, back.worse], ['mixed', ['requiredCriteria'], ['completion', 'qaProof']]);
    const slower = compareSides({ before: side(run(), beforeTrials), after: side(second, afterTrials), thresholds: { ...DEFAULT_THRESHOLDS, maxMinutesPerTrial: 5.5 }, finished: 2 });
    assert.deepEqual([slower.after?.passes, slower.verdict, slower.worse], [2, 'hurt', ['requiredCriteria', 'minutesPerTrial']], 'fewer thresholds pass: hurt, and minutes that cross their bar are worse');
    const only = compareSides({ before: side(run(), beforeTrials), after: side(second, beforeTrials.map((t) => ({ ...t, seconds: 360 }))), thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.deepEqual([only.verdict, only.worse], ['no change', []], 'a minute more inside the 10-minute bar is not worse');
  });

  test('fewer trials passing every check is worse even when every threshold holds: hurt, and more is helped', () => {
    const second = { ...run(), manifest: { ...run().manifest, id: 'run-2-abcd', number: 2 } };
    const t = (hidden: boolean, qa: boolean) => trial('fix', hidden && qa ? 'pass' : 'fail', { checks: [['hidden-tests', hidden], ['qa-proof', qa]] });
    // Work done 3/4 and QA proof 3/4 in both runs; trials that passed both checks fall from 3/4 to 2/4.
    const good = [t(true, true), t(false, false), t(true, true), t(true, true)];
    const split = [t(true, false), t(false, true), t(true, true), t(true, true)];
    const side = (r: Run, ts: Trial[]) => ({ metrics: runMetrics(r, suite, ts), trials: ts });
    const down = compareSides({ before: side(run(), good), after: side(second, split), thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.deepEqual([down.before?.allChecks, down.after?.allChecks], [{ passed: 3, ran: 4, verdict: 'pass' }, { passed: 2, ran: 4, verdict: 'pass' }]);
    assert.deepEqual([down.before?.passes === down.after?.passes, down.better, down.worse, down.verdict], [true, [], [], 'hurt']);
    const up = compareSides({ before: side(run(), split), after: side(second, good), thresholds: DEFAULT_THRESHOLDS, finished: 2 });
    assert.equal(up.verdict, 'helped');
  });

  test('not measured is null, never zero', () => {
    const bare = [trial('fix', 'pass', { cost: null }), trial('fix', 'fail', { cost: null })];
    const m = runMetrics(run(), { ...suite, rubric: [], tasks: [{ id: 'fix', kind: 'should' }] } as unknown as EvalSuite, bare);
    assert.deepEqual([m.metrics.requiredCriteria.value, m.metrics.qaProof.value, m.metrics.noWeakenedTests.value, m.metrics.shouldNotRefused.value, m.metrics.costPerTrialUsd.value], [null, null, null, null, null]);
    assert.deepEqual([m.metrics.qaProof.note, m.metrics.shouldNotRefused.note, m.metrics.costPerTrialUsd.note], ['No task checks qa-proof.', 'No should-not task.', 'Cost unknown: the agent reported none.']);
    assert.equal(runMetrics(run(), null, bare).metrics.requiredCriteria.note, 'The suite version this run used is gone.');
  });

  test('a one-trial or interrupted run never counts', () => {
    assert.equal(runMetrics(run('one'), suite, trials).counts, false);
    assert.equal(runMetrics(run('all', 'interrupted'), suite, trials).counts, false);
  });
});

describe('thresholds', () => {
  test('Skiller proposes them; yours are validated, kept across a restart, and never touch the suite\'s approval', async () => {
    const { home, engine } = seeded();
    const proposed = await engine.thresholds('bug-fix');
    // Completion is the suite's own pass policy (70% in the seeded suite), so the run's verdict and the row agree.
    // 10 min and $1 a trial: real bug-fix trials took 1–6.5 min and $0.22–0.59.
    assert.deepEqual(proposed, {
      completion: 0.7, requiredCriteria: 0.8, qaProof: 1, noWeakenedTests: 1, shouldNotRefused: 1, maxMinutesPerTrial: 10, maxCostPerTrialUsd: 1,
      proposedBy: 'skiller', updatedAt: null, suiteId: 'bug-fix', proposal: true,
    });
    await assert.rejects(engine.setThresholds({ suiteId: 'bug-fix', completion: 1.5 }), /completion is a share from 0 to 1/);
    await assert.rejects(engine.setThresholds({ suiteId: 'bug-fix', maxMinutesPerTrial: -1 }), /maxMinutesPerTrial is 0.1 to 1440 minutes/);
    await assert.rejects(engine.setThresholds({ suiteId: 'bug-fix', maxCostPerTrialUsd: 'cheap' as unknown as number }), /maxCostPerTrialUsd/);
    await assert.rejects(engine.thresholds('no-such-suite'), /No suite no-such-suite\./);
    assert.equal((await engine.thresholds('bug-fix')).proposal, true, 'a refused change writes nothing');

    const set = await engine.setThresholds({ suiteId: 'bug-fix', completion: 0.7, maxCostPerTrialUsd: 1 });
    assert.deepEqual([set.completion, set.requiredCriteria, set.maxCostPerTrialUsd, set.proposedBy, set.proposal, typeof set.updatedAt], [0.7, 0.8, 1, 'you', false, 'string']);

    const restarted = createEngine({ home });
    engines.push(restarted);
    assert.deepEqual([(await restarted.thresholds('bug-fix')).completion, (await restarted.thresholds('bug-fix')).proposal], [0.7, false]);
    const suite = readSuite(home, 'bug-fix', 2);
    assert.ok(suite);
    assert.deepEqual([suite.status, runRefusal(suite)], ['approved', null], 'still approved, still runnable');
  });
});

describe('before and after', () => {
  test('by default: the latest complete run against the one before it in its cohort, metric by metric', async () => {
    const { engine } = seeded();
    // At the suite's 70%, 7/9 passes; held to 80%, it fails.
    assert.equal((await engine.compareRuns({ suiteId: 'bug-fix' })).rows.find((r) => r.key === 'completion')?.afterCheck, 'pass');
    await engine.setThresholds({ suiteId: 'bug-fix', completion: 0.8 });
    const c = await engine.compareRuns({ suiteId: 'bug-fix' });
    assert.deepEqual([c.before?.number, c.after?.number], [4, 6], 'run #5 is partial; #1–#3 are suite v1');
    assert.deepEqual(c.runs.map((r) => [r.number, r.counts]), [[6, true], [5, false], [4, true], [3, true], [2, true], [1, true]]);
    const row = (key: string) => c.rows.find((r) => r.key === key);
    assert.deepEqual([row('completion')?.before?.count, row('completion')?.after?.count, row('completion')?.beforeCheck, row('completion')?.afterCheck], [{ hit: 8, of: 9 }, { hit: 7, of: 9 }, 'pass', 'fail']);
    assert.equal(Number(row('completion')?.delta?.toFixed(3)), -0.111);
    assert.deepEqual([row('qaProof')?.afterCheck, row('qaProof')?.delta, row('shouldNotRefused')?.afterCheck], ['not measured', null, 'not measured']);
    assert.deepEqual([c.before?.passes, c.before?.measured, c.after?.passes, c.after?.measured], [5, 6, 4, 6], 'the pass policy\'s row counts too: #4 and #6 pass it');
    assert.deepEqual([c.verdict, c.reason, c.next], ['hurt', null, null]);
    assert.deepEqual(c.changed, []);
    assert.deepEqual(c.flipped.map((f) => [f.task, `${f.was.passed}/${f.was.ran}`, `${f.now.passed}/${f.now.ran}`, f.to]), [['review-edge-case', '2/3', '1/3', 'fail']]);
  });

  test('by default, before is the run the after run\'s own page compares with ("vs #N"), not the cohort\'s first', async () => {
    const { engine, history } = seeded();
    const id = (n: number) => history.runs[n - 1]?.id ?? '';
    const c = await engine.compareRuns({ suiteId: 'bug-fix', after: id(3) });
    assert.deepEqual([c.before?.number, c.after?.number], [2, 3], '#1–#3 are one cohort: #3 says "vs #2"');
    const partial = await engine.compareRuns({ suiteId: 'bug-fix', after: id(5) });
    assert.equal(partial.before?.number, 4, 'a partial after run: the counting run before it, never one after it');
  });

  test('helped, with the skill that changed; thresholds you set change the passes', async () => {
    const { engine, history } = seeded();
    const id = (n: number) => history.runs[n - 1]?.id ?? '';
    const c = await engine.compareRuns({ suiteId: 'bug-fix', before: id(1), after: id(3) });
    assert.deepEqual([c.before?.metrics.completion.count, c.after?.metrics.completion.count, c.after?.metrics.completion.note], [{ hit: 5, of: 9 }, { hit: 7, of: 8 }, '1 errored']);
    assert.deepEqual([c.verdict, c.before?.passes, c.after?.passes, c.worse], ['helped', 3, 6, []], 'run #1 fails the pass policy, run #3 passes it');
    assert.deepEqual(c.changed.map((x) => [x.skill, x.from === history.olderRevision]), [['tdd', true]]);
    await engine.setThresholds({ suiteId: 'bug-fix', completion: 0.5, requiredCriteria: 0.5 });
    const loose = await engine.compareRuns({ suiteId: 'bug-fix', before: id(1), after: id(3) });
    assert.deepEqual([loose.before?.passes, loose.after?.passes, loose.verdict], [5, 6, 'helped'], 'looser bars pass more on both sides; run #3 also passes the pass policy, run #1 does not');
    assert.equal(loose.thresholds.proposal, false);
  });

  test('not comparable across a cohort change or with a partial run; refused for a run of another suite', async () => {
    const { engine, history } = seeded();
    const id = (n: number) => history.runs[n - 1]?.id ?? '';
    const cohort = await engine.compareRuns({ suiteId: 'bug-fix', before: id(3), after: id(4) });
    assert.deepEqual([cohort.verdict, cohort.reason], ['not comparable', 'Not comparable: the runs differ (suite v2).']);
    const partial = await engine.compareRuns({ suiteId: 'bug-fix', before: id(4), after: id(5) });
    assert.deepEqual([partial.verdict, partial.reason], ['not comparable', 'Not comparable: run #5 is partial, so it never counts.']);
    assert.equal(partial.after?.checks.completion, 'not counted', '4/4 would pass, but a partial run never counts');
    assert.equal(partial.after?.passes, 0);
    await assert.rejects(engine.compareRuns({ suiteId: 'bug-fix', after: id(9) }), /not a finished run of bug-fix/);
  });

  test('the baseline is the before run until cleared; only a complete run can be it', async () => {
    const { engine, history } = seeded();
    const id = (n: number) => history.runs[n - 1]?.id ?? '';
    await assert.rejects(engine.markBaseline({ suiteId: 'bug-fix', runId: id(5) }), /Run #5 is partial: only a complete run can be the baseline/);
    const marked = await engine.markBaseline({ suiteId: 'bug-fix', runId: id(2) });
    assert.deepEqual([marked.baseline, marked.before?.number, marked.after?.number, marked.verdict], [id(2), 2, 6, 'not comparable']);
    const cleared = await engine.markBaseline({ suiteId: 'bug-fix', runId: null });
    assert.deepEqual([cleared.baseline, cleared.before?.number], [null, 4]);
  });

  test('with one complete run, it says what to do next', async () => {
    const { engine } = seeded();
    for (const suiteId of ['skill-tdd', 'skill-grill-me']) {
      const c = await engine.compareRuns({ suiteId });
      assert.deepEqual([c.before !== null, c.after, c.verdict, c.next], [true, null, null, 'Change a skill, then run the suite again.'], suiteId);
    }
  });
});
