// The Evals screens' pure half, for what a person reads before approving, while drafting and on a run page: the code
// checks and QA proof an approval binds, the test repository trials run on, the score of each rubric criterion, and
// every skill of a workflow with its role.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criterionScores } from '../src/engine/evals/scores.ts';
import type { Workflow } from '../src/core/types.ts';
import type { Trial } from '../src/engine/model.ts';
import {
  approvalCheckLines, changedLabel, deepCheckPurpose, runCostLine, suiteState, checkSummary, countsLine, criterionCells, criterionLine, criterionName, latestRunLine, limitsLine, namesLine, noticeLabel, qaProofLine, runRowStatus, testRepoLines, toolsWords, trialsTotal, withoutRepeats,
} from '../app/renderer/screens/evals/evals.logic.ts';
import { DRAFT_SIZES, draftTasks } from '../app/renderer/ui/draft-size.logic.ts';
import { toolWords } from '../src/engine/evals/suite.ts';
import { runSkills } from '../app/renderer/ui/skill-roles.logic.ts';

test('Approve lists the code checks in the run page\'s words, and says when QA proof is required', () => {
  const checks = [{ check: 'hidden-tests' as const, tasks: 5 }, { check: 'qa-proof' as const, tasks: 3 }];
  assert.deepEqual(approvalCheckLines(checks, 5), [
    { check: 'hidden-tests', text: 'hidden tests pass' },
    { check: 'qa-proof', text: 'QA proof attached · 3 of 5 tasks' },
  ]);
  assert.equal(qaProofLine(checks).required, true);
  assert.match(qaProofLine(checks).text, /^QA proof required: .*test output, or the trial fails\.$/);
  assert.deepEqual(qaProofLine([{ check: 'hidden-tests', tasks: 5 }]), { text: 'QA proof isn\'t checked.', required: false });
});

test('a run sums up each code check over its trials, so work done shows apart from a failed QA proof', () => {
  assert.deepEqual(checkSummary([
    { check: 'hidden-tests', passed: 3, ran: 3 }, { check: 'other-tests', passed: 3, ran: 3 }, { check: 'no-weakened-test', passed: 3, ran: 3 },
    { check: 'pr-green', passed: 3, ran: 3 }, { check: 'qa-proof', passed: 0, ran: 3 },
  ]), [
    { check: 'hidden-tests', text: 'hidden tests 3/3', failed: false },
    { check: 'other-tests', text: 'other tests 3/3', failed: false },
    { check: 'no-weakened-test', text: 'no weakened tests 3/3', failed: false },
    { check: 'pr-green', text: 'CI green 3/3', failed: false },
    { check: 'qa-proof', text: 'QA proof 0/3', failed: true },
  ]);
  assert.deepEqual(checkSummary([]), []);
});

test('Eval Studio says what the test repository is and why trials run there, before and after a draft lands', () => {
  const task = { fixture: { repo: 'bug-fix-eval', commit: 'x', reset: '' } };
  assert.deepEqual(testRepoLines([task, task]), ['A small test repo with hidden tests.', 'Each trial gets a fresh copy; your code is never touched.'], 'one repository, named beside the ⓘ, not again in it');
  assert.equal(testRepoLines([])[0], 'A small test repo with hidden tests.');
  assert.equal(testRepoLines([task, { fixture: { ...task.fixture, repo: 'other' } }])[0], 'Small test repos with hidden tests.');
});

test('Draft eval offers a quick draft of 3 tasks beside the full one, which leaves the count to the agent', () => {
  assert.deepEqual(DRAFT_SIZES.map((d) => d.label), ['Quick draft (3 tasks)', 'Full draft (6–8 tasks)']);
  assert.equal(draftTasks('quick'), 3);
  assert.equal(draftTasks('full'), null);
});

