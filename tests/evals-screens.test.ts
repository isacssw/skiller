// The Tests place's pure half: a result read as tasks done and "vs last run", a new baseline when the tasks or agent
// changed, the history across skills (does-the-job runs and picks-it checks), drafts waiting, spend, and the score
// over time; plus the draft sizes and a workflow's skills with their roles, which a skill's Test tab offers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Workflow } from '../src/core/types.ts';
import type { ScorePoint } from '../src/engine/model.ts';
import type { CheckSummary, EvalsView, RunRow, RunView } from '../src/engine/types.ts';
import { failuresFirst, fixWanted, historyRows, scoreChips, tasksDone, testSkill, taskMeta, testsSummary, vsLastRun, waitingDrafts } from '../app/renderer/screens/evals/evals.logic.ts';
import { runSkills } from '../app/renderer/ui/skill-roles.logic.ts';

type Outcome = RunView['grid'][number]['cells'][number]['outcome'];
const row = (task: string, outcomes: Outcome[]): RunView['grid'][number] => ({ task, title: task, cells: outcomes.map((outcome, i) => ({ attempt: i + 1, outcome })), why: null, more: [] });

test('a result counts tasks done, a task being done when most of its tries passed, and lists tasks not done first', () => {
  const grid = [row('a', ['pass', 'pass', 'fail']), row('b', ['fail', 'fail', 'pass']), row('c', ['pass', 'pass', 'pass']), row('d', ['errored', 'pass', 'pass'])];
  assert.deepEqual(tasksDone(grid.slice(0, 3)), { done: 2, of: 3, text: '2/3 done' });
  assert.equal(tasksDone([row('x', ['errored', 'errored'])]).text, '0/1 done', 'a task whose tries all errored is not done');
  assert.deepEqual(failuresFirst(grid).map((r) => r.task), ['b', 'd', 'a', 'c'], 'not done first, then errored tries, then the rest in order');
});

test('a finished result offers Fix it whenever a task is not done: failed, errored or never ran', () => {
  const done = row('a', ['pass', 'pass', 'fail']);
  assert.equal(fixWanted(false, [done]), false);
  assert.equal(fixWanted(false, [done, row('b', ['fail', 'fail', 'pass'])]), true);
  assert.equal(fixWanted(false, [done, row('e', ['errored', 'errored'])]), false, 'errors give the agent nothing to fix');
  assert.equal(fixWanted(false, [done, row('n', ['not-run'])]), false, 'a cancelled run where nothing finished has nothing to fix');
  assert.equal(fixWanted(true, [row('b', ['fail'])]), false, 'not while it runs');
});

