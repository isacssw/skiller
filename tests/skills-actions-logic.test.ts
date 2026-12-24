// What the Skills screen offers and says around installs, Sync, the drawer and the sidebar's scan line.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InstallRow, Plan, PlannedOp } from '../src/engine/types.ts';
import { checkedAgo, rescanTip } from '../app/renderer/shell/nav.logic.ts';
import { DRAWER_LAYOUT, drawerLayout, installAction, installHint, isDrawerLayout, removeAsks } from '../app/renderer/screens/skills/skills.logic.ts';
import { syncButton, syncConfirm, syncGroups } from '../app/renderer/screens/skills/sync.logic.ts';
import { repoWarning } from '../app/renderer/ui/plan.logic.ts';
import { splitFrontmatter } from '../app/renderer/ui/markdown.logic.ts';

const row = (over: Partial<InstallRow>): InstallRow => ({ dest: 'claude-code', label: 'Claude Code', path: '/Users/you/.claude/skills/tdd', state: 'linked', managed: false, note: null, ...over });

test('an agent row offers Remove only where removing is safe and does what it says', () => {
  assert.equal(installAction(row({ state: 'linked' }), false), 'remove');
  assert.equal(installAction(row({ state: 'copied' }), false), 'remove', 'a copy of its own goes to the Trash');
  assert.equal(installAction(row({ state: 'drifted' }), false), null, 'a drifted copy holds edits: Resolve first');
  assert.equal(installAction(row({ state: 'source' }), false), null, 'the skill itself: Delete takes it');
  assert.equal(installAction(row({ state: 'via', note: 'loads it from ~/.agents/skills' }), false), null);
  assert.equal(installAction(row({ state: 'linked', note: 'synced from claude.ai' }), false), null);
  assert.equal(installAction(row({ state: 'missing' }), false), 'install');
  assert.equal(installAction(row({ state: 'missing' }), true), null, 'the agent ships its own skill of that name');
  assert.equal(installAction(row({ state: 'missing', dest: 'shared', label: '~/.agents' }), false), null);
});

test('a row without Remove says why, in a few words', () => {
  assert.equal(installHint(row({ state: 'via', note: 'loads it from ~/.agents/skills' })), 'It reads ~/.agents/skills. Remove it there to stop it here.');
  assert.equal(installHint(row({ state: 'source' })), 'The skill itself lives here. Delete removes it.');
  assert.equal(installHint(row({ note: 'synced from claude.ai' })), 'Remove it on claude.ai.');
  assert.equal(installHint(row({ state: 'linked' })), null);
});

const link = (skill: string, dest: 'codex' | 'cursor', target: string): PlannedOp => ({
  kind: 'link', path: `/Users/you/.${dest}/skills/${skill}`, to: `/Users/you/src/${skill}`, skill, target,
  effect: { type: 'install', dest, path: `/Users/you/.${dest}/skills/${skill}`, how: 'link' },
} as PlannedOp);

test('Sync groups its links per agent, with what it leaves alone apart', () => {
  const skip = { kind: 'skip', path: null, reason: 'Codex has its own pdf.', skill: 'pdf', target: 'Codex' } as PlannedOp;
  const { groups, left } = syncGroups({ ops: [link('notes', 'codex', 'Codex'), link('notes', 'cursor', 'Cursor'), link('standup', 'codex', 'Codex'), skip] } as Pick<Plan, 'ops'>);
  assert.deepEqual(groups.map((g) => [g.label, g.folder, g.links.map((l) => l.skill)]), [
    ['Codex', '/Users/you/.codex/skills', ['notes', 'standup']],
    ['Cursor', '/Users/you/.cursor/skills', ['notes']],
  ]);
  assert.deepEqual(left, [skip]);
  assert.equal(syncButton([{ label: 'Claude Code', missing: [] }, { label: 'Codex', missing: ['notes'] }]), 'Add 1 skill to Codex');
  assert.equal(syncButton([{ label: 'Cursor', missing: ['notes', 'pdf'] }, { label: 'Codex', missing: ['notes'] }]), 'Add 2 skills to 2 agents', 'a skill two agents miss is one skill');
  assert.equal(syncButton([{ label: 'Codex', missing: [] }]), null, 'nothing missing, no button');
  assert.equal(syncConfirm(0), 'Pick an agent');
  assert.equal(syncConfirm(1), 'Add 1 link');
  assert.equal(syncConfirm(4), 'Add 4 links');
});

test('the sidebar says when skills were read, as people say it, and what Rescan reads', () => {
  const at = '2026-12-11T10:00:00.000Z';
  const t = Date.parse(at);
  assert.equal(checkedAgo(at, t + 20_000), 'Skills checked just now');
  assert.equal(checkedAgo(at, t + 2 * 60_000), 'Skills checked 2 min ago');
  assert.equal(checkedAgo(at, t + 3 * 3600_000), 'Skills checked 3 h ago');
  assert.equal(checkedAgo(at, t + 2 * 86_400_000), 'Skills checked 2 d ago');
  assert.equal(checkedAgo(at, t - 5000), 'Skills checked just now', 'a clock a little behind is not "in the future"');
  assert.equal(rescanTip([
    { path: '/Users/you/.claude/skills', exists: true, kind: 'user' },
    { path: '/Users/you/.claude/skills', exists: true, kind: 'user' },
    { path: '/Users/you/.codex/skills', exists: false, kind: 'user' },
    { path: '/Users/you/.claude/plugins/marketplaces', exists: true, kind: 'catalog' },
  ], '/Users/you'), 'Read your skills again from:\n~/.claude/skills', 'each folder once, only folders that are there, no catalogs');
});

