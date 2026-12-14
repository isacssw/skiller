// The chat kit's words and states (app/renderer/ui/chat/chat.logic.ts): an agent's transcript as rows, the working
// clock, the fold of a finished turn, follow-scroll, the composer's keys and a trial's timeline.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatRows, clock, composerKey, eventTone, follow, FOLLOWING, nearEnd, secondsSince, timeline, titleIcon, toolIcon, withoutFences, workedLine, workingFor } from '../app/renderer/ui/chat/chat.logic.ts';

const at = (s: number) => new Date(Date.UTC(2026, 11, 13, 10, 0, s)).toISOString();

test('a transcript reads as turns: your message, one row of the tools used, then the reply', () => {
  const rows = chatRows([
    { role: 'user', runId: 'run-1', text: 'Make the last task shorter', at: at(0) },
    { role: 'tool', runId: 'run-1', text: 'Read SKILL.md\nmore', at: at(3), kind: 'read' },
    { role: 'tool', runId: 'run-1', text: 'Edit tasks.json', at: at(8), kind: 'edit', failed: true },
    { role: 'assistant', runId: 'run-1', text: 'Done.', at: at(12) },
  ], null);
  assert.deepEqual(rows.map((r) => r.kind), ['you', 'work', 'agent']);
  const work = rows[1];
  assert.ok(work?.kind === 'work');
  assert.equal(work.seconds, 12, 'the turn took 12 s, from your message to its last entry');
  assert.deepEqual(work.tools.map((t) => [t.title, t.icon, t.failed, t.open]), [['Read SKILL.md', 'read', false, false], ['Edit tasks.json', 'edit', true, false]]);
  assert.equal(workedLine(work.tools, work.seconds), 'Worked for 12s · 2 tools · 1 failed');
});

test('the turn going now shows its open tools and its reply so far, live', () => {
  const rows = chatRows([
    { role: 'user', runId: 'run-1', text: 'Draft', at: at(0) },
    { role: 'assistant', runId: 'run-1', text: 'Drafted.', at: at(5) },
    { role: 'user', runId: 'run-2', text: 'Again', at: at(9) },
    { role: 'tool', runId: 'run-2', text: 'Read a', at: at(10), kind: 'read' },
  ], { reply: 'Working on **it**', tools: [{ id: 't9', title: 'Run npm test', kind: 'execute' }] });
  assert.deepEqual(rows.map((r) => `${r.kind}${'live' in r && r.live ? '*' : ''}`), ['you', 'agent', 'you', 'work*', 'agent*']);
  const work = rows[3];
  assert.ok(work?.kind === 'work');
  assert.equal(work.seconds, null, 'no time on a turn still going');
  assert.deepEqual(work.tools.map((t) => t.open), [false, true], 'the live tool is the open one, last');
});

test('a surface says messages its own way: a brief Skiller wrote is left out, fenced blocks are taken from replies', () => {
  const rows = chatRows([
    { role: 'user', runId: 'run-1', text: '[skiller:edit] long brief', at: at(0) },
    { role: 'assistant', runId: 'run-1', text: 'Tightened it.\n\n````skiller-skill\n# x\n````\n', at: at(4) },
  ], null, { you: (t) => (t.startsWith('[skiller:') ? null : t), agent: (t) => withoutFences(t) || null });
  assert.deepEqual(rows.map((r) => [r.kind, 'text' in r ? r.text : '']), [['agent', 'Tightened it.']]);
  assert.equal(withoutFences('Here.\n\n```skiller-work\n{"tasks": ['), 'Here.', 'an unclosed fence while it streams');
  assert.equal(withoutFences('Here. ```skil'), 'Here.', 'even before its first line ends');
});

test('tool kinds and titles pick an icon', () => {
  assert.deepEqual(['read', 'edit', 'delete', 'execute', 'search', 'fetch', 'think', null].map(toolIcon), ['read', 'edit', 'edit', 'execute', 'search', 'fetch', 'other', 'other']);
  assert.deepEqual(['Edit test/pager.test.js', 'Read src/a.ts', 'Run npm test', '$ ls', 'Search for x', 'Fetch https://x', 'Think'].map(titleIcon), ['edit', 'read', 'execute', 'execute', 'search', 'fetch', 'other']);
});

test('the working clock: 12s, then 1m 05s, then hours', () => {
  assert.deepEqual([0, 12, 65, 3600 + 180].map(workingFor), ['0s', '12s', '1m 05s', '1h 03m']);
  assert.equal(secondsSince(at(0), Date.parse(at(7))), 7);
  assert.equal(secondsSince(at(9), Date.parse(at(7))), 0, 'never below zero');
  assert.equal(workedLine([{ failed: false }], null), '1 tool', 'no time known: just the tools');
});