test('vs last run counts tasks that flipped, and a change of tasks, agent or model starts a new baseline', () => {
  const tally = { passed: 0, ran: 3, errored: 0 };
  const flip = (task: string, to: 'pass' | 'fail') => ({ task, was: { task, ...tally }, now: { task, ...tally }, to });
  const comparable = (flipped: ReturnType<typeof flip>[]): RunView['compare'] => ({
    comparable: true, with: { run: 'r1', number: 1, status: 'complete' }, changed: [], was: { completion: { passed: 1, ran: 3, errored: 0, scheduled: 3 }, rubric: { score: 50, graded: 3, ungraded: 0, unknown: 0, incomplete: false } }, flipped,
  });
  assert.equal(vsLastRun(comparable([flip('off-by-one', 'pass')]))?.text, 'vs last run ▲ +1');
  assert.equal(vsLastRun(comparable([flip('off-by-one', 'pass')]))?.tip, 'off-by-one: now done', 'the tip names the task');
  assert.equal(vsLastRun(comparable([flip('a', 'fail'), flip('b', 'fail')]))?.text, 'vs last run ▼ −2');
  assert.equal(vsLastRun(comparable([flip('a', 'pass'), flip('b', 'fail')]))?.text, 'vs last run = 1 up, 1 down');
  assert.equal(vsLastRun(comparable([]))?.text, 'vs last run = same');
  const not = (reason: string): RunView['compare'] => ({ comparable: false, first: false, reason });
  assert.equal(vsLastRun(not('Not directly comparable: run #3 is a different cohort (suite v2).'))?.text, 'tasks changed: new baseline');
  assert.equal(vsLastRun(not('Not directly comparable: run #3 is a different cohort (model a → b).'))?.text, 'model changed: new baseline');
  assert.equal(vsLastRun(not('Not directly comparable: run #3 is a different cohort (backend t3 → acp).'))?.text, 'agent changed: new baseline');
  assert.equal(vsLastRun(not('Not directly comparable: the earlier runs in this cohort are partial (run #5).'))?.text, 'last run stopped early: new baseline');
  assert.equal(vsLastRun({ comparable: false, first: true, reason: 'no earlier run' }), null, 'a first run says nothing against a last run');
  assert.equal(vsLastRun(null), null, 'nor does a run still going');
  for (const r of ['tasks changed: new baseline', 'vs last run ▲ +1']) assert.doesNotMatch(r, /#\d|v\d/, 'no run number or version as a name');
});

test('a result is about a skill: the skill itself, or the workflow\'s own skill', () => {
  assert.equal(testSkill({ kind: 'skill', id: 'tdd' }, ['tdd']), 'tdd');
  assert.equal(testSkill({ kind: 'workflow', id: 'bald-mode/playbooks/bug-fix.md' }, ['tdd', 'bald-mode']), 'bald-mode');
  assert.equal(testSkill(null, ['tdd']), 'tdd', 'a gone suite falls back to the first skill it ran');
});

const counts = (passed: number, completed: number, scheduled = completed): RunRow['counts'] => ({ scheduled, completed, passed, failed: completed - passed, infraErrors: 0 });
const runRow = (id: string, suite: string, createdAt: string, extra: Partial<RunRow> = {}): RunRow => ({
  id, number: 1, suite, version: 1, status: 'complete', partial: false, createdAt, counts: counts(7, 9), tasks: { done: 2, of: 3 }, spendUsd: 1.5, agent: 'Scripted agent', model: null, host: 'mac', verdict: 'pass', smoke: false, without: false, ...extra,
});
const suiteRow = (id: string, skills: string[], status: EvalsView['suites'][number]['status'], tasks = 3): EvalsView['suites'][number] => ({
  id, title: id, targetKind: 'skill', version: 1, status, approved: null, tasks, skills, where: 'This Mac', lastRun: null, updatedAt: null,
});

test('Tests lists every result across skills, newest first and running on top, does-the-job runs beside picks-it checks', () => {
  const view = {
    suites: [suiteRow('s-tdd', ['tdd'], 'approved'), suiteRow('s-grill', ['grill-me'], 'approved')],
    runs: [
      runRow('r2', 's-tdd', '2026-12-10T00:00:00.000Z', { verdict: 'fail', counts: counts(3, 9), tasks: { done: 1, of: 3 } }),
      runRow('r3', 's-grill', '2026-12-11T00:00:00.000Z', { status: 'running', counts: counts(1, 2, 9), spendUsd: null, verdict: null }),
      runRow('r1', 's-tdd', '2026-12-01T00:00:00.000Z', { status: 'interrupted', partial: true, counts: counts(2, 2, 9), spendUsd: 0.4, verdict: null }),
    ],
  };
  const checks: CheckSummary[] = [
    { skill: 'unslop', last: { right: 5, total: 6, errors: 0, at: '2026-12-09T00:00:00.000Z', costUsd: 0.18 }, before: { right: 3, total: 6 }, running: false, edited: false },
    { skill: 'architect', last: { right: 0, total: 6, errors: 0, at: '2026-12-08T00:00:00.000Z', costUsd: null }, before: null, running: false, edited: false },
    { skill: 'deslop', last: null, before: null, running: false, edited: false },
  ];
  const rows = historyRows(view, checks);
  assert.deepEqual(rows.map((r) => [r.skill, r.kind, r.result]), [
    ['grill-me', 'job', '2 of 9 tries done'],
    ['tdd', 'job', '1/3 done'],
    ['unslop', 'picks', '5/6 right · ▲ +2'],
    ['architect', 'picks', '0/6 right'],
    ['tdd', 'job', 'Stopped · 2 of 9 tries ran'],
  ], 'a skill never checked has no row; a stopped run says how much ran, never a pass; one phrase per outcome: "1/3 done", "5/6 right"');
  assert.equal(rows[1]?.mark.glyph, '✗', 'a failed run is a ✗');
  assert.equal(rows[2]?.mark.glyph, '◐', 'some right: a partial mark, never a bare dash');
  assert.equal(rows[3]?.mark.glyph, '✗', 'none right: a ✗');
  assert.deepEqual(rows.map((r) => r.spendUsd), [null, 1.5, 0.18, null, 0.4], 'a quick test carries its cost, unknown kept apart from $0');
  assert.equal(testsSummary(rows, 1), '1 running · 1 draft waiting · $2.08 spent on 3 runs · 1 cost unknown', 'spend counts every row listed, quick tests too; an unknown cost is said, never summed as $0');
  assert.equal(testsSummary([], 0), '', 'nothing to say with no tests');
  for (const r of rows) assert.doesNotMatch(`${r.skill} ${r.result}`, /#\d|\bv\d/, 'no run numbers or versions as names');
});

test('drafts waiting link to their skill\'s Test tab by suite', () => {
  const drafts = waitingDrafts([suiteRow('s-a', ['tdd'], 'draft', 3), suiteRow('s-b', ['grill-me'], 'drafting'), suiteRow('s-c', ['unslop'], 'approved')]);
  assert.deepEqual(drafts, [
    { suiteId: 's-a', skill: 'tdd', live: false, text: '3 tasks to look over before they run' },
    { suiteId: 's-b', skill: 'grill-me', live: true, text: 'The agent is writing tasks' },
  ]);
});

test('the score over time marks the result on screen, a run that stopped early, and a new baseline', () => {
  const point = (run: string, date: string, extra: Partial<ScorePoint> = {}): ScorePoint => ({
    run, number: 1, date, status: 'complete', suite: { id: 's', version: 1 }, completion: { passed: 7, ran: 9, errored: 0, scheduled: 9 },
    rubric: { score: 78, graded: 9, ungraded: 0, unknown: 0, incomplete: false }, passAt3: 1, passHat3: 1, cohort: 'a', verdict: 'pass', why: null, revisions: {}, ...extra,
  });
  const chips = scoreChips({
    points: [point('r1', '2026-12-01', { verdict: 'fail', completion: { passed: 5, ran: 9, errored: 0, scheduled: 9 } }), point('r2', '2026-12-02', { status: 'partial', verdict: null }), point('r3', '2026-12-03')],
    gaps: [{ before: 'r3', label: 'suite v2' }],
  }, 'r3', (iso) => iso.slice(5));
  assert.deepEqual(chips.map((c) => [c.text, c.mark.glyph, c.date, c.current, c.hollow, c.baseline]), [
    ['5/9', '✗', '12-01', false, false, false],
    ['7/9', '○', '12-02', false, true, false],
    ['7/9', '✓', '12-03', true, false, true],
  ]);
});

test('the run page\'s Edit offers every skill of the workflow, the entry first, each with its role', () => {
  const revisions = { 'bald-mode': 'a', tdd: 'b', architect: 'c', gone: 'd' };
  const call = (context: string) => ({ via: 'path' as const, section: 'Bug fix', context, file: 'bug-fix.md', line: 1 });
  const playbook: Pick<Workflow, 'kind' | 'title' | 'nodes' | 'edges' | 'built'> = {
    kind: 'playbook', title: 'bug-fix',
    nodes: [
      { id: 'doc:bug-fix', kind: 'doc', label: 'bug-fix', path: '', group: '', depth: 0, missing: false },
      { id: 'skill:tdd', kind: 'skill', label: 'tdd', path: '', group: '', depth: 1, missing: false },
      { id: 'skill:architect', kind: 'skill', label: 'architect', path: '', group: '', depth: 1, missing: false },
    ],
    edges: [
      { from: 'doc:bug-fix', to: 'skill:tdd', calls: [call('Write the failing test first: see the tdd skill (../../tdd/SKILL.md).')] },
      { from: 'doc:bug-fix', to: 'skill:architect', calls: [call(`Plan the fix. If it crosses a function boundary, architect (../../architect/SKILL.md) shapes it first, ${'and then some more words '.repeat(4)}`)] },
    ],
  };
  const roles = runSkills(revisions, { kind: 'workflow' }, playbook);
  assert.deepEqual(roles.map((r) => r.skill), ['bald-mode', 'tdd', 'architect', 'gone'], 'every pinned skill, the entry first');
  assert.equal(roles[0]?.role, 'Starts the workflow: it holds the bug-fix playbook');
  assert.equal(roles[1]?.role, 'Called in bug-fix: Write the failing test first: see the tdd skill', 'the playbook line that calls it, without its path');
  assert.match(roles[2]?.role ?? '', /^Called in bug-fix: Plan the fix\. If it crosses a function boundary, architect shapes it first, .*…$/);
  assert.ok((roles[2]?.role.length ?? 0) < 110, 'cut to a short phrase');
  assert.equal(roles[3]?.role, 'In the workflow');

  const built = { ...playbook, kind: 'built' as const, built: { id: 'ship', title: 'Ship', description: '', entry: 'bald-mode', steps: [{ skill: 'tdd', when: 'after shaping', how: 'with the criteria' }], createdAt: '', updatedAt: '' } };
  assert.deepEqual(runSkills({ 'bald-mode': 'a', tdd: 'b' }, { kind: 'workflow' }, built).map((r) => r.role), ['Starts the workflow', 'After shaping: with the criteria']);
  assert.deepEqual(runSkills({ tdd: 'b' }, { kind: 'skill' }, null), [{ skill: 'tdd', role: 'The skill this suite tests' }]);
  assert.deepEqual(runSkills({ a: '1', b: '2' }, { kind: 'workflow' }, null).map((r) => r.role), ['Starts the workflow', 'In the workflow'], 'before the workflow is read, or once it is gone');
});


test('a finished task says time · cost · the judge\'s grade in one line; an unknown cost is left out, never $0', () => {
  assert.equal(taskMeta([{ outcome: 'pass', seconds: 1, costUsd: 0.04, doneWhen: 4 }]), '1s · $0.04 · Judge 4/4');
  assert.equal(taskMeta([{ outcome: 'fail', seconds: 75, costUsd: null, doneWhen: 'unknown' }]), '1m 15s · Judge: can\'t tell');
  assert.equal(taskMeta([{ outcome: 'pass', seconds: 40, costUsd: 0.05 }, { outcome: 'fail', seconds: 40, costUsd: 0.05 }, { outcome: 'pass', seconds: 40, costUsd: 0.05 }]), '2/3 tries passed · 2m 00s · $0.15');
  assert.equal(taskMeta([{ outcome: 'running' }]), null, 'a running task says what it does now itself');
  assert.equal(taskMeta([{ outcome: 'queued' }]), null);
});