test('the drawer layout: split by default; the list stays for split and overlay, and gives way to a full page', () => {
  assert.equal(DRAWER_LAYOUT, 'split');
  assert.ok(isDrawerLayout('overlay') && isDrawerLayout('page') && !isDrawerLayout('sideways') && !isDrawerLayout(null));
  assert.match(drawerLayout('split').list, /max-\[1100px\]:hidden/, 'split: the list hides only in a narrow window');
  assert.equal(drawerLayout('overlay').list, '', 'overlay: the list stays under it');
  assert.equal(drawerLayout('page').list, 'hidden', 'page: the skill takes the screen');
  for (const l of ['split', 'overlay', 'page'] as const) {
    assert.doesNotMatch(drawerLayout(l).aside, /transition-\[width\]|w-\[min\(720px/, `${l}: one width, never wider mid-action`);
    assert.match(drawerLayout(l).aside, /overflow-hidden/, `${l}: the drawer itself never scrolls: its header and tabs stay put`);
    assert.match(drawerLayout(l).body, /overflow-y-auto/, `${l}: the body under the tabs scrolls on its own, so nothing slides under them`);
    assert.match(drawerLayout(l).body, /scrollbar-gutter:stable/, `${l}: a scrollbar showing never rewraps the body`);
  }
});

test('a delete inside a git repo says what the repo sees; a copy that is the repo says its history goes too', () => {
  assert.equal(repoWarning({ path: '/Users/you/src/stack/skills/tdd', repo: '/Users/you/src/stack', dirty: false }, '/Users/you'),
    '~/src/stack/skills/tdd is in the git repo ~/src/stack. It shows there as deleted.');
  assert.equal(repoWarning({ path: '/Users/you/src/tdd', repo: '/Users/you/src/tdd', dirty: true }, '/Users/you'),
    '~/src/tdd is a git repo: all of it, its history included, goes to the Trash. It has uncommitted changes.');
});

test('frontmatter blocks keep their paragraphs across blank lines', () => {
  const md = '---\nname: notes\nwhen: >\n  first line\n  goes on\n\n  second paragraph\nraw: |\n  a\n\n  b\nnext: kept\n---\nBody\n';
  const { frontmatter, body } = splitFrontmatter(md);
  assert.deepEqual(frontmatter, [
    { key: 'name', value: 'notes' },
    { key: 'when', value: 'first line goes on\nsecond paragraph' },
    { key: 'raw', value: 'a\n\nb' },
    { key: 'next', value: 'kept' },
  ]);
  assert.equal(body, 'Body\n');
});

test('a row\'s Remove runs at once only when it removes that one install; anything more asks first', () => {
  const unlink: PlannedOp = { kind: 'unlink', path: '/Users/you/.codex/skills/tdd', to: '/Users/you/src/stack/skills/tdd', skill: 'tdd', target: 'Codex' };
  const skip: PlannedOp = { kind: 'skip', path: '/Users/you/.cursor/skills/tdd', reason: 'Already gone.', skill: 'tdd', target: 'Cursor' };
  const kept = 'Its folder stays in ~/src/stack/skills/tdd.';
  assert.equal(removeAsks({ ops: [unlink, skip], notes: [kept], workflows: [], repos: [], kept: '~/src/stack/skills/tdd' }), false, 'one link, the source stays: no question');
  assert.equal(removeAsks({ ops: [unlink, { ...unlink, path: '/Users/you/.claude/skills/tdd', target: 'Claude Code' }], notes: [kept], workflows: [], repos: [] }), true, 'a second agent goes too');
  assert.equal(removeAsks({ ops: [unlink], notes: [kept, 'Codex and Cursor read it from there, so they stop too.'], workflows: [], repos: [], kept: '~/src/stack/skills/tdd' }), true, 'other agents stop: it says so first');
  assert.equal(removeAsks({ ops: [unlink], notes: [], workflows: ['bald-mode'], repos: [] }), true, 'a skill that calls it loses it');
});

test('a row\'s Remove asks first when the copy it trashes sits in a git repo', () => {
  const trash: PlannedOp = { kind: 'trash', path: '/Users/you/.codex/skills/tdd', skill: 'tdd', target: 'Codex' };
  assert.equal(removeAsks({ ops: [trash], notes: [], workflows: [], repos: [{ path: trash.path, repo: '/Users/you/.codex', dirty: false }] }), true);
  assert.equal(removeAsks({ ops: [trash], notes: [], workflows: [], repos: [] }), false);
});
