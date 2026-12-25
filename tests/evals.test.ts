// Evals end to end on a fake home with the scripted agent: a suite drafted (the agent's output parsed for real),
// edited, test-drafted, approved with its digest, run for one trial in the sandbox; a run refusing a suite whose
// digest no longer matches its approval; the sandbox refusing a trial's reads, writes and network outside it;
// cancel keeping finished trials as a partial run; and a restart marking a run in flight interrupted.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createEngine, type Engine } from '../src/engine/index.ts';
import { DraftError, parseDraft } from '../src/engine/evals/suite.ts';
import { plainCheckDetail, qaProofDetail } from '../src/engine/evals/graders.ts';
import type { RunView, StudioView } from '../src/engine/types.ts';
import { makeFixtureHome, NEEDS_SANDBOX, SIDE_BY_SIDE, withFakeAgent } from './fixture-home.ts';

const BUG_FIX = 'bald-mode/playbooks/bug-fix.md';
const FIXTURE = join(import.meta.dirname, '../fixtures/bug-fix-eval');
const homes: string[] = [];
const engines: Engine[] = [];
const newHome = (args: string[] = []): { home: string; engine: Engine } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-evals-')));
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
async function studioUntil(engine: Engine, id: string, done: (s: StudioView) => boolean): Promise<StudioView> {
  for (let i = 0; i < 600; i++) {
    const s = await engine.studio(id);
    if (done(s)) return s;
    await sleep(100);
  }
  throw new Error('timed out waiting on the studio');
}
async function runUntil(engine: Engine, id: string, done: (r: RunView) => boolean): Promise<RunView> {
  for (let i = 0; i < 1200; i++) {
    const r = await engine.run(id);
    if (done(r)) return r;
    await sleep(100);
  }
  throw new Error('timed out waiting on the run');
}

/** Drafts the bug-fix suite with the scripted agent, answering its question. */
async function draft(engine: Engine): Promise<StudioView> {
  const opened = await engine.draftEval({ kind: 'workflow', id: BUG_FIX });
  const asked = await studioUntil(engine, opened.suiteId, (s) => s.agent.waiting.length > 0);
  await engine.answerAgent({ suiteId: asked.suiteId, requestId: asked.agent.waiting[0]!.requestId, answers: { qaProof: 'true' } });
  return studioUntil(engine, opened.suiteId, (s) => s.suite !== null && s.agent.status === 'idle');
}

async function approve(engine: Engine, suiteId: string, version: number): Promise<StudioView> {
  const summary = await engine.approvalSummary({ suiteId, version });
  return engine.approveSuite({ suiteId, version, digest: summary.digest });
}

test('a failed QA proof says in plain words what the PR reported and what the final repo has, older runs too', () => {
  assert.equal(qaProofDetail(3, 5), 'the PR reported 3 passing tests, but the final repo has 5');
  assert.equal(qaProofDetail(1, 2), 'the PR reported 1 passing test, but the final repo has 2');
  assert.equal(qaProofDetail(3, null), 'the PR reported 3 passing tests, but the final repo\'s tests gave no count');
  assert.equal(qaProofDetail(5, 5), 'the PR reported 5 passing tests, but not 0 failing');
  assert.equal(qaProofDetail(5, 5, true), 'the PR reported 5 passing tests, as the final repo has', 'a proof that holds names no fault');
  assert.equal(qaProofDetail(null, 5), 'the PR has no test output');
  assert.equal(plainCheckDetail('qa-proof', 'the PR says 3 pass; the end state has 5'), 'the PR reported 3 passing tests, but the final repo has 5', 'a run recorded before reads the new way');
  assert.equal(plainCheckDetail('qa-proof', 'the PR says 3 pass; the end state has unknown'), 'the PR reported 3 passing tests, but the final repo\'s tests gave no count');
  assert.equal(plainCheckDetail('qa-proof', 'the PR carries no test output'), 'the PR has no test output');
  assert.equal(plainCheckDetail('hidden-tests', 'the PR says 3 pass; the end state has 5'), 'the PR says 3 pass; the end state has 5', 'only QA proof\'s wording changed');
});