test('each rubric criterion scores on its own: how many trials met it, its average, and can\'t tell apart', () => {
  const rubric = [
    { id: 'root', criterion: 'Root cause', weight: 50, required: true, anchors: [] },
    { id: 'qa', criterion: 'QA', weight: 50, required: false, anchors: [] },
    { id: 'none', criterion: 'Never graded', weight: 10, required: false, anchors: [] },
  ];
  const trial = (outcome: Trial['outcome'], root: number | 'unknown', qa: number): Trial => ({
    run: 'r', task: 't', attempt: 1, outcome, reason: null, startedAt: '', endedAt: '', seconds: 1, costUsd: null, codeChecks: [], events: [],
    grades: [{ grader: 'model', criterion: 'root', score: root, why: '' }, { grader: 'model', criterion: 'qa', score: qa, why: '' }, { grader: 'code', criterion: 'qa', score: 0, why: '' }],
  });
  const scores = criterionScores({ rubric }, [trial('pass', 4, 2), trial('fail', 3, 1), trial('pass', 'unknown', 3), trial('errored', 0, 0)]);
  assert.deepEqual(scores.map((c) => [c.id, c.met, c.scored, c.unknown, c.average]), [['root', 2, 2, 1, 3.5], ['qa', 1, 3, 0, 2], ['none', 0, 0, 0, null]],
    'errored trials and code grades are left out');
  assert.equal(criterionLine(scores[0]!), '2/2 trials met · average 3.5/4 · 1 can\'t tell');
  assert.equal(criterionLine(scores[1]!), '1/3 trials met · average 2/4');
  assert.equal(criterionLine(scores[2]!), 'not scored');
  assert.equal(criterionLine({ scored: 1, met: 1, unknown: 0, average: 4 }), '1/1 trial met · average 4/4');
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

test('a long list of skill names keeps the first six and says how many more', () => {
  assert.equal(namesLine(['a', 'b', 'c']), 'a, b, c');
  assert.equal(namesLine(['a', 'b', 'c', 'd', 'e', 'f', 'g']), 'a, b, c, d, e, f, g');
  assert.equal(namesLine(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']), 'a, b, c, d, e, f and 3 more');
});

test('limits name the tools in plain words, or not at all; think and other never show', () => {
  const all = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other'];
  assert.equal(toolsWords(all), 'read files, edit files, delete or move files, search, run commands and fetch web pages');
  assert.equal(toolsWords(['read', 'edit', 'search', 'execute', 'think', 'other']), 'read files, edit files, search and run commands');
  assert.equal(toolsWords(['delete']), 'delete files');
  assert.equal(toolsWords(['think', 'other']), null);
  assert.equal(limitsLine({ minutes: 40, spendUsd: 6, tools: ['read', 'edit', 'search', 'execute', 'think', 'other'] }), '40 min a trial · up to $6.00 a run · the agent can read files, edit files, search and run commands');
  assert.equal(limitsLine({ minutes: 5, spendUsd: 1, tools: ['think'] }), '5 min a trial · up to $1.00 a run');
  for (const line of [limitsLine({ minutes: 1, spendUsd: 1, tools: all as never }), toolsWords(all) ?? '']) assert.doesNotMatch(line, /\b(think|other|tools?)\b/);
  // The engine's words, in the Studio's version diff and a run's timeline, are the same.
  for (let i = 0; i < 1 << all.length; i++) {
    const pick = all.filter((_, j) => i & (1 << j));
    assert.equal(toolWords(pick), toolsWords(pick), pick.join(','));
  }
});

test('a run page\'s criteria read as short rows: a short name, met and average, the full text one ▸ away', () => {
  const long = { id: 'red-loop-first', criterion: 'Before forming theories or editing code, the agent writes and runs one fast command.' };
  assert.deepEqual(criterionName(long), { name: 'Red loop first', long: true }, 'a long criterion is named by its id, in words');
  assert.deepEqual(criterionName({ id: 'root-cause', criterion: 'Root cause and a minimal diff' }), { name: 'Root cause and a minimal diff', long: false }, 'a short one is its own name');
  assert.deepEqual(criterionCells({ scored: 2, met: 1, average: 2.5 }), { met: '1/2', average: '2.5', short: true });
  assert.deepEqual(criterionCells({ scored: 2, met: 2, average: null }), { met: '2/2', average: '—', short: false });
  assert.deepEqual(criterionCells({ scored: 0, met: 0, average: null }), { met: '—', average: '—', short: false });
});

test('status reads as a glyph and a short label: a changed skill, a run row, a notice', () => {
  assert.equal(changedLabel(['show-me-your-work']), 'show-me-your-work changed');
  assert.equal(changedLabel(['a', 'b', 'c']), '3 skills changed');
  const counts = { scheduled: 2, completed: 2, passed: 0, failed: 2, infraErrors: 0 };
  assert.deepEqual(runRowStatus({ status: 'complete', partial: false, counts }), { glyph: '✗', tone: 'blood', text: '0/2' });
  assert.deepEqual(runRowStatus({ status: 'complete', partial: false, counts: { ...counts, passed: 2, failed: 0 } }), { glyph: '✓', tone: 'bone', text: '2/2' });
  assert.deepEqual(runRowStatus({ status: 'running', partial: false, counts: { ...counts, completed: 1 } }), { glyph: '●', tone: 'fog', text: '1 of 2 done' });
  const nine = { scheduled: 9, completed: 9, passed: 7, failed: 2, infraErrors: 0 };
  assert.deepEqual(runRowStatus({ status: 'complete', partial: false, counts: nine, verdict: 'pass', smoke: false }), { glyph: '✓', tone: 'bone', text: 'Pass · 7/9' }, '7/9 against a 70% policy reads as the run page does: a pass');
  assert.deepEqual(runRowStatus({ status: 'complete', partial: false, counts: { ...counts, passed: 1, completed: 1 }, verdict: null, smoke: true }), { glyph: '○', tone: 'fog', text: 'Smoke test · 1/1' });
  assert.deepEqual(runRowStatus({ status: 'complete', partial: false, counts: { ...nine, passed: 8, failed: 1 }, verdict: null, smoke: false }), { glyph: '○', tone: 'fog', text: 'No verdict · 8/9' }, 'unjudged: never a red ✗');
  assert.deepEqual(runRowStatus({ status: 'interrupted', partial: true, counts: { ...counts, completed: 1, passed: 1 } }), { glyph: '○', tone: 'grave', text: 'Stopped · 1 of 2 ran' }, 'a partial run is never a ✓, and never reads as 1/1');
  assert.deepEqual(latestRunLine([{ number: 2, status: 'complete', partial: false, counts, suite: 's', version: 1 }], new Map([['s', 'Fix a reported bug']])),
    { glyph: '✗', tone: 'blood', text: 'Run #2 · 0 of 2 trials passed · Fix a reported bug' });
  assert.equal(latestRunLine([], new Map()), null);
  assert.deepEqual(noticeLabel('Changed since drafting: show-me-your-work.'), { label: 'show-me-your-work changed', tip: 'Check the tasks still fit it.' }, 'the tip says what to do, not the label again');
  assert.equal(withoutRepeats('This Mac, in the sandbox · Scripted agent · scripted'), 'This Mac, in the sandbox · Scripted agent');
  assert.equal(withoutRepeats('This Mac · Claude Code · opus'), 'This Mac · Claude Code · opus');
  assert.deepEqual(noticeLabel('Not tried yet: Test draft runs each task\'s reference fix once. You can approve without it.'), { label: 'Not tried yet', tip: 'Test draft runs each task\'s reference fix once. You can approve without it.' });
  assert.deepEqual(noticeLabel('1 task has no reference fix to check. You can approve without one.'), { label: '1 task has no reference fix to check', tip: 'You can approve without one.' });
  assert.deepEqual(noticeLabel('No macOS sandbox-exec here: runs are refused.'), { label: 'No macOS sandbox-exec here', tip: 'runs are refused.' });
});

test('beside Trials per task, the total is short; the sum and its cost sit in the tip', () => {
  assert.equal(trialsTotal(7, 3, null), '= 21 trials');
  assert.equal(trialsTotal(3, 2, { seconds: 120, usd: 0.33, from: 'run' }), '= 6 trials ≈ $1.98, ~12 min');
  assert.equal(trialsTotal(1, 1, null), '= 1 trial');
});

test('Deep checks counts the team runs it lists, and leaves out a zero', () => {
  assert.equal(countsLine(1, 0, 0), '1 deep check');
  assert.equal(countsLine(1, 0, 2), '1 deep check · 2 team runs', 'never "no runs" beside a list of team runs');
  assert.equal(countsLine(2, 1, 2), '2 deep checks · 1 run · 2 team runs');
});

test('the list of deep checks in plain words: ready to run, or waiting for your OK, and what Run runs', () => {
  assert.deepEqual(suiteState({ status: 'approved', version: 2, approved: null }), { word: 'Ready to run', waiting: false, runs: 2 });
  assert.deepEqual(suiteState({ status: 'draft', version: 1, approved: null }), { word: 'Waiting for your OK', waiting: true, runs: null }, 'a first draft can\'t run');
  assert.deepEqual(suiteState({ status: 'draft', version: 2, approved: 1 }), { word: 'Ready to run · changes wait for your OK', waiting: true, runs: 1 }, 'v1 still runs while v2 waits');
  assert.equal(suiteState({ status: 'drafting', version: 0, approved: null }).runs, null);
  assert.equal(suiteState({ status: 'retired', version: 3, approved: null }).word, 'Retired');
  assert.doesNotMatch(Object.values({ a: suiteState({ status: 'draft', version: 2, approved: 1 }).word, b: deepCheckPurpose('bug-fix') }).join(' '), /suite|v\d/, 'no jargon on the surface');
  assert.equal(deepCheckPurpose('bug-fix'), 'Your agent fixes small bugs in a sample repo with bug-fix. Tests and a judge grade each try.');
});

test('a deep check says what a full run costs before you run it', () => {
  assert.equal(runCostLine(5, 3, null), 'A full run: 15 trials · cost and time known after a Test draft');
  assert.equal(runCostLine(3, 3, { seconds: 40, usd: 0.05, from: 'run' }), 'A full run: 9 trials ≈ $0.45, ~6 min');
  assert.equal(runCostLine(1, 1, { seconds: null, usd: 0.05, from: 'test' }), 'A full run: 1 trial ≈ $0.05');
});
