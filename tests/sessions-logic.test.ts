// Sessions as a person reads it: the answer over the list, the days, what needs a look and the one thing that fixes it,
// a session's timeline, and what an agent said it followed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agentsLine, answer, askFix, byDay, chips, dayLabel, firstToCheck, fixGoal, foldTimeline, followCard, followedCounts, followedOf, isHomeSkill, lasted, loadLine, newestOnly, openMisses, openRepeats, orderSteps, readerName, restOfTest, reviewLine, reviewSays,
  rowCheck, rowMeta, timeOf, unmetLooks, viaWords, type SkillNow, type TimelineItem,
} from '../app/renderer/screens/sessions/sessions.logic.ts';
import type { FollowedStep, FollowedView, MissFinding, ReceiptRow, RepeatFinding, SessionReviewView, UnmetAsk } from '../src/engine/types.ts';

const NOW = new Date(2026, 11, 22, 15, 0);
const at = (day: number, hour = 9, minute = 0): string => new Date(2026, 11, day, hour, minute).toISOString();
const row = (id: string, extra: Partial<ReceiptRow> = {}): ReceiptRow => ({
  id, agent: 'claude-code', agentLabel: 'Claude Code', title: `Session ${id}`, project: 'web', cwd: '/Users/you/src/web', startedAt: at(22), endedAt: at(22, 10), startedBy: 'you',
  prompts: 1, offered: 3, loaded: [], unmet: [], ...extra,
});
const ask = (skill: string, why: UnmetAsk['why'], when: string | null = at(22)): UnmetAsk => ({ skill, why, at: when, quote: `use ${skill} for this` });
const load = (skill: string, extra: Partial<ReceiptRow['loaded'][number]> = {}): ReceiptRow['loaded'][number] => ({ skill, via: 'tool', at: null, yours: true, ...extra });
const skills = (...list: [string, Partial<SkillNow>?][]): Map<string, SkillNow> => new Map(list.map(([name, now]) => [name, { loading: 'automatic', agents: ['Claude Code', 'Codex'], ...now }]));

test('the answer is one sentence about your sessions, and your agents\' sessions are one count under it', () => {
  assert.deepEqual(answer({ yours: 14, withSkill: 8 }), { strong: '8', rest: 'of 14 sessions used a skill' });
  assert.deepEqual(answer({ yours: 1, withSkill: 1 }), { strong: '1', rest: 'of 1 session used a skill' });
  assert.deepEqual(answer({ yours: 3, withSkill: 0 }), { strong: 'None', rest: 'of 3 sessions used a skill' }, 'none is said in a word, not as a zero');
  assert.equal(answer({ yours: 0, withSkill: 0 }), null, 'no session: the empty state speaks');
  assert.equal(agentsLine(212), 'Another 212 were started by your agents.');
  assert.equal(agentsLine(1), 'Another one was started by an agent.');
  assert.equal(agentsLine(0), null);
});

test('sessions group by the day they started, named as you would say it', () => {
  assert.equal(dayLabel(at(22), NOW), 'Today');
  assert.equal(dayLabel(at(21, 23, 59), NOW), 'Yesterday');
  assert.match(dayLabel(at(18), NOW), /18/, 'an older day by its date');
  assert.equal(dayLabel(null, NOW), 'No date');
  assert.equal(dayLabel('not a time', NOW), 'No date');
  const days = byDay([row('a'), row('b', { startedAt: at(22, 8) }), row('c', { startedAt: at(21) }), row('d', { startedAt: null, endedAt: at(21) })], NOW);
  assert.deepEqual(days.map((d) => [d.label, d.rows.map((r) => r.id)]), [['Today', ['a', 'b']], ['Yesterday', ['c', 'd']]], 'a log with no start goes by its end');
  assert.equal(timeOf(null), '');
});

test('a row says where it ran, shows your skills first, and counts the rest', () => {
  assert.equal(rowMeta(row('a')), 'web · Claude Code');
  assert.equal(rowMeta(row('a', { project: null })), 'Claude Code');
  const c = chips([load('run', { yours: false }), load('tdd'), load('architect'), load('deslop'), load('grill-me')]);
  assert.deepEqual(c.shown.map((l) => l.skill), ['tdd', 'architect', 'deslop']);
  assert.equal(c.more, 2);
  assert.deepEqual(chips([]), { shown: [], more: 0 });
  assert.equal(viaWords('command'), 'you typed it');
  assert.equal(viaWords('tool'), 'the agent picked it');
  assert.equal(viaWords('file'), 'it opened the file');
});

