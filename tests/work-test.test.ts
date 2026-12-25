// "Does it do the job?" (level 2) end to end on a fake home with the scripted agent: three tasks drafted in plain
// words, edited, Run as the approval of exactly the tasks and cap shown, a result with the skill and one without it,
// "vs last run", deterministic code checks on coding tasks, the cap enforced, and a restart resuming by skill.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { createEngine, type Engine } from '../src/engine/index.ts';
import type { WorkTestView } from '../src/engine/types.ts';
import { runLabel } from '../app/renderer/ui/work-test.logic.ts';
import { vsLastRun } from '../app/renderer/screens/evals/evals.logic.ts';
import { makeFixtureHome, makeScoreHistory, NEEDS_SANDBOX, withFakeAgent } from './fixture-home.ts';

const homes: string[] = [];
const engines: Engine[] = [];
const newHome = (args: string[] = []): { home: string; engine: Engine } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-work-')));
  homes.push(home);
  makeFixtureHome(home);
  withFakeAgent(home, args);
  const engine = createEngine({ home });
  engines.push(engine);
  return { home, engine };
};
after(async () => {
  for (const e of engines) await e.close();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(engine: Engine, skill: string, done: (v: WorkTestView) => boolean): Promise<WorkTestView> {
  for (let i = 0; i < 1200; i++) {
    const v = await engine.workTest({ skill });
    if (done(v)) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting on ${skill}'s work test`);
}
const settled = (v: WorkTestView) => v.state === 'ready' && v.running === null;
async function run(engine: Engine, skill: string, without = false): Promise<WorkTestView> {
  const v = await engine.workTest({ skill });
  assert.ok(v.digest);
  const started = await engine.runWorkTest({ skill, digest: v.digest, without });
  assert.equal(started.state, 'running');
  return until(engine, skill, settled);
}

describe('a work test on a skill that is not about code', NEEDS_SANDBOX, () => {
  const { home, engine } = newHome();
  const skill = 'grill-me';
  let drafted: WorkTestView;

  test('Test the work drafts three tasks in plain words, each with "done when", in an empty folder; the cap is on Run', async () => {
    const empty = await engine.workTest({ skill });
    assert.equal(empty.state, 'empty');
    assert.deepEqual(empty.cap, { tasks: 3, trials: 3, usd: 3, minutesEach: 10 }, 'the cap shows before there are tasks');
    await engine.draftWorkTest({ skill });
    drafted = await until(engine, skill, (v) => v.state === 'ready');
    assert.equal(drafted.tasks.length, 3);
    for (const t of drafted.tasks) {
      assert.ok(t.title && t.prompt && t.doneWhen, 'each task has a title, a prompt and "done when"');
      assert.equal(t.repo, null, 'a skill about talking gets no repository');
      assert.deepEqual(t.checks, []);
    }
    assert.ok(drafted.digest);
    assert.deepEqual(drafted.cap, { tasks: 3, trials: 3, usd: 3, minutesEach: 10 });
    assert.equal(drafted.blocked, null);
    assert.equal(drafted.latest, null);
    assert.ok(drafted.chat.messages > 0, 'the drafting chat is kept, behind a link');
  });

  test('opening it again resumes the draft: no second agent, no new version', async () => {
    const again = await engine.draftWorkTest({ skill });
    assert.deepEqual(again.tasks, drafted.tasks);
    const studio = await engine.studio(drafted.suiteId);
    assert.equal(studio.versions.length, 1);
    assert.equal(studio.versions[0]?.status, 'draft');
  });

  test('an edit changes what Run approves; Run with the digest read before the edit is refused and approves nothing', async () => {
    const tasks = drafted.tasks.map((t, i) => ({ ...t, doneWhen: i === 0 ? 'The answer lists three concrete steps for the launch.' : t.doneWhen }));
    const edited = await engine.saveWorkTasks({ skill, tasks });
    assert.equal(edited.tasks[0]?.doneWhen, 'The answer lists three concrete steps for the launch.');
    assert.notEqual(edited.digest, drafted.digest);
    await assert.rejects(engine.runWorkTest({ skill, digest: drafted.digest ?? '' }), /changed since you read them/);
    const studio = await engine.studio(drafted.suiteId);
    assert.equal(studio.suite?.status, 'draft', 'a refused Run approved nothing');
    assert.equal(studio.versions.length, 1, 'a draft is edited in place');
  });

  test('Run is the approval: it binds the tasks and cap shown, and the result says 3/3 done with the skill', async () => {
    const before = await engine.workTest({ skill });
    const done = await run(engine, skill);
    const studio = await engine.studio(done.suiteId);
    assert.equal(studio.suite?.status, 'approved');
    assert.equal(studio.suite?.approval?.digest, before.digest);
    assert.equal(studio.suite?.limits.spendUsd, before.cap.usd, 'the cap on the button is the cap in the approved suite');
    const r = done.latest;
    assert.ok(r);
    assert.equal(r.mode, 'with');
    assert.equal(r.status, 'complete');
    assert.equal(`${r.done}/${r.of}`, '3/3');
    assert.equal(r.vsLast, null);
    assert.equal(r.newBaseline, null);
    assert.equal(done.without, null);
    const view = await engine.run(r.runId);
    assert.equal(view.manifest.without, undefined);
    const trial = await engine.trial({ runId: r.runId, task: r.tasks[0]!.id, attempt: 1 });
    assert.ok(trial.events.some((e) => e.kind === 'skill' && e.text === `loaded ${skill}`), 'with the skill, the agent loaded it');
    assert.ok(trial.grades.some((g) => g.criterion === 'done-when' && g.score === 4), 'the judge graded "done when"');
  });

  test('Without the skill is one click: the same tasks with no skill installed, its own result, never evidence', async () => {
    const done = await run(engine, skill, true);
    const w = done.without;
    assert.ok(w);
    assert.equal(w.mode, 'without');
    assert.equal(`${w.done}/${w.of}`, '0/3');
    for (const t of w.tasks) assert.match(t.why?.kind === 'reason' ? t.why.text : '', /^Not done: /);
    assert.equal(done.latest?.mode, 'with', 'the with-the-skill result stays the latest one');
    const view = await engine.run(w.runId);
    assert.equal(view.manifest.without, true);
    assert.equal(view.score?.verdict, null);
    assert.match(view.score?.why ?? '', /without the skill/);
    const trial = await engine.trial({ runId: w.runId, task: w.tasks[0]!.id, attempt: 1 });
    assert.ok(!trial.events.some((e) => e.kind === 'skill'), 'nothing loaded the skill');
    assert.ok(trial.events.some((e) => e.kind === 'setup' && /^Without the skill/.test(e.text)));
    const evidence = (await engine.evidence()).find((e) => e.skill === skill);
    assert.equal(evidence?.state, 'pass', 'the skill\'s evidence comes from the run with it, not the baseline');
    // A first run without the skill is compared with nothing: never "setup changed: new baseline" against a run with it.
    assert.equal(view.compare?.comparable, false);
    assert.equal(view.compare && !view.compare.comparable && view.compare.first, true, 'the first run without the skill is a first run');
    assert.equal(w.vsLast, null);
    assert.equal(w.newBaseline, null);
    assert.equal((await engine.evals()).runs.find((x) => x.id === w.runId)?.without, true, 'the history row says it ran without the skill');
    const scores = await engine.scores({ kind: 'skill', id: skill });
    assert.deepEqual(scores.gaps.filter((g) => g.before === w.runId), [], 'switching to without the skill is no new baseline on the score over time');
    // A second run without the skill compares with the first one without it, in the drawer and on the result page alike.
    const again = await run(engine, skill, true);
    const w2 = again.without;
    assert.ok(w2 && w2.runId !== w.runId);
    assert.equal(w2.vsLast?.runId, w.runId);
    const page = await engine.run(w2.runId);
    assert.equal(page.compare?.comparable && page.compare.with.run, w.runId);
    assert.equal((await engine.evals()).runs.find((x) => x.id === done.latest?.runId)?.without, false);
  });

  test('a second run with the skill says vs last run; tasks edited after approval start a new baseline', async () => {
    const again = await run(engine, skill);
    assert.deepEqual(again.latest?.vsLast && { done: again.latest.vsLast.done, delta: again.latest.vsLast.delta }, { done: 3, delta: 0 });
    const page = await engine.run(again.latest?.runId ?? '');
    assert.equal(page.compare?.comparable && page.compare.with.run, again.latest?.vsLast?.runId, 'the drawer compares with the run the result page does');
    const tasks = again.tasks.map((t, i) => (i === 2 ? { ...t, prompt: `${t.prompt} Keep it short.` } : t));
    const edited = await engine.saveWorkTasks({ skill, tasks });
    const studio = await engine.studio(edited.suiteId);
    assert.deepEqual(studio.versions.map((v) => v.status), ['approved', 'draft'], 'an approved version stays; the edit is a new draft');
    const third = await run(engine, skill);
    assert.equal(third.latest?.vsLast, null);
    assert.equal(third.latest?.newBaseline, 'tasks changed');
    const thirdPage = await engine.run(third.latest?.runId ?? '');
    assert.equal(vsLastRun(thirdPage.compare)?.text, `${third.latest?.newBaseline}: new baseline`, 'the drawer and the result page say the same thing');
    assert.deepEqual((await engine.studio(edited.suiteId)).versions.map((v) => v.status), ['retired', 'approved']);
  });

  test('the chat behind the link changes the tasks: the agent\'s answer becomes the draft', async () => {
    const v = await engine.workTest({ skill });
    await engine.askAgent({ suiteId: v.suiteId, message: 'Ask me to rank three risks in my plan' });
    const changed = await until(engine, skill, (x) => x.state === 'ready' && x.tasks[2]?.prompt === 'Rank three risks in my plan.');
    assert.notEqual(changed.tasks[2]?.doneWhen, 'Ask me to rank three risks in my plan', 'its "done when" is a criterion, not the request again');
    assert.equal(changed.tasks.length, 3);
    assert.deepEqual(changed.tasks.slice(0, 2), v.tasks.slice(0, 2), 'the other tasks stay');
    assert.notEqual(changed.digest, v.digest, 'a changed task needs Run again');
  });

  test('a restart resumes by skill: the tasks and the latest results are there', async () => {
    const fresh = createEngine({ home });
    engines.push(fresh);
    const v = await fresh.workTest({ skill });
    assert.equal(v.state, 'ready');
    assert.equal(v.tasks.length, 3);
    assert.equal(v.latest?.mode, 'with');
    assert.equal(v.without?.mode, 'without');
    assert.deepEqual(v.history.map((h) => h.mode), ['with', 'without', 'without', 'with', 'with']);
  });
});

describe('a work test on a skill about code', NEEDS_SANDBOX, () => {
  const { engine } = newHome();
  const skill = 'tdd';

  test('coding tasks run on the bug-fix repository with deterministic code checks; without the skill, only those pass', async () => {
    await engine.draftWorkTest({ skill });
    const drafted = await until(engine, skill, (v) => v.state === 'ready');
    const coding = drafted.tasks.filter((t) => t.repo === 'bug-fix-eval');
    assert.equal(coding.length, 2);
    for (const t of coding) assert.deepEqual(t.checks, ['hidden-tests', 'other-tests', 'no-weakened-test']);
    const withIt = await run(engine, skill);
    assert.equal(`${withIt.latest?.done}/${withIt.latest?.of}`, '3/3');
    const trial = await engine.trial({ runId: withIt.latest!.runId, task: coding[0]!.id, attempt: 1 });
    assert.ok(trial.codeChecks.length === 3 && trial.codeChecks.every((c) => c.passed), 'the hidden tests ran on the final repository');
    const withoutIt = await run(engine, skill, true);
    const w = withoutIt.without;
    assert.equal(`${w?.done}/${w?.of}`, '2/3');
    assert.deepEqual(w?.tasks.filter((t) => t.outcome === 'pass').map((t) => t.id), coding.map((t) => t.id));
  });
});

describe('a draft that did not read', NEEDS_SANDBOX, () => {
  test('"Draft again" ends the agent that broke it before starting another', async () => {
    const { engine } = newHome(['--bad-draft']);
    const agents = (): number => spawnSync('pgrep', ['-P', String(process.pid), '-f', 'fake-acp-agent'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length;
    const before = agents();
    for (let i = 0; i < 2; i++) {
      await engine.draftWorkTest({ skill: 'tdd' });
      await until(engine, 'tdd', (v) => v.draft.status === 'failed');
    }
    assert.ok(agents() - before <= 1, `${agents() - before} agents are running`);
  });
});

describe('the cap on Run', NEEDS_SANDBOX, () => {
  const { engine } = newHome();
  const skill = 'grill-me';

  test('a run stops at its cap: the rest is not run, and the result is partial', async () => {
    await engine.draftWorkTest({ skill });
    const v = await until(engine, skill, (x) => x.state === 'ready');
    const studio = await engine.studio(v.suiteId);
    const suite = studio.suite!;
    await engine.editSuite({ suiteId: v.suiteId, version: suite.version, content: { ...suite, limits: { ...suite.limits, spendUsd: 0.05 } } });
    const capped = await engine.workTest({ skill });
    assert.equal(capped.cap.usd, 0.05, 'the button shows the cap the run enforces');
    const done = await run(engine, skill);
    const r = done.latest;
    assert.ok(r);
    assert.equal(r.partial, true);
    assert.match(r.note ?? '', /spend limit of \$0\.05/);
    assert.ok(r.tasks.some((t) => t.outcome === 'not-run'));
    assert.ok((r.spendUsd ?? 0) <= 0.05 + 0.04 + 1e-9, 'it stops within one task of the cap');
  });
});

describe('an old deep check with three tries per task', () => {
  test('counts tasks, not tries: one task reads n/1 done, and Run says 1 task', async () => {
    const { home, engine } = newHome();
    makeScoreHistory(home);
    const v = await engine.workTest({ skill: 'tdd' });
    assert.equal(v.cap.tasks, 1);
    assert.equal(runLabel(v.cap), `Run 1 task · ≤ $${v.cap.usd}`);
    assert.ok(v.latest, 'the seeded runs give a latest result');
    assert.equal(v.latest.of, 1, 'one task, three tries: of 1');
    assert.ok(v.latest.done <= 1);
    for (const h of v.history) assert.equal(h.of, 1);
  });
});
