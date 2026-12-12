// The words "Does it do the job?" shows (app/renderer/ui/work-test.logic.ts): the Run button's cap, "2/3 done · vs last
// run", why Run is off, and the drafting chat without Skiller's briefs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capLine, chatLines, doneLine, fixOffered, isDirty, runLabel, runOff, vsLine } from '../app/renderer/ui/work-test.logic.ts';
import type { WorkTask, WorkTestView } from '../src/engine/types.ts';

const cap = { tasks: 3, trials: 3, usd: 3, minutesEach: 10 };
const task = (id: string): WorkTask => ({ id, title: `Task ${id}`, prompt: 'Do it.', doneWhen: 'It is done.', repo: null, checks: [] });
const view = (patch: Partial<WorkTestView> = {}): WorkTestView => ({
  skill: 'grill-me', suiteId: 'skill-grill-me', state: 'ready', tasks: [task('a')], digest: 'd', cap, blocked: null, agent: 'Scripted agent',
  draft: { status: 'idle', error: null, summary: null }, chat: { messages: 2, link: null, live: true }, running: null, latest: null, without: null, history: [], ...patch,
});

test('Run says what it approves and its cap: the tasks and the most it spends', () => {
  assert.equal(runLabel(cap), 'Run 3 tasks · ≤ $3');
  assert.equal(runLabel({ ...cap, tasks: 1, trials: 3, usd: 0.05 }), 'Run 1 task · ≤ $0.05');
  assert.equal(capLine(cap), '≤ 10 min each · stops at $3 of agent spend');
});

test('a result reads "2/3 done", against the last run, or as a new baseline that says what changed', () => {
  assert.equal(doneLine({ done: 2, of: 3 }), '2/3 done');
  assert.deepEqual(vsLine({ vsLast: { runId: 'r', number: 1, done: 1, of: 3, delta: 1 }, newBaseline: null }), { text: 'vs last run ▲ +1', tone: 'up' });
  assert.deepEqual(vsLine({ vsLast: { runId: 'r', number: 1, done: 3, of: 3, delta: -1 }, newBaseline: null }), { text: 'vs last run ▼ −1', tone: 'down' });
  assert.deepEqual(vsLine({ vsLast: null, newBaseline: 'tasks changed' }), { text: 'tasks changed: new baseline', tone: 'same' });
  assert.deepEqual(vsLine({ vsLast: null, newBaseline: 'agent changed' }), { text: 'agent changed: new baseline', tone: 'same' });
  assert.equal(vsLine({ vsLast: null, newBaseline: null }), null);
});

test('Fix it shows on a result with the skill whose tasks are not all done, until the skill changes', () => {
  const t = (outcome: 'pass' | 'fail' | 'errored' | 'not-run') => ({ id: outcome, title: outcome, outcome, why: null });
  const r = { mode: 'with' as const, done: 2, of: 3, edited: false, tasks: [t('pass'), t('pass'), t('fail')] };
  assert.equal(fixOffered(r), true);
  assert.equal(fixOffered({ ...r, done: 3 }), false, 'all done: nothing to fix');
  assert.equal(fixOffered({ ...r, edited: true }), false, 'edited since: run it again first');
  assert.equal(fixOffered({ ...r, mode: 'without' }), false, 'a run without the skill fixes nothing');
  assert.equal(fixOffered({ ...r, done: 0, of: 0, tasks: [] }), false);
  assert.equal(fixOffered({ ...r, done: 1, tasks: [t('pass'), t('not-run'), t('not-run')] }), false, 'cancelled with nothing failed: nothing to fix');
  assert.equal(fixOffered({ ...r, done: 0, tasks: [t('errored'), t('errored'), t('errored')] }), false, 'errors give the agent nothing to fix');
});

test('Run waits for saved edits, a run going, the agent, and says why it can\'t run here', () => {
  assert.equal(runOff(view(), false), null);
  assert.equal(runOff(view(), true), 'Save your edits first.');
  assert.equal(runOff(view({ state: 'running' }), false), 'A run is going.');
  assert.equal(runOff(view({ state: 'drafting' }), false), 'The agent is still on the tasks.');
  assert.equal(runOff(view({ blocked: 'No sandbox here.' }), false), 'No sandbox here.');
  assert.equal(isDirty([task('a')], [{ ...task('a'), doneWhen: 'Changed.' }]), true);
  assert.equal(isDirty([task('a')], [task('a')]), false);
});

test('the chat shows your requests and the agent\'s words, not Skiller\'s briefs or the JSON', () => {
  const lines = chatLines([
    { role: 'user', text: '[skiller:work-draft] Write 3 tasks…\n```skiller-context\n{}\n```' },
    { role: 'assistant', text: 'Drafted 3 tasks.\n\n```skiller-work\n{"tasks": []}\n```' },
    { role: 'user', text: '[skiller:work-revise] Change these…\n```skiller-work\n{}\n```\nRequest: Make the last one shorter' },
    { role: 'tool', text: 'Read target/grill-me/SKILL.md' },
  ]);
  assert.deepEqual(lines, [
    { who: 'you', text: 'Draft three tasks.' },
    { who: 'agent', text: 'Drafted 3 tasks.' },
    { who: 'you', text: 'Make the last one shorter' },
  ]);
});