test('an ask that went nowhere names the real reason and goes to the place that fixes it', () => {
  const claude = row('a');
  const codex = row('b', { agent: 'codex', agentLabel: 'Codex' });
  assert.deepEqual(askFix(ask('why', 'hidden'), codex, { loading: 'automatic', agents: ['Claude Code'] }),
    { why: "It isn't installed for Codex.", fix: { label: 'Add to Codex', select: { name: 'why', tab: 'installs' } } });
  assert.deepEqual(askFix(ask('orphan', 'hidden'), claude, { loading: 'asked', agents: ['Claude Code'] }),
    { why: 'It loads only when you type /orphan.', fix: { label: 'Edit skill', select: { name: 'orphan', tab: 'content', edit: true } } });
  assert.equal(askFix(ask('orphan', 'hidden'), codex, { loading: 'asked', agents: ['Codex'] }).why, 'It loads only when you type $orphan.', 'Codex names skills with $');
  assert.equal(askFix(ask('orphan', 'hidden'), codex, { loading: 'asked', agents: ['Claude Code'] }).fix.label, 'Add to Codex', 'not installed comes first: naming it would not help');
  assert.deepEqual(askFix(ask('tdd', 'ignored'), claude, { loading: 'automatic', agents: ['Claude Code'] }), { why: null, fix: { label: 'Test it', select: { name: 'tdd', tab: 'check' } } }, 'shown and not loaded: its test answers why');
  assert.equal(askFix(ask('tdd', 'ignored'), claude, { loading: 'automatic', agents: [] }).fix.label, 'Test it', 'the log shows the agent had it');
});

test('needs a look: once per skill and agent, newest first, and never one that is over or gone', () => {
  const looks = unmetLooks([
    row('new', { unmet: [ask('tdd', 'ignored', at(22))] }),
    row('mid', { unmet: [ask('orphan', 'hidden', at(21))], startedAt: at(21) }),
    row('old', { unmet: [ask('tdd', 'hidden', at(20)), ask('deleted-skill', 'hidden', at(20))], startedAt: at(20) }),
    row('codex', { agent: 'codex', agentLabel: 'Codex', unmet: [ask('tdd', 'unknown', at(19))], startedAt: at(19) }),
  ], skills(['tdd'], ['orphan', { loading: 'asked' }]));
  assert.deepEqual(looks.map((l) => [l.skill, l.session, l.what]), [
    ['tdd', 'new', "You asked for tdd in 2 sessions. Claude Code saw it and didn't load it."],
    ['orphan', 'mid', "You asked for orphan. Claude Code couldn't see it."],
    ['tdd', 'codex', 'You asked for tdd. It never loaded.'],
  ]);
  const later = [row('fixed', { loaded: [load('tdd', { at: at(22) })] }), row('asked', { startedAt: at(20), unmet: [ask('tdd', 'hidden', at(20))] })];
  assert.deepEqual(unmetLooks(later, skills(['tdd'])), [], 'it has loaded since: nothing to do');
  const before = [row('asked', { unmet: [ask('tdd', 'hidden', at(22))] }), row('worked', { startedAt: at(20), loaded: [load('tdd', { at: at(20) })] })];
  assert.equal(unmetLooks(before, skills(['tdd'])).length, 1, 'an older load does not hide a newer miss');
  const other = [row('codex', { agent: 'codex', agentLabel: 'Codex', loaded: [load('tdd', { at: at(22) })] }), row('asked', { startedAt: at(20), unmet: [ask('tdd', 'hidden', at(20))] })];
  assert.equal(unmetLooks(other, skills(['tdd'])).length, 1, 'nor does another agent loading it');
  assert.deepEqual(unmetLooks([], skills()), []);
});

const miss = (id: string, extra: Partial<MissFinding> = {}): MissFinding => ({ id, kind: 'miss', session: 'a', at: null, project: null, skill: 'deslop', prompt: 'clean this up', quote: 'clean this up', why: '', right: null, inTest: false, ...extra });
const repeat = (id: string, name: string, extra: Partial<RepeatFinding> = {}): RepeatFinding => ({ id, kind: 'repeat', title: 'release notes', why: '', sessions: [], suggested: { name, description: 'Write them.' }, right: null, ...extra });
const review = (extra: Partial<SessionReviewView> = {}): SessionReviewView => ({
  status: 'done', error: null, judge: 'Claude Code', startedAt: at(22), endedAt: at(22), costUsd: null, days: 30, read: { prompts: 84, sessions: 21 }, misses: [], repeats: [], verdicts: { right: 0, wrong: 0 }, blocked: null, ...extra,
});

test('a finding leaves once you marked it wrong, put it in the test, or made the skill', () => {
  assert.deepEqual(openMisses({ misses: [miss('1'), miss('2', { right: false }), miss('3', { inTest: true }), miss('4', { right: true })] }).map((m) => m.id), ['1', '4']);
  assert.deepEqual(openRepeats({ repeats: [repeat('1', 'release-notes'), repeat('2', 'tdd'), repeat('3', 'other', { right: false })] }, skills(['tdd'])).map((r) => r.id), ['1']);
});