test('follow-scroll: scrolling up releases; following comes back only after leaving the end and returning', () => {
  let s = follow(FOLLOWING, 'reachedEnd');
  assert.deepEqual(s, FOLLOWING);
  s = follow(s, 'navigated');
  assert.deepEqual(s, { mode: 'released', atEnd: true });
  assert.deepEqual(follow(s, 'reachedEnd'), s, 'still at the end: stays released');
  s = follow(s, 'leftEnd');
  assert.deepEqual(s, { mode: 'released', atEnd: false });
  assert.deepEqual(follow(s, 'reachedEnd'), FOLLOWING);
  assert.deepEqual(follow(FOLLOWING, 'leftEnd'), FOLLOWING, 'a chunk that pushes the end away does not release');
  assert.equal(nearEnd({ scrollHeight: 1000, scrollTop: 560, clientHeight: 400 }), true, 'within 40 px');
  assert.equal(nearEnd({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 }), false);
});

test('the composer: Enter sends, Shift+Enter breaks a line, IME is left alone, Esc on an empty composer stops', () => {
  const ready = { empty: false, canStop: true, canSend: true };
  assert.equal(composerKey({ key: 'Enter', shiftKey: false, isComposing: false }, ready), 'send');
  assert.equal(composerKey({ key: 'Enter', shiftKey: true, isComposing: false }, ready), null);
  assert.equal(composerKey({ key: 'Enter', shiftKey: false, isComposing: true }, ready), null);
  assert.equal(composerKey({ key: 'Enter', shiftKey: false, isComposing: false }, { ...ready, empty: true }), 'hold', 'empty: nothing to send, no blank line');
  assert.equal(composerKey({ key: 'Enter', shiftKey: false, isComposing: false }, { ...ready, canSend: false }), 'hold');
  assert.equal(composerKey({ key: 'Escape', shiftKey: false, isComposing: false }, { ...ready, empty: true }), 'stop');
  assert.equal(composerKey({ key: 'Escape', shiftKey: false, isComposing: false }, ready), null, 'text in it: Esc leaves the agent alone');
  assert.equal(composerKey({ key: 'Escape', shiftKey: false, isComposing: false }, { ...ready, empty: true, canStop: false }), null);
});

test('a trial timeline: setup folds into one line, a time gutter, blood only for what went wrong', () => {
  const t = timeline([
    { at: at(0), kind: 'setup', text: 'An empty folder', ok: null },
    { at: at(1), kind: 'setup', text: 'Sandbox: writes only here', ok: null },
    { at: at(2), kind: 'skill', text: 'Loaded architect', ok: null },
    { at: at(5), kind: 'tool', text: 'Edit test/pager.test.js', ok: null },
    { at: at(6), kind: 'network', text: 'Refused a connection to x.com', ok: false },
    { at: at(75), kind: 'error', text: 'It crashed', ok: false },
  ], at(0), 'pass');
  assert.deepEqual(t.setup, { line: 'Sandbox ready · 2 steps', steps: ['An empty folder', 'Sandbox: writes only here', 'Refused a connection to x.com'] }, 'on a passing try a refused connection folds in with the setup, unsaid: it changed nothing');
  assert.deepEqual(t.rows.map((r) => [r.at, r.icon, r.tone]), [['0:02', 'skill', 'bone'], ['0:05', 'edit', 'plain'], ['1:15', 'error', 'blood']]);
  const failed = timeline([{ at: at(0), kind: 'setup', text: 'An empty folder', ok: null }, { at: at(6), kind: 'network', text: 'Refused a connection to x.com', ok: false }], at(0), 'fail');
  assert.deepEqual(failed.rows.map((r) => [r.icon, r.tone]), [['network', 'quiet']], 'on a failed try it stays a row: it may be why');
  assert.equal(failed.setup?.line, 'Sandbox ready · 1 step');
  assert.equal(eventTone({ kind: 'refused', ok: false }, 'pass'), 'quiet', 'a refusal on a passing try changed nothing');
  assert.equal(eventTone({ kind: 'refused', ok: false }, 'fail'), 'blood');
  assert.equal(eventTone({ kind: 'check', ok: false }, 'pass'), 'blood');
  assert.equal(clock(at(3), null), '', 'no start: no gutter');
});

test('a skill step that reads the file draws as a read, not as the skill it loads', () => {
  const t = timeline([
    { at: at(1), kind: 'skill', text: 'Read ~/.claude/skills/architect/SKILL.md', ok: null },
    { at: at(2), kind: 'skill', text: 'Loaded architect', ok: null },
  ], at(0), 'pass');
  assert.deepEqual(t.rows.map((r) => [r.icon, r.tone]), [['read', 'bone'], ['skill', 'bone']]);
});

test('a diff numbers each line as its file does: removed lines by the old file, the rest by the new', async () => {
  const { diffLines, numbered } = await import('../app/renderer/ui/diff.logic.ts');
  assert.deepEqual(numbered(diffLines('a\nb\nc', 'a\nB\nc\nd')).map((l) => `${l.kind}:${l.n}`), ['same:1', 'del:2', 'add:2', 'same:3', 'add:4']);
});