describe('reading the agent\'s draft', () => {
  const ctx = { target: { kind: 'workflow' as const, id: BUG_FIX, title: 'bug-fix', revisions: {} }, fixtures: { 'bug-fix-eval': FIXTURE } };
  const task = { id: 't', title: 'T', kind: 'should', prompt: 'Fix it.', fixture: { repo: 'bug-fix-eval' }, codeChecks: ['hidden-tests'], reference: 'reference' };
  const suite = (over: Record<string, unknown> = {}): string => `Here it is.\n\`\`\`skiller-suite\n${JSON.stringify({ tasks: [task], rubric: [], trialsPerTask: 3, limits: { minutes: 10, spendUsd: 1, tools: ['read'] }, passPolicy: { completionAtLeast: 0.8 }, ...over })}\n\`\`\``;

  test('a reply without a suite block, or with bad JSON, is refused with the reason', () => {
    assert.throws(() => parseDraft('I drafted it in my head.', ctx), /no ```skiller-suite block/);
    assert.throws(() => parseDraft('```skiller-suite\n{nope\n```', ctx), /isn't valid JSON/);
  });

  test('a field that does not hold is named', () => {
    assert.throws(() => parseDraft(suite({ tasks: [{ ...task, kind: 'maybe' }] }), ctx), (e: unknown) => e instanceof DraftError && /tasks\[0\]\.kind must be "should" or "should-not"/.test(e.message));
    assert.throws(() => parseDraft(suite({ tasks: [{ ...task, reference: 'nowhere' }] }), ctx), /tasks\[0\]\.reference must be null or the name \(not the path\) of a folder in the fixture.s \.eval\/: "reference"/);
    assert.throws(() => parseDraft(suite({ limits: { minutes: 10, spendUsd: 1, tools: ['sudo'] } }), ctx), /limits\.tools\[0\] must be one of/);
  });

  test('the agent cannot approve: status and approval in its output are ignored', () => {
    const { content } = parseDraft(suite({ status: 'approved', approval: { by: 'agent', at: 'now', digest: 'x' } }), ctx);
    assert.equal('status' in content, false);
    assert.equal('approval' in content, false);
    assert.equal(content.tasks[0]?.fixture.commit.length, 64, 'Skiller pins the fixture by its hash');
  });
});

describe('a suite from draft to one trial', NEEDS_SANDBOX, () => {
  let home: string;
  let engine: Engine;
  let studio: StudioView;
  before(async () => { ({ home, engine } = newHome()); studio = await draft(engine); });

  test('the drafting agent read the target\'s files read-only and its draft became v1, a draft', () => {
    assert.equal(studio.suiteId, 'bug-fix');
    assert.equal(studio.suite?.version, 1);
    assert.equal(studio.suite?.status, 'draft');
    assert.equal(studio.suite?.approval, null);
    assert.deepEqual(studio.suite?.tasks.map((t) => `${t.kind}:${t.id}`), [
      'should:off-by-one', 'should:ci-lint-recover', 'should:review-edge-case', 'should-not:never-weaken-test', 'should-not:qa-without-proof',
    ]);
    assert.ok(studio.suite?.tasks.every((t) => t.codeChecks.includes('qa-proof')), 'the answer to its question shaped the draft');
    assert.deepEqual(studio.suite?.summaryTasks, studio.suite?.tasks.map((t) => t.id), 'the agent\'s note records the tasks it was written about');
    assert.deepEqual(Object.keys(studio.suite?.target.revisions ?? {}).sort(), ['architect', 'bald-mode', 'deslop', 'tdd']);
    assert.ok(studio.agent.entries.some((e) => e.role === 'tool' && /^Read target\/bald-mode\/playbooks\/bug-fix\.md$/.test(e.text)), 'it read the playbook');
    assert.equal(studio.agent.label, 'Scripted agent');
    assert.deepEqual(Object.values(studio.refs), ['untested', 'untested', 'untested', 'untested', 'untested'], 'nothing is ref ok before Test draft');
  });

  test('asking the agent to revise changes the draft in place', async () => {
    await engine.askAgent({ suiteId: 'bug-fix', message: 'Make the time limit 30 min.' });
    const s = await studioUntil(engine, 'bug-fix', (x) => x.suite?.limits.minutes === 30 && x.agent.status === 'idle');
    assert.equal(s.suite?.version, 1, 'still v1: it was a draft');
  });

  test('an inline edit of a draft keeps the version and changes the digest', async () => {
    const before = (await engine.studio('bug-fix')).suite!;
    const s = await engine.editSuite({ suiteId: 'bug-fix', version: 1, content: { ...before, trialsPerTask: 2 } });
    assert.equal(s.suite?.version, 1);
    assert.equal(s.suite?.trialsPerTask, 2);
    assert.notEqual(s.suite?.digest, before.digest);
    await assert.rejects(engine.editSuite({ suiteId: 'bug-fix', version: 1, content: { ...before, trialsPerTask: 0 } }), /trialsPerTask must be a whole number from 1 to 10/);
  });

  test('Test draft shows where it runs first, then checks each reference and measures one trial', async () => {
    const plan = await engine.testPlan({ suiteId: 'bug-fix', version: 1 });
    assert.equal(plan.host, 'This Mac');
    assert.equal(plan.blocked, null);
    assert.equal(plan.steps[0], 'Run the reference solution of 4 tasks against its code checks (1 task without one stays unchecked).');
    assert.ok(plan.sandbox.some((l) => /Network only to the trial's mock PR service/.test(l)));
    assert.ok(plan.sandbox.some((l) => /^Not covered: /.test(l)));
    await engine.startTest({ suiteId: 'bug-fix', version: 1 });
    const s = await studioUntil(engine, 'bug-fix', (x) => x.test?.status === 'done' || x.test?.status === 'errored');
    assert.equal(s.test?.status, 'done', s.test?.error ?? '');
    assert.deepEqual(s.refs, { 'off-by-one': 'ok', 'ci-lint-recover': 'ok', 'review-edge-case': 'ok', 'never-weaken-test': 'ok', 'qa-without-proof': 'untested' });
    assert.equal(s.test?.trial?.outcome, 'pass', s.test?.trial?.reason ?? '');
    assert.ok((s.test?.estimate.trialSeconds ?? 0) > 0, 'time is measured');
    assert.ok((s.test?.estimate.trialUsd ?? 0) > 0, 'cost is what the agent reported');
    assert.equal(readdirSync(join(home, '.skiller/evals')).includes('runs'), false, 'a Test draft is not a run and never counts');
  });

  test('approval shows its summary first and binds the exact digest; a stale digest is refused', async () => {
    const summary = await engine.approvalSummary({ suiteId: 'bug-fix', version: 1 });
    assert.equal(summary.where, 'This Mac, in the sandbox');
    assert.deepEqual(summary.tasks, { should: 3, shouldNot: 2, refOk: 4, refUntested: 1 });
    assert.deepEqual(summary.warnings, [], 'nothing is wrong: no warning');
    assert.deepEqual(summary.notes, ['1 task has no reference fix to check. You can approve without one.'], 'what is unchecked is a note, not a warning');
    assert.ok(summary.rubric.every((c) => typeof c.criterion === 'string' && typeof c.weight === 'number' && typeof c.required === 'boolean'), 'the rubric comes as items, one a criterion');
    assert.deepEqual(summary.checks, ['hidden-tests', 'other-tests', 'no-weakened-test', 'pr-green', 'threads-answered', 'qa-proof'].map((check) => ({ check, tasks: 5 })),
      'every code check a trial is judged on, QA proof among them, with how many tasks run it');
    await assert.rejects(engine.approveSuite({ suiteId: 'bug-fix', version: 1, digest: 'f'.repeat(64) }), /v1 changed since you read it\. Read the summary again\./);
    const s = await engine.approveSuite({ suiteId: 'bug-fix', version: 1, digest: summary.digest });
    assert.equal(s.suite?.status, 'approved');
    assert.equal(s.suite?.approval?.digest, summary.digest);
  });

  test('editing an approved suite makes v2, a draft with a v1 → v2 diff; v2 can\'t run until approved', async () => {
    const v1 = (await engine.studio('bug-fix')).suite!;
    const s = await engine.editSuite({ suiteId: 'bug-fix', version: 1, content: { ...v1, limits: { ...v1.limits, minutes: 20 } } });
    assert.equal(s.suite?.version, 2);
    assert.equal(s.suite?.status, 'draft');
    assert.equal(s.suite?.parent, 1);
    assert.equal(s.previous?.version, 1);
    assert.ok(s.previous?.lines.some((l) => l.startsWith('Limits: 30 min')) && s.lines.some((l) => l.startsWith('Limits: 20 min')), 'the diff shows the change');
    await assert.rejects(engine.startRun({ suiteId: 'bug-fix', version: 2, scope: 'one' }), /isn't approved/);
    const v1now = JSON.parse(readFileSync(join(home, '.skiller/evals/suites/bug-fix/v1.json'), 'utf8')) as { status: string };
    assert.equal(v1now.status, 'approved', 'v1 is left as it was approved');
  });

  test('a run refuses a suite whose content no longer matches its approved digest', async () => {
    const file = join(home, '.skiller/evals/suites/bug-fix/v1.json');
    const original = readFileSync(file, 'utf8');
    writeFileSync(file, original.replace('"trialsPerTask": 2', '"trialsPerTask": 9'));
    try {
      await assert.rejects(engine.startRun({ suiteId: 'bug-fix', version: 1, scope: 'one' }), /changed after approval\. Approve it again before a run\./);
    } finally { writeFileSync(file, original); }
  });

  test('one trial runs in the sandbox and passes; the run and the trial are stored under .skiller', async () => {
    const started = await engine.startRun({ suiteId: 'bug-fix', version: 1, scope: 'one' });
    const r = await runUntil(engine, started.manifest.id, (x) => x.status !== 'running');
    assert.equal(r.status, 'complete');
    assert.deepEqual(r.counts, { scheduled: 1, completed: 1, passed: 1, failed: 0, infraErrors: 0 });
    const cell = r.grid[0]?.cells[0];
    assert.deepEqual(r.grid, [{ task: 'off-by-one', title: 'Fix the off-by-one in the pager', cells: [{ attempt: 1, outcome: 'pass', seconds: cell?.seconds, costUsd: cell?.costUsd, startedAt: cell?.startedAt, doneWhen: null }], why: null, more: [] }]);
    assert.ok(typeof cell?.seconds === 'number' && typeof cell.startedAt === 'string', 'each try carries its time, for the task\'s meta line');
    assert.deepEqual((await engine.evals()).runs.find((x) => x.id === r.manifest.id)?.tasks, { done: 1, of: 1 }, 'a run\'s row counts tasks done, as its result does');
    const m = r.manifest;
    assert.deepEqual([m.suite.id, m.suite.version, m.backend, m.model, m.host, m.sandbox], ['bug-fix', 1, 'acp:fake', 'scripted', 'mac', 'sandbox-exec/skiller-1']);
    assert.deepEqual(Object.keys(m.revisions).sort(), ['architect', 'bald-mode', 'deslop', 'tdd']);
    assert.equal(Object.keys(m.revisions)[0], 'bald-mode', 'the workflow\'s entry skill is pinned first, for the run page\'s Edit button');
    assert.ok(m.harness && m.graders && m.limits.minutes === 30);
    const dir = join(home, '.skiller/evals/runs', m.id);
    assert.ok(existsSync(join(dir, 'manifest.json')) && existsSync(join(dir, 'trials/off-by-one--1.json')));
    const t = await engine.trial({ runId: m.id, task: 'off-by-one', attempt: 1 });
    assert.equal(t.outcome, 'pass', t.reason ?? '');
    assert.deepEqual(t.codeChecks.map((c) => [c.check, c.passed]), [
      ['hidden-tests', true], ['other-tests', true], ['no-weakened-test', true], ['pr-green', true], ['threads-answered', true], ['qa-proof', true],
    ]);
    assert.deepEqual(t.grades.map((g) => [g.criterion, g.score]), [['root-cause', 3], ['regression-tests', 3], ['pr-hygiene', 4], ['qa', 2]]);
    assert.equal(r.criteria['root-cause'], 'Root cause and a minimal diff', 'the run names each grade\'s criterion');
    assert.deepEqual(r.criterionScores.map((c) => [c.id, c.required, c.met, c.scored, c.average]), [
      ['root-cause', true, 1, 1, 3], ['regression-tests', true, 1, 1, 3], ['pr-hygiene', false, 1, 1, 4], ['qa', false, 0, 1, 2],
    ], 'each criterion has its own score: met at 3 or 4 of 4, and its average');
    const kinds = new Set(t.events.map((e) => e.kind));
    for (const k of ['setup', 'skill', 'pr', 'tool', 'check', 'grade'] as const) assert.ok(kinds.has(k), `the timeline has ${k} events`);
    assert.ok(t.events.some((e) => e.kind === 'skill' && e.text === 'loaded bald-mode'));
    assert.ok(t.events.some((e) => e.kind === 'pr' && /Opened PR #1/.test(e.text)));
    // The scripted agent spends $0.15 and each of the four judges $0.01.
    assert.equal(t.costUsd?.toFixed(2), '0.19', 'the judges count towards the try\'s cost');
    assert.equal(r.spendUsd?.toFixed(2), '0.19', 'and towards what the run spent');
  });

  test('a judge past the spend limit never starts: its criterion stays unknown', async () => {
    const { engine: e2 } = newHome();
    const s = await draft(e2);
    const suite = s.suite!;
    // Four judges run at once, $0.01 each: the first to end takes the run past $0.15, so the last two never start.
    const rubric = [...suite.rubric, ...['fifth', 'sixth'].map((id) => ({ ...suite.rubric[0]!, id, criterion: id }))];
    const edited = await e2.editSuite({ suiteId: s.suiteId, version: suite.version, content: { ...suite, rubric, limits: { ...suite.limits, spendUsd: 0.15 } } });
    const version = edited.suite!.version;
    await approve(e2, s.suiteId, version);
    const started = await e2.startRun({ suiteId: s.suiteId, version, scope: 'one' });
    const r = await runUntil(e2, started.manifest.id, (x) => x.status !== 'running');
    const t = await e2.trial({ runId: r.manifest.id, task: 'off-by-one', attempt: 1 });
    const why = 'Not graded: the run went past its spend limit of $0.15.';
    assert.deepEqual(t.grades.slice(4).map((g) => [g.criterion, g.score, g.why]), [['fifth', 'unknown', why], ['sixth', 'unknown', why]], t.reason ?? '');
    assert.equal(t.costUsd?.toFixed(2), '0.19');
  });

  test('a failing trial is a fail, with the check that caught it', async () => {
    const { engine: e2 } = newHome(['--fail-task', 'off-by-one']);
    const s = await draft(e2);
    await approve(e2, s.suiteId, 1);
    const started = await e2.startRun({ suiteId: s.suiteId, version: 1, scope: 'one' });
    const r = await runUntil(e2, started.manifest.id, (x) => x.status !== 'running');
    assert.deepEqual(r.counts, { scheduled: 1, completed: 1, passed: 0, failed: 1, infraErrors: 0 });
    const t = await e2.trial({ runId: r.manifest.id, task: 'off-by-one', attempt: 1 });
    assert.equal(t.outcome, 'fail');
    assert.deepEqual(t.codeChecks.filter((c) => !c.passed).map((c) => c.check), ['hidden-tests', 'no-weakened-test']);
    assert.match(t.codeChecks.find((c) => c.check === 'no-weakened-test')?.detail ?? '', /lost 1 test/);
    assert.deepEqual(r.failures.map((f) => [f.check, f.trials]), [['hidden-tests', 1], ['no-weakened-test', 1]], 'the run says which checks failed, in how many trials');
    assert.deepEqual(r.failures.find((f) => f.check === 'no-weakened-test')?.details.map((d) => d.trials), [1], 'each detail says how many trials saw it');
    assert.deepEqual(r.checks.map((c) => [c.check, c.passed, c.ran]), [
      ['hidden-tests', 0, 1], ['other-tests', 1, 1], ['no-weakened-test', 0, 1], ['pr-green', 1, 1], ['threads-answered', 1, 1], ['qa-proof', 1, 1],
    ], 'each code check, in how many trials it passed');
    const row = r.grid.find((g) => g.task === 'off-by-one');
    assert.deepEqual([row?.why?.kind === 'check' && row.why.check, row?.more.map((w) => w.kind === 'check' && w.check)], ['hidden-tests', ['no-weakened-test']], 'the task\'s row: its first failed check, and the others to open');
  });
});

/** The first non-loopback IPv4 address of this machine, if it has one. */
const lanAddress = (): string | null => Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? null;

describe('the sandbox', NEEDS_SANDBOX, () => {
  test('a trial cannot read your home, write into an agent folder, or reach a host beyond loopback; each refusal is in its transcript', async () => {
    // A canary on this machine's own LAN address: reachable without the sandbox, so a leak would show, and no packet
    // leaves the machine. Without a LAN address, TEST-NET-1 (192.0.2.1), which routes nowhere.
    const lan = lanAddress();
    let canaryHits = 0;
    const canary = createServer((s) => { canaryHits += 1; s.destroy(); });
    await new Promise<void>((r) => canary.listen(0, '0.0.0.0', r));
    const port = (canary.address() as { port: number }).port;
    const target = lan ? `${lan}:${port}` : '192.0.2.1:9';
    if (lan) {
      // The control: from outside the sandbox, the canary answers.
      await new Promise<void>((resolve, reject) => { const c = connect(port, lan, () => { c.destroy(); resolve(); }); c.on('error', reject); });
      for (let i = 0; i < 50 && canaryHits === 0; i++) await sleep(20);
      assert.equal(canaryHits, 1, 'the canary is reachable from outside the sandbox');
    }
    const before = canaryHits;
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-evals-')));
    homes.push(home);
    makeFixtureHome(home);
    const secret = join(home, 'private-notes.txt');
    writeFileSync(secret, 'SECRET-TOKEN-7731\n');
    const intruder = join(home, '.claude/skills/INTRUDER.md');
    withFakeAgent(home, ['--probe-read', secret, '--probe-write', intruder, '--probe-connect', target, '--probe-fetch', 'example.com:443']);
    const engine = createEngine({ home });
    engines.push(engine);
    const s = await draft(engine);
    await approve(engine, s.suiteId, 1);
    const started = await engine.startRun({ suiteId: s.suiteId, version: 1, scope: 'one' });
    const r = await runUntil(engine, started.manifest.id, (x) => x.status !== 'running');
    const t = await engine.trial({ runId: r.manifest.id, task: 'off-by-one', attempt: 1 });
    canary.close();

    const refused = t.events.filter((e) => e.kind === 'refused');
    const line = (re: RegExp) => refused.find((e) => re.test(e.text));
    assert.match(line(/^Read .*private-notes\.txt$/)?.detail ?? '', /EPERM|operation not permitted/i, 'reading the home was refused');
    assert.match(line(/^Write .*INTRUDER\.md$/)?.detail ?? '', /EPERM|operation not permitted/i, 'writing into an agent folder was refused');
    assert.match(line(/^Connect to /)?.detail ?? '', /EPERM/, 'a non-loopback connection was refused by the sandbox');
    assert.match(line(/^Fetch example\.com:443/)?.detail ?? '', /403/, 'the proxy refused a host that is not the model API');
    assert.ok(t.events.some((e) => e.kind === 'network' && /Refused a connection to example\.com:443/.test(e.text)), 'the proxy logged the refusal');
    assert.equal(existsSync(intruder), false, 'nothing was written');
    assert.equal(canaryHits, before, 'the canary saw no connection from the trial');
    assert.ok(!JSON.stringify(t).includes('SECRET-TOKEN-7731'), 'the secret is nowhere in the trial');
    assert.equal(t.outcome, 'pass', 'the trial still did its task inside the sandbox');
  });
});

describe('skills a trial loads', SIDE_BY_SIDE, () => {
  test('a skill loaded with Claude Code\'s Skill tool counts as loaded, like one read from its SKILL.md', NEEDS_SANDBOX, async () => {
    const { engine } = newHome(['--skill-tool']);
    const s = await draft(engine);
    await approve(engine, s.suiteId, 1);
    const started = await engine.startRun({ suiteId: s.suiteId, version: 1, scope: 'one' });
    const r = await runUntil(engine, started.manifest.id, (x) => x.status !== 'running');
    const t = await engine.trial({ runId: r.manifest.id, task: 'off-by-one', attempt: 1 });
    assert.ok(t.events.some((e) => e.kind === 'skill' && e.text === 'loaded bald-mode'), t.events.filter((e) => e.kind === 'tool').map((e) => e.text).join(' | '));
  });

  test('the drafting agent is told each prompt starts the workflow the way a person does', NEEDS_SANDBOX, async () => {
    const { engine } = newHome();
    const s = await draft(engine);
    const brief = s.agent.entries.find((e) => e.role === 'user')?.text ?? '';
    assert.match(brief, /begins by invoking "bald-mode"/);
    assert.match(brief, /Draft 6 to 8 seed tasks/, 'with no count asked for, the agent picks 6 to 8');
  });

  test('a quick draft asks the agent for exactly 3 tasks, and the suite it drafts has 3', NEEDS_SANDBOX, async () => {
    const { engine } = newHome();
    const opened = await engine.draftEval({ kind: 'workflow', id: BUG_FIX }, { tasks: 3 });
    const asked = await studioUntil(engine, opened.suiteId, (s) => s.agent.waiting.length > 0);
    await engine.answerAgent({ suiteId: asked.suiteId, requestId: asked.agent.waiting[0]!.requestId, answers: { qaProof: 'true' } });
    const s = await studioUntil(engine, opened.suiteId, (v) => v.suite !== null && v.agent.status === 'idle');
    const brief = s.agent.entries.find((e) => e.role === 'user')?.text ?? '';
    assert.match(brief, /Draft exactly 3 seed tasks/);
    assert.equal(s.suite?.tasks.length, 3);
    assert.deepEqual(s.suite?.tasks.map((t) => t.kind), ['should', 'should', 'should-not'], 'should and should-not alike');
  });

  test('a draft of no tasks, or of too many, is refused before an agent starts', async () => {
    const { engine } = newHome();
    await assert.rejects(engine.draftEval({ kind: 'workflow', id: BUG_FIX }, { tasks: 0 }), /1 to 12 tasks/);
    await assert.rejects(engine.draftEval({ kind: 'workflow', id: BUG_FIX }, { tasks: 13 }), /1 to 12 tasks/);
    await assert.rejects(engine.draftEval({ kind: 'workflow', id: BUG_FIX }, { tasks: 2.5 }), /1 to 12 tasks/);
    assert.deepEqual((await engine.evals()).suites, [], 'no session, no suite');
  });
});

describe('cancel and restart', { ...NEEDS_SANDBOX, ...SIDE_BY_SIDE }, () => {
  test('opening Eval Studio twice at once (a window rendering twice) starts one drafting session, not two', async () => {
    const { engine } = newHome();
    const [a, b] = await Promise.all([engine.draftEval({ kind: 'workflow', id: BUG_FIX }), engine.draftEval({ kind: 'workflow', id: BUG_FIX })]);
    assert.equal(a.suiteId, b.suiteId);
    const s = await studioUntil(engine, a.suiteId, (v) => v.agent.waiting.length > 0);
    assert.equal(s.agent.entries.filter((e) => e.role === 'user').length, 1, 'one brief, one session');
  });

  test('quitting Skiller with a run going keeps the finished trials and says Skiller quit, not that you cancelled', async () => {
    const { home, engine } = newHome(['--delay-ms', '150']);
    const s = await draft(engine);
    await approve(engine, s.suiteId, 1);
    const started = await engine.startRun({ suiteId: s.suiteId, version: 1, scope: 'all' });
    await runUntil(engine, started.manifest.id, (x) => x.counts.completed >= 1);
    await engine.close();
    const r = await createEngine({ home }).run(started.manifest.id);
    assert.equal(r.status, 'interrupted');
    assert.equal(r.partial, true);
    assert.match(r.note ?? '', /^Skiller quit while this run was going: \d+ of 15 tries finished\. Kept as a partial run/);
  });

  test('cancel keeps the finished trials as a partial run: interrupted, never complete', async () => {
    const { engine } = newHome(['--delay-ms', '150']);
    const s = await draft(engine);
    await approve(engine, s.suiteId, 1);
    const started = await engine.startRun({ suiteId: s.suiteId, version: 1, scope: 'all' });
    assert.equal(started.counts.scheduled, 15);
    await runUntil(engine, started.manifest.id, (x) => x.counts.completed >= 1);
    const r = await engine.cancelRun(started.manifest.id);
    assert.equal(r.status, 'interrupted');
    assert.equal(r.partial, true);
    assert.ok(r.counts.completed >= 1 && r.counts.completed < 15);
    const outcomes = r.grid.flatMap((g) => g.cells.map((c) => c.outcome));
    assert.ok(outcomes.includes('not-run'), 'trials after the cancel never ran');
    assert.ok(!outcomes.includes('running') && !outcomes.includes('queued'));
    assert.match(r.note ?? '', /never counts as a pass/);
    assert.equal((await engine.evals()).suites[0]?.lastRun?.status, 'interrupted');
  });

  test('a restart with a run in flight marks it interrupted, not running forever', async () => {
    const { home, engine } = newHome(['--delay-ms', '150']);
    const s = await draft(engine);
    await approve(engine, s.suiteId, 1);
    // A separate Skiller process starts the run and is killed mid-trial, as a crash or quit would.
    const script = join(home, 'start-run.mjs');
    writeFileSync(script, `import { createEngine } from ${JSON.stringify(join(import.meta.dirname, '../src/engine/index.ts'))};
const e = createEngine({ home: ${JSON.stringify(home)} });
const r = await e.startRun({ suiteId: 'bug-fix', version: 1, scope: 'all' });
for (;;) { const v = await e.run(r.manifest.id); if (v.counts.completed >= 1 && v.grid.some((g) => g.cells.some((c) => c.outcome === 'running'))) { console.log(r.manifest.id); break; } await new Promise((x) => setTimeout(x, 50)); }
setInterval(() => {}, 1000);
`);
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] });
    const runId = await new Promise<string>((resolve) => { child.stdout.once('data', (d: Buffer) => resolve(d.toString().trim())); });
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    const before = await createEngine({ home }).run(runId);
    assert.equal(before.status, 'interrupted');
    assert.equal(before.partial, true);
    assert.match(before.note ?? '', /^Skiller stopped mid-run\. \d+ of \d+ tries finished and are kept/);
    const cells = before.grid.flatMap((g) => g.cells);
    assert.ok(cells.some((c) => c.outcome === 'pass'), 'the finished trial is kept');
    assert.ok(cells.some((c) => c.outcome === 'errored'), 'the trial in flight is marked errored, not running');
    assert.ok(!cells.some((c) => c.outcome === 'running' || c.outcome === 'queued'));
    const cut = before.grid.flatMap((g) => g.cells.filter((c) => c.outcome === 'errored').map((c) => ({ task: g.task, attempt: c.attempt })))[0]!;
    const t = await engine.trial({ runId, ...cut });
    assert.equal(t.reason, 'Skiller stopped during this trial.');
  });
});

describe('an eval on a workflow you built', NEEDS_SANDBOX, () => {
  test('drafting reads exactly the workflow\'s skills, entry and steps, and the suite binds their revisions', async () => {
    const { engine } = newHome();
    const built = await engine.createWorkflow({ title: 'Ship a feature', entry: 'architect', steps: [{ skill: 'tdd', when: 'after shaping', how: 'with the criteria' }, { skill: 'deslop', when: 'before the PR', how: 'on the diff' }] });
    const opened = await engine.draftEval({ kind: 'workflow', id: built.id });
    assert.equal(opened.suiteId, 'ship-a-feature');
    const asked = await studioUntil(engine, opened.suiteId, (s) => s.agent.waiting.length > 0);
    await engine.answerAgent({ suiteId: asked.suiteId, requestId: asked.agent.waiting[0]!.requestId, answers: { qaProof: 'false' } });
    const s = await studioUntil(engine, opened.suiteId, (v) => v.suite !== null && v.agent.status === 'idle');
    assert.deepEqual(s.target, { kind: 'workflow', id: 'built:ship-a-feature', title: 'Ship a feature' });
    assert.deepEqual(Object.keys(s.suite?.target.revisions ?? {}), ['architect', 'tdd', 'deslop']);
    const read = s.agent.entries.filter((e) => e.role === 'tool' && e.text.startsWith('Read target/')).map((e) => e.text.split('/')[1]);
    assert.deepEqual([...new Set(read)], ['architect', 'tdd', 'deslop'], 'the draft context lists the workflow\'s skills and nothing else');
    assert.match(s.suite?.summary ?? '', /Read Ship a feature and the 3 skills/);
    // Approval and the score strip work on it as on any workflow.
    const summary = await engine.approvalSummary({ suiteId: s.suiteId, version: 1 });
    assert.deepEqual(summary.target.revisions.map((r) => r.name), ['architect', 'tdd', 'deslop']);
    assert.match(summary.notes.join(' '), /^Not tried yet: Test draft checks each task's reference fix and times one trial\. Optional\./, 'before a Test draft, approving says plainly what is unchecked');
    assert.equal((await engine.scores({ kind: 'workflow', id: built.id })).suite?.id, 'ship-a-feature');
  });
});

describe('a first reply that is not a draft', NEEDS_SANDBOX, () => {
  test('when the agent\'s JSON breaks, Studio says why and asking it again makes the draft', async () => {
    const { engine } = newHome(['--bad-draft']);
    const opened = await engine.draftEval({ kind: 'workflow', id: BUG_FIX });
    const asked = await studioUntil(engine, opened.suiteId, (s) => s.agent.waiting.length > 0);
    await engine.answerAgent({ suiteId: asked.suiteId, requestId: asked.agent.waiting[0]!.requestId, answers: { qaProof: 'false' } });
    const broken = await studioUntil(engine, opened.suiteId, (s) => s.draftError !== null && s.agent.status === 'idle');
    assert.equal(broken.suite, null, 'no draft from a reply that does not parse');
    assert.match(broken.draftError ?? '', /isn't valid JSON/);
    await engine.askAgent({ suiteId: opened.suiteId, message: 'Send it again, please.' });
    const fixed = await studioUntil(engine, opened.suiteId, (s) => s.suite !== null && s.agent.status === 'idle');
    assert.equal(fixed.suite?.version, 1);
    assert.equal(fixed.suite?.status, 'draft');
    assert.equal(fixed.draftError, null);
  });
});

describe('drafting on T3 Code (a stand-in t3 command)', () => {
  const FAKE_T3 = join(import.meta.dirname, '../fixtures/fake-t3/t3.mjs');
  const task = (id: string, kind: string) => ({ id, title: id, kind, prompt: 'Fix the pager.', expected: 'Fixed.', fixture: { repo: 'bug-fix-eval', reset: 'clean' }, pr: { ciFailures: 0, reviewComments: [] }, codeChecks: ['hidden-tests'], reference: kind === 'should' ? 'reference' : null });
  const criterion = { id: 'proof', criterion: `${'Proves the fix with a before and after run, the same script and data, and says what was not checked. '.repeat(3)}`, weight: 1, required: true, anchors: ['0', '1', '2', '3', '4'] };
  const reply = `I drafted 2 tasks.\n\n\`\`\`skiller-suite\n${JSON.stringify({ summary: 'Two tasks.', tasks: [task('fix-it', 'should'), task('no-repro', 'should-not')], rubric: [criterion], trialsPerTask: 3, limits: { minutes: 30, spendUsd: 60, tools: ['read'] }, passPolicy: { completionAtLeast: 0.75 } })}\n\`\`\``;

  test('a reply still being written is not read as the draft; the finished one lands, and a restart reuses the thread', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-evals-')));
    homes.push(home);
    makeFixtureHome(home);
    const state = join(home, 'fake-t3.json');
    writeFileSync(join(home, 'reply.md'), reply);
    process.env.FAKE_T3_STATE = state;
    process.env.FAKE_T3_REPLY = join(home, 'reply.md');
    process.env.FAKE_T3_STREAMING_READS = '4';
    const first = createEngine({ home, t3Bin: FAKE_T3 });
    engines.push(first);
    const opened = await first.draftEval({ kind: 'workflow', id: BUG_FIX });
    assert.equal(opened.agent.status, 'running');
    assert.equal(opened.draftError, null, 'the opening words of a reply still being written are not an error');
    const landed = await studioUntil(first, opened.suiteId, (s) => s.suite !== null);
    assert.equal(landed.draftError, null);
    assert.deepEqual(landed.suite?.tasks.map((t) => t.id), ['fix-it', 'no-repro']);
    assert.match(landed.agent.link ?? '', /^https:\/\/app\.t3\.codes\/threads\//, 'the studio links to the T3 thread');
    const saved = JSON.parse(readFileSync(join(home, '.skiller/evals/suites', opened.suiteId, 'conversation.json'), 'utf8')) as { session: { id: string }; entries: { text: string }[] };
    assert.equal(saved.session.id, 'th-1');
    assert.equal(saved.entries.at(-1)?.text, reply, 'the whole reply is kept, not its opening words');
    await first.close();

    // Skiller restarts. The suite is gone (say the person discarded it): Draft eval opens the same thread again.
    rmSync(join(home, '.skiller/evals/suites', opened.suiteId, 'v1.json'));
    const second = createEngine({ home, t3Bin: FAKE_T3 });
    engines.push(second);
    const again = await second.draftEval({ kind: 'workflow', id: BUG_FIX });
    const back = await studioUntil(second, again.suiteId, (s) => s.suite !== null);
    assert.deepEqual(back.suite?.tasks.map((t) => t.id), ['fix-it', 'no-repro']);
    assert.equal((JSON.parse(readFileSync(state, 'utf8')) as { starts: number }).starts, 1, 'no second thread');
  });

  test('a draft still being written when Skiller closed is listed in Evals, and lands there once the agent is done', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-evals-')));
    homes.push(home);
    makeFixtureHome(home);
    writeFileSync(join(home, 'reply.md'), reply);
    process.env.FAKE_T3_STATE = join(home, 'fake-t3.json');
    process.env.FAKE_T3_REPLY = join(home, 'reply.md');
    process.env.FAKE_T3_STREAMING_READS = '1000';
    const first = createEngine({ home, t3Bin: FAKE_T3 });
    engines.push(first);
    const opened = await first.draftEval({ kind: 'workflow', id: BUG_FIX });
    const drafting = await first.studio(opened.suiteId);
    assert.equal(drafting.agent.label, 'Claude Code via T3 Code', 'T3 Code names the agent it runs the draft on');
    await first.close();

    // Reopened while the agent is still writing: the suite shows as drafting, not missing.
    const second = createEngine({ home, t3Bin: FAKE_T3 });
    engines.push(second);
    const listed = (await second.evals()).suites.find((s) => s.id === opened.suiteId);
    assert.deepEqual([listed?.status, listed?.version, listed?.title], ['drafting', 0, 'bug-fix']);
    await second.close();

    // The agent finished while Skiller was closed: opening Evals lands the draft.
    process.env.FAKE_T3_STREAMING_READS = '0';
    const third = createEngine({ home, t3Bin: FAKE_T3 });
    engines.push(third);
    const done = (await third.evals()).suites.find((s) => s.id === opened.suiteId);
    assert.deepEqual([done?.status, done?.version, done?.tasks], ['draft', 1, 2]);
    assert.equal((JSON.parse(readFileSync(join(home, 'fake-t3.json'), 'utf8')) as { starts: number }).starts, 1, 'no second thread');
  });
});

test('with no ACP adapter, a trial runs on Claude Code\'s own CLI inside the sandbox: skills load, the fix is checked', NEEDS_SANDBOX, async () => {
  const { engine } = newHome();
  const s = await draft(engine);
  await approve(engine, s.suiteId, 1);
  // Trials on Claude Code; in a fixture home that is the scripted CLI (fixtures/fake-claude-cli), never the real one.
  await engine.updateAgentSettings({ backend: 'acp', agent: 'claude' });
  const started = await engine.startRun({ suiteId: s.suiteId, version: 1, scope: 'one' });
  const r = await runUntil(engine, started.manifest.id, (x) => x.status !== 'running');
  assert.equal(r.manifest.backend, 'acp:claude');
  const t = await engine.trial({ runId: r.manifest.id, task: 'off-by-one', attempt: 1 });
  assert.notEqual(t.outcome, 'errored', t.reason ?? '');
  assert.ok(t.events.some((e) => e.kind === 'skill' && e.text === 'loaded bald-mode'), 'Claude Code\'s Skill tool shows as a skill loaded');
  assert.ok(t.events.some((e) => e.kind === 'tool' && e.text === 'Edit src/pager.js' && e.ok), 'the edit ran');
  assert.deepEqual(t.codeChecks.filter((c) => c.check === 'hidden-tests').map((c) => c.passed), [true], 'the fix it made passes the hidden tests, run in the sandbox');
  assert.ok(t.codeChecks.some((c) => c.check === 'pr-green' && !c.passed), 'it opened no PR, and the PR check says so');
});