test('the review says what it read, and says so plainly when it found nothing', () => {
  const day = () => 'Dec 22';
  assert.equal(reviewLine(review({ misses: [miss('1')] }), day), 'Claude Code read 84 prompts on Dec 22.');
  assert.equal(reviewLine(review({ read: { prompts: 1, sessions: 1 } }), day), 'Claude Code read 1 prompt on Dec 22: no missed skills.');
  assert.equal(reviewLine(review({ status: 'cancelled' }), day), 'Review cancelled.');
  assert.equal(reviewLine(review({ status: 'cancelled', error: 'T3 Code may still finish its turn.' }), day), 'T3 Code may still finish its turn.');
  assert.equal(reviewLine(review({ status: 'running' }), day), null, 'running and failed have their own line');
  assert.equal(reviewLine(review({ verdicts: { right: 0, wrong: 1 } }), day), 'Claude Code read 84 prompts on Dec 22.', 'one you marked wrong was still found');
  assert.equal(reviewSays(review({ status: 'none' })), false, 'never run: nothing on screen');
  assert.equal(reviewSays(review({ status: 'failed' })), true);
});

test('the agent that reads is named as Settings has it', () => {
  const agents = [{ id: 'claude-code', name: 'Claude Code' }] as never;
  assert.equal(readerName({ backend: 'acp', agent: 'claude-code', agents }), 'Claude Code');
  assert.equal(readerName({ backend: 't3', agent: 'claude-code', agents }), 'T3 Code');
  assert.equal(readerName({ backend: 'acp', agent: 'gone', agents }), null);
  assert.equal(readerName(undefined), null);
});

test('how long a session went, and nothing when the log does not say', () => {
  assert.equal(lasted(at(22, 9), at(22, 9, 12)), '12 min');
  assert.equal(lasted(at(22, 9), at(22, 11, 5)), '2 h 5 min');
  assert.equal(lasted(at(22, 9), at(22, 10)), '1 h');
  assert.equal(lasted(at(22, 9), at(22, 9)), null);
  assert.equal(lasted(null, at(22, 9)), null);
});

test('a long run of prompts folds; loads, unmet asks and the prompt before each stay', () => {
  const p = (text: string): TimelineItem => ({ kind: 'prompt', text, at: null });
  const l: TimelineItem = { kind: 'load', skill: 'tdd', via: 'tool', at: null };
  const u: TimelineItem = { kind: 'unmet', ask: ask('orphan', 'hidden') };
  const shape = (items: TimelineItem[]) => foldTimeline(items).map((r) => (r.kind === 'more' ? `${r.items.length} more` : r.item.kind === 'prompt' ? r.item.text : r.item.kind));
  assert.deepEqual(shape([p('first'), p('a'), p('b'), p('c'), p('before'), l, p('d'), p('e'), p('asks'), u]), ['first', '3 more', 'before', 'load', 'd', 'e', 'asks', 'unmet'], 'two prompts are not worth a fold');
  assert.deepEqual(shape([p('only')]), ['only']);
  assert.deepEqual(foldTimeline([]), []);
});

const step = (instruction: string, result: FollowedStep['result']): FollowedStep => ({ instruction, result, evidence: null });
const followed = (skill: string, when: string, status: FollowedView['status'] = 'done'): FollowedView => ({ skill, status, error: null, judge: 'Claude Code', at: when, costUsd: null, steps: [], skillChanged: false });

test('did it follow the skill: the newest answer, skips first, and a fix that names them', () => {
  assert.equal(followedOf({ followed: [followed('tdd', at(20)), followed('tdd', at(22), 'running'), followed('deslop', at(22))] }, 'tdd')?.status, 'running');
  assert.equal(followedOf({ followed: [] }, 'tdd'), undefined);
  const steps = [step('Run the suite', 'done'), step('Refactor', 'unclear'), step('Write a failing test.', 'skipped'), step('Keep it small', 'done')];
  assert.deepEqual(orderSteps(steps).map((s) => s.instruction), ['Write a failing test.', 'Refactor', 'Run the suite', 'Keep it small']);
  assert.deepEqual(followedCounts(steps).map((c) => c.text), ['2 done', '1 skipped', '1 unclear']);
  assert.deepEqual(followedCounts([step('Run the suite', 'done')]).map((c) => c.text), ['1 done'], 'nothing skipped is not said');
  assert.equal(fixGoal(steps), 'A session skipped “Write a failing test”. Make that harder to miss.');
  assert.equal(fixGoal([step('One', 'skipped'), step('Two', 'skipped')]), 'A session skipped “One” and “Two”. Make that harder to miss.');
});

test('a card shows the last answer under a later check that runs, failed or was cancelled', () => {
  const steps = [step('Run the suite', 'done'), step('Refactor', 'skipped')];
  const card = (f: Partial<FollowedView> | undefined, home = true, blocked = false) => followCard(f && { ...followed('tdd', at(22)), ...f }, { home, blocked });
  assert.deepEqual(card(undefined), { answered: false, running: false, action: 'check', again: false, trouble: null, note: null });
  assert.equal(card(undefined, true, true).action, null, 'no agent: nothing to press');
  assert.deepEqual(card({ steps }), { answered: true, running: false, action: 'fix', again: true, trouble: null, note: 'Read by Claude Code.' });
  assert.deepEqual(card({ steps, status: 'failed', error: 'The agent stopped.' }), { answered: true, running: false, action: 'fix', again: true, trouble: { text: 'The agent stopped.', failed: true }, note: 'Read by Claude Code.' });
  const again = card({ steps, status: 'running' });
  assert.deepEqual([again.answered, again.running, again.action, again.again], [true, true, null, false]);
  assert.deepEqual([card({ status: 'cancelled' }).action, card({ status: 'cancelled' }).trouble], ['check', { text: 'Cancelled.', failed: false }]);
  assert.deepEqual(card({ steps, status: 'cancelled', error: 'T3 Code may go on.' }).trouble, { text: 'T3 Code may go on.', failed: false });
  assert.equal(card({ steps: [step('Run the suite', 'done')] }).action, null, 'nothing to fix');
});

test('a skill that changed is not fixed twice, and a project\'s or a plugin\'s skill never leads to yours of that name', () => {
  const steps = [step('Refactor', 'skipped')];
  const f = { ...followed('tdd', at(22)), steps };
  assert.deepEqual([followCard({ ...f, skillChanged: true }, { home: true, blocked: false }).action, followCard({ ...f, skillChanged: true }, { home: true, blocked: false }).note], [null, 'The skill has changed since. A new session shows if that helped.']);
  assert.match(followCard({ ...f, judgedOn: 'today' }, { home: true, blocked: false }).note ?? '', /today’s skill/);
  assert.equal(followCard(f, { home: false, blocked: false }).action, null);
  const mine = skills(['tdd']);
  assert.deepEqual([isHomeSkill(load('tdd'), mine), isHomeSkill(load('tdd', { from: 'project' }), mine), isHomeSkill(load('tdd', { from: 'plugin' }), mine), isHomeSkill(load('gone'), mine)], [true, false, false, false]);
  assert.equal(loadLine(load('tdd')), 'The agent picked it');
  assert.equal(loadLine(load('tdd', { via: 'command', from: 'project' })), 'You typed it · this project’s own');
});

test('a row says a check is going, then what it skipped; until the first one, the newest session with a skill of yours leads there', () => {
  const checked = (...list: [string, number | null, boolean?][]): Partial<ReceiptRow> => ({ checked: list.map(([skill, skipped, going = false]) => ({ skill, skipped, going })) });
  assert.equal(rowCheck(row('a')), null);
  assert.equal(rowCheck(row('a', checked(['tdd', 0]))), null, 'followed: nothing needs you');
  assert.deepEqual(rowCheck(row('a', checked(['tdd', 2], ['deslop', 1], ['why', 0]))), { going: false, text: '3 skipped', title: 'Steps skipped: 2 of tdd, 1 of deslop' });
  assert.deepEqual(rowCheck(row('a', checked(['tdd', 2], ['deslop', null, true]))), { going: true });
  const rows = [row('none'), row('tool', { loaded: [load('run', { yours: false })] }), row('mine', { loaded: [load('tdd')] }), row('older', { loaded: [load('tdd')] })];
  assert.equal(firstToCheck(rows), 'mine');
  assert.equal(firstToCheck([...rows, row('b', checked(['tdd', 0]))]), null);
  assert.equal(firstToCheck([row('none')]), null);
});

test('of two reads that overlap, only the one asked for last is shown', () => {
  const ticket = newestOnly();
  const week = ticket();
  assert.equal(week(), true);
  const month = ticket();
  assert.deepEqual([month(), week()], [true, false], 'the slow week comes in after the month: dropped');
});

test('a miss that starts a test leaves the rest to the agent, or to you', () => {
  const p = (id: string) => ({ id, text: id, should: true });
  assert.equal(restOfTest({ prompts: [p('a')], draftBlocked: null, drafting: null }), 'draft');
  assert.equal(restOfTest({ prompts: [p('a')], draftBlocked: 'No agent.', drafting: null }), 'write');
  assert.equal(restOfTest({ prompts: [p('a'), p('b')], draftBlocked: null, drafting: null }), null);
});
