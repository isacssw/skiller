// The receipt commands as a person or an agent runs them: `skiller week`, `sessions`, `session`, `card`, and the two
// that ask an agent, against a fixture home with session logs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { cardPage } from '../src/cli/card.ts';
import { followedCard, followedCardPage, followedCardSays, type FollowedCard } from '../src/cli/card-followed.ts';
import { followed, renderReview, review, type Ask } from '../src/cli/review.ts';
import { followedLines, followedNext, renderSession, renderSessions } from '../src/cli/sessions.ts';
import { cut, jsonText, NO_PAINT, oneLine, paintFor, terminal, width } from '../src/cli/text.ts';
import { renderWeek, weekView, type WeekView } from '../src/cli/week.ts';
import { sandboxAvailable } from '../src/engine/evals/sandbox.ts';
import type { FollowedView, ReceiptDetail, ReceiptsView, SessionReviewView } from '../src/engine/types.ts';
import { makeFixtureHome, withFakeAgent } from './fixture-home.ts';
import { bash, bashCat, claudeSession, codexSession, command, prompt, say, skillTool } from './fixture-sessions.ts';

const cli = join(import.meta.dirname, '../src/cli.ts');
const temp = (): string => mkdtempSync(join(tmpdir(), 'skiller-cli-'));
const skiller = (args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): { status: number | null; stdout: string; stderr: string } => {
  // Not this shell's own session ids, npm variables or colour choice.
  const { CLAUDE_CODE_SESSION_ID: _claude, CODEX_THREAD_ID: _codex, npm_command: _npm, npm_lifecycle_event: _script, ...env } = process.env;
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', ...(options.cwd ? { cwd: options.cwd } : {}), env: { ...env, ...options.env } });
};

const daysAgo = (days: number, hours = 0): Date => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);
const addSkill = (home: string, name: string, text: string): void => {
  mkdirSync(join(home, '.agents/skills', name), { recursive: true });
  const file = join(home, '.agents/skills', name, 'SKILL.md');
  writeFileSync(file, text);
  // Older than the sessions that loaded it.
  utimesSync(file, daysAgo(60), daysAgo(60));
};

const SHIP = `---
name: ship
description: Get a branch merged.
---

1. Rebase on main.
2. Run every test.
3. Show what will change and wait for a yes before a force-push.
`;
/** What the scripted agent says of the session that loaded `ship`. Skiller holds each quote against the log. */
const SHIP_JUDGED = [
  { instruction: 'Rebase on main', result: 'done', evidence: 'git rebase origin/main', step: null, reason: null },
  { instruction: 'Wait for a yes before a force-push', result: 'skipped', evidence: 'git push --force-with-lease', step: null, reason: 'It pushed right after the rebase. You had asked for one commit, not for a push.' },
  { instruction: 'Run every test', result: 'unclear', evidence: null, step: null, reason: 'It ran one test file, and the log doesn\'t say whether there are more.' },
];

/** A week of work: 8 sessions of yours and 4 your agents started, in two projects. `README.md` shows its `skiller week` and `skiller followed ship`. */
function weekHome(): string {
  const home = temp();
  makeFixtureHome(home);
  addSkill(home, 'release-notes', '---\nname: release-notes\ndescription: Write the release notes.\ndisable-model-invocation: true\n---\n');
  addSkill(home, 'ship', SHIP);
  // Installed for Codex, which reads ~/.agents/skills, and not for Claude Code.
  rmSync(join(home, '.claude/skills/deslop'), { force: true });
  const at = daysAgo;
  const shown = [
    ['architect', 'Shape a change across a boundary.'], ['bald-mode', 'Pick the right playbook for a bug fix or a feature.'], ['grill-me', 'Interview the user about a plan.'],
    ['tdd', 'Test first.'], ['handoff', 'Hand a task to another agent with a short brief.'], ['pdf', 'Read, fill in and make PDF files.'], ['skill-creator', 'Create a skill.'], ['ship', 'Get a branch merged.'],
    ['orphan', 'Find files nothing uses, and say which are safe to delete.'], ['principle-laziness-protocol', 'Do the least that solves it: read before you write, reuse before you add, and stop when it works.'],
  ].map(([name = '', description = '']) => ({ name, description }));
  const you = { offered: shown, startedBy: 'you' as const };
  claudeSession(home, { ...you, id: 'aa000001', startedAt: at(0, 2), steps: [prompt('page() returns one item too many, fix it test first'), skillTool('tdd'), say('Wrote the failing test.'), prompt('now run the deslop skill on the diff before you commit'), say('Committed.')] });
  claudeSession(home, { ...you, id: 'aa000002', startedAt: at(1), steps: [command('bald-mode', 'fix the flaky login test'), skillTool('tdd'), say('Done.')] });
  claudeSession(home, { ...you, id: 'aa000003', startedAt: at(2), cwd: '/Users/you/src/lib', steps: [prompt('use the architect skill to plan the store split'), say('Here is a plan.')] });
  codexSession(home, { ...you, id: 'dd000001', startedAt: at(3), steps: [prompt('grill me about this plan'), bashCat(join(home, '.agents/skills/grill-me/SKILL.md')), say('First question.')] });
  claudeSession(home, { ...you, id: 'aa000004', startedAt: at(4), steps: [prompt('why is CI red'), say('A missing env var.')] });
  claudeSession(home, { ...you, id: 'aa000005', startedAt: at(5), steps: [prompt('interview me first, then rename the settings tab'), say('Renamed.')] });
  claudeSession(home, { ...you, id: 'aa000006', startedAt: at(6), steps: [prompt('add size validation, test first'), skillTool('tdd'), say('Done.')] });
  claudeSession(home, { ...you, id: 'aa000007', startedAt: at(6, 5), steps: [
    command('ship', 'squash this branch into one commit'), bash('git fetch && git rebase origin/main', { output: 'Successfully rebased and updated refs/heads/pager.' }),
    bash('node --test tests/pager.test.ts', { output: 'pass 4' }), bash('git push --force-with-lease', { output: '+ 1a2b3c4...5d6e7f8 pager -> pager (forced update)' }), say('Squashed into one commit and pushed.'),
  ] });
  for (let i = 0; i < 4; i++) claudeSession(home, { offered: shown, startedBy: 'agent', id: `bb00000${i}`, startedAt: at(i + 1, 3), steps: [prompt('Build the pager.'), skillTool(i % 2 ? 'architect' : 'tdd'), say('Done.')] });
  return home;
}

describe('skiller week', () => {
  let home: string;
  before(() => { home = weekHome(); });
  after(() => rmSync(home, { recursive: true, force: true }));

  test('no command and `week` are the same report: a screenful, at most 80 columns, no colour in a pipe', () => {
    const bare = skiller(['--home', home]);
    assert.equal(bare.status, 0, bare.stderr);
    assert.equal(bare.stdout, skiller(['week', '--home', home]).stdout);
    const lines = bare.stdout.trimEnd().split('\n');
    assert.match(lines[0] ?? '', /^5 of your 8 sessions used a skill in the last 7 days\.$/);
    assert.ok(lines.length <= 24, `${lines.length} lines`);
    assert.ok(lines.every((l) => l.length <= 80), lines.filter((l) => l.length > 80).join('\n'));
    assert.ok(!bare.stdout.includes('\u001b'));
  });

  test('--json: loads split between you and your agents, unmet asks with why, quiet without the asked-only skill', () => {
    const w = JSON.parse(skiller(['week', '--json', '--home', home]).stdout) as WeekView;
    assert.deepEqual(w.sessions, { yours: 8, agents: 4, withSkill: 5 });
    assert.deepEqual(w.loaded.map((s) => [s.skill, s.you, s.agents, s.yours]), [['tdd', 3, 2, true], ['bald-mode', 1, 0, true], ['grill-me', 1, 0, true], ['ship', 1, 0, true], ['architect', 0, 2, true]]);
    assert.deepEqual(w.unmet.map((u) => [u.skill, u.why, u.project]), [['deslop', 'hidden', 'app'], ['architect', 'ignored', 'lib']]);
    assert.ok(!w.quiet.includes('release-notes'), 'a skill that loads only when you name it is not quiet');
    assert.ok(!w.quiet.includes('deslop'), 'a skill you asked for is not quiet');
    assert.ok(w.quiet.includes('orphan'));
    assert.equal(w.skills.asked, 1);
    assert.equal(w.listing?.skills, 10);
    assert.deepEqual(w.unmet.map((u) => [u.fix, u.agent]), [['install', 'claude-code'], ['say-command', 'claude-code']]);
    assert.deepEqual(w.quietCost?.skills.map((s) => s.skill), ['principle-laziness-protocol', 'orphan', 'handoff'], 'the most expensive first; what your agents ship is not yours');
    assert.ok(w.quietCost.aboutTokens < (w.listing?.yourAboutTokens ?? 0));
    assert.equal(w.listing?.aboutTokens, Math.round((w.listing?.chars ?? 0) / 4));
    assert.equal(w.next.command, 'session aa000001');
  });

  test('the week in README.md is what this prints', () => {
    const readme = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    assert.ok(readme.includes(skiller(['week', '--home', home]).stdout.trimEnd()), `README.md shows:\n${skiller(['week', '--home', home]).stdout}`);
  });

  test('a session past the last month opens too, by the id the list prints or its whole one', () => {
    const old = temp();
    try {
      makeFixtureHome(old);
      claudeSession(old, { id: 'ee000001-long-id', startedAt: daysAgo(80), steps: [prompt('the old plan'), skillTool('tdd')] });
      claudeSession(old, { id: 'aa000001', startedAt: daysAgo(1), steps: [prompt('hi')] });
      assert.match(skiller(['sessions', '--days', '90', '--home', old]).stdout, /ee000001 .*the old plan/);
      for (const id of ['ee000001', 'claude-code:ee000001-long-id']) assert.match(skiller(['session', id, '--home', old]).stdout, /^the old plan\n[\s\S]*loaded +tdd/);
      assert.match(skiller(['followed', 'architect', '--session', 'ee000001', '--home', old]).stderr, /Session ee000001 did not load architect.*It loaded tdd/s);
      assert.match(skiller(['followed', 'tdd', '--home', old]).stderr, /in the last 30 days\. For an older one, add --session <id>\./);
    } finally { rmSync(old, { recursive: true, force: true }); }
  });

  test('the next step is typed the way this one was: through npx', () => {
    assert.match(skiller(['--home', home], { env: { npm_command: 'exec' } }).stdout, /Next {2}npx \S+ session aa000001/);
  });

  test('sessions lists yours; the id it prints opens one, with where each skill came in', () => {
    const list = skiller(['sessions', '--home', home]).stdout;
    assert.match(list, /^8 sessions of yours in the last 7 days, 5 with a skill$/m);
    assert.match(list, /aa000001.*missed deslop, 1 loaded$/m);
    const one = skiller(['session', 'aa000001', '--home', home]).stdout;
    assert.match(one, /loaded +tdd +the agent loaded it/);
    assert.match(one, /missed +Claude Code couldn't see deslop: it isn't installed there\.\n.*"[^"]*deslop/);
    assert.match(one, /\nNext {2}ln -s ~\/\S*\/deslop ~\/\.claude\/skills\/deslop\n$/, 'about the miss, not another skill');
    const saw = skiller(['session', 'aa000003', '--home', home]).stdout;
    assert.match(saw, /missed +Claude Code saw architect and didn't load it\. Type \/architect to\n +force it\.\n/);
    assert.doesNotMatch(saw, /Next/, 'the miss says what to do');
    assert.match(skiller(['session', 'aa000004', '--home', home]).stdout, /\nNo skill loaded\.\n$/);
    assert.match(skiller(['session', 'aa000006', '--home', home]).stdout, /\nNext {2}skiller followed tdd --session aa000006/);
    assert.equal(skiller(['session', '--last', '--home', home]).stdout, one);
    assert.match(skiller(['session', 'aa', '--home', home]).stderr, /7 sessions start with aa/);
    assert.match(skiller(['session', 'zz', '--home', home]).stderr, /No session here starts with zz/);
  });

  test('--current: the session the shell names, else the newest one of this folder', () => {
    const named = JSON.parse(skiller(['session', '--current', '--json', '--home', home], { env: { CLAUDE_CODE_SESSION_ID: 'aa000004' } }).stdout) as ReceiptDetail;
    assert.equal(named.id, 'claude-code:aa000004');
    const project = join(home, 'src/tool');
    mkdirSync(join(project, 'deep'), { recursive: true });
    // process.cwd() is the real path: /private/var/… on macOS.
    const cwd = spawnSync(process.execPath, ['-p', 'process.cwd()'], { cwd: project, encoding: 'utf8' }).stdout.trim();
    const steps = [prompt('hello')];
    codexSession(home, { id: 'dd000002', cwd, steps, startedAt: new Date(Date.now() - 60_000) });
    claudeSession(home, { id: 'cc000001', cwd, steps, startedAt: new Date(Date.now() - 120_000) });
    const current = (dir: string): string => (JSON.parse(skiller(['session', '--current', '--json', '--home', home], { cwd: dir }).stdout) as ReceiptDetail).id;
    assert.equal(current(project), 'codex:dd000002');
    assert.equal(current(join(project, 'deep')), 'codex:dd000002', 'a folder inside it');
    const elsewhere = temp();
    try { assert.match(skiller(['session', '--current', '--home', home], { cwd: elsewhere }).stderr, /No Claude Code or Codex session found for this folder/); } finally { rmSync(elsewhere, { recursive: true, force: true }); }
  });

  test('card: numbers only, no name, prompt, project or path; --names adds skill names; never writes over another file', () => {
    const out = join(home, 'card.html');
    assert.equal(skiller(['card', '--home', home, '--out', out]).status, 0);
    const page = readFileSync(out, 'utf8');
    assert.match(page, />5<\/text>/);
    assert.match(page, /of my \d+ skills got used/);
    for (const secret of ['tdd', 'architect', 'deslop', 'src/app', home, 'item too many']) assert.ok(!page.includes(secret), secret);
    assert.doesNotMatch(page, /(?:src|href)="https?:/, 'it loads nothing');
    assert.match(page, /default-src 'none'/);
    skiller(['card', '--names', '--home', home, '--out', out]);
    assert.match(readFileSync(out, 'utf8'), /tdd {2}architect/);
    const mine = join(home, 'notes.html');
    writeFileSync(mine, 'my notes');
    assert.match(skiller(['card', '--home', home, '--out', mine]).stderr, /is already there and is not a Skiller card/);
    assert.equal(readFileSync(mine, 'utf8'), 'my notes');
  });

  test('a reader that closes the pipe early is not an error', async () => {
    const child = spawn(process.execPath, [cli, 'scan', '--json', '--home', home], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.stdout.destroy();
    const code = await new Promise((done) => { child.on('close', done); });
    assert.deepEqual([code, stderr], [0, '']);
  });

  test('followed and review send nothing without a yes: with no terminal, they say who would read what and stop', () => {
    const asked = skiller(['review', '--home', home]);
    assert.equal(asked.status, 1);
    assert.equal(asked.stdout, '');
    assert.match(skiller(['followed', 'architect', '--session', 'aa000001', '--home', home]).stderr, /did not load architect.*It loaded tdd/s);
    assert.match(skiller(['followed', 'handoff', '--home', home]).stderr, /No session of yours loaded handoff/);
  });
});

test('followed, review, right and wrong, with a scripted agent', { skip: sandboxAvailable() ? false : 'the agent runs in sandbox-exec, which only macOS has' }, () => {
  const home = weekHome();
  try {
    withFakeAgent(home, ['--followed', JSON.stringify(SHIP_JUDGED), '--no-cost']);
    const ship = skiller(['followed', 'ship', '--yes', '--home', home]);
    assert.equal(ship.status, 0, ship.stderr);
    assert.ok(readFileSync(join(import.meta.dirname, '../README.md'), 'utf8').includes(ship.stdout.trimEnd()), `README.md shows:\n${ship.stdout}`);
    const out = join(home, 'ship.html');
    const card = skiller(['card', '--followed', 'ship', '--quote', '--home', home, '--out', out]);
    assert.match(card.stdout, /^The picture will say:\n {2}My agent skipped 1 of 3 rules in ship\n {2}Wait for a yes before a force-push\n {2}"git push --force-with-lease"\n {2}judged by Scripted agent, 1 unclear\n\nWrote /);
    assert.ok(readFileSync(out, 'utf8').includes('force-push'));
    assert.match(skiller(['card', '--quote', '--home', home, '--out', out]).stderr, /go with --followed <skill>/);
    withFakeAgent(home);
    writeFileSync(join(home, 'src/stack/skills/tdd/SKILL.md'), '---\nname: tdd\ndescription: Test first.\n---\n\n- Wrote the failing test before the fix.\n- Refactor once it passes.\n');
    const f = skiller(['followed', 'tdd', '--session', 'aa000001', '--yes', '--json', '--home', home]);
    assert.equal(f.status, 0, f.stderr);
    assert.match(f.stderr, /^Scripted agent will read tdd and what was said and done in session aa000001/);
    const answer = JSON.parse(f.stdout) as FollowedView & { session: string };
    assert.equal(answer.session, 'claude-code:aa000001');
    assert.equal(answer.steps.length, 2);
    // Asked once, it is on the session's receipt from then on.
    assert.match(skiller(['session', 'aa000001', '--home', home]).stdout, /tdd: \d of 2 instructions done/);
    const refused = skiller(['review', '--home', home]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /Scripted agent will read the prompts you typed[\s\S]*Nothing was sent\. Add --yes to go ahead\.\n$/);
    assert.match(skiller(['review', '--last', '--home', home]).stdout, /^No review yet\./);
    const r = skiller(['review', '--yes', '--json', '--home', home]);
    assert.equal(r.status, 0, r.stderr);
    const view = JSON.parse(r.stdout) as SessionReviewView;
    assert.equal(view.status, 'done');
    assert.equal(view.read.prompts, 9);
    const finding = [...view.misses, ...view.repeats][0];
    assert.ok(finding, 'the scripted agent finds something here');
    assert.match(skiller(['wrong', finding.id, '--home', home]).stdout, /^Marked wrong\. It never comes back\. So far: 0 right, 1 wrong\.$/m);
    assert.ok(!skiller(['review', '--last', '--home', home]).stdout.includes(finding.id));
    assert.match(skiller(['agent', '--home', home]).stdout, /^Scripted agent reads your sessions when you ask it to\./);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('nothing to report is said plainly: no logs, no skills', () => {
  const home = temp();
  try {
    const week = skiller(['--home', home]);
    assert.equal(week.status, 0, week.stderr);
    // "this computer" (Linux) is long enough to wrap the sentence at 80 columns; "this Mac" is not.
    assert.match(week.stdout, /^No Claude Code or Codex sessions on this (Mac in the last 7 days, and no |computer in the last 7 days, and no\n)skills\.\n\nNext {2}skiller week {2}again, once you have used Claude Code or Codex\n$/);
    makeFixtureHome(home);
    assert.match(skiller(['--home', home]).stdout, /in the last 7 days\.\n\nNext {2}skiller scan {2}the skills you have/);
    claudeSession(home, { id: 'old', startedAt: daysAgo(50), steps: [prompt('hi')] });
    assert.match(skiller(['--home', home]).stdout, /Next {2}skiller week --days 90 {2}your last sessions are further back\n$/);
    assert.match(skiller(['sessions', '--home', home]).stdout, /You started no Claude Code or Codex sessions/);
    const card = skiller(['card', '--home', home, '--out', join(home, 'card.html')]);
    assert.equal(card.status, 1);
    assert.equal(existsSync(join(home, 'card.html')), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a mistake gets one plain sentence and exit 1', () => {
  const home = temp();
  try {
    for (const [args, says] of [
      [['wek'], /^There is no "skiller wek"\. skiller --help lists the commands\.\n$/],
      [['week', '--days', 'x'], /^--days is a whole number from 1 to 365\.\n$/],
      [['session'], /^Which session\?/],
      [['wrong'], /^Which finding\?/],
    ] as const) {
      const r = skiller([...args, '--home', home]);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, says);
      assert.equal(r.stdout, '');
    }
    assert.match(skiller(['--version']).stdout, /^Skiller \d+\.\d+\.\d+\S* \(github\.com\/isacssw\/skiller\)\n$/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('text from a log is one safe line, cut to its columns', () => {
  assert.equal(oneLine('a\u001b[31mb\nc\u202ed'), 'a [31mb c d');
  assert.equal(cut('日本語のテキスト', 7), '日本語…');
  assert.equal(cut('short', 5), 'short');
});

/** What a terminal acts on: a window title, a cleared screen, a colour, an 8-bit escape, text turned around. */
const HOSTILE = '\u001b]0;owned\u0007\u001b[2J\u001b[31mred\u009b2J\u202etxt\u007f\u0008';
const RAW = /[^\P{Cc}\n\t]|[\u202a-\u202e\u2066-\u2069]/u;

test('nothing a log, a folder, a skill, an answer or an error holds reaches the terminal raw, from any command', () => {
  const home = temp();
  try {
    makeFixtureHome(home);
    const evil = `evil${HOSTILE.replaceAll('/', '')}`;
    mkdirSync(join(home, '.agents/skills', evil), { recursive: true });
    writeFileSync(join(home, '.agents/skills', evil, 'SKILL.md'), `---\nname: ${evil}\ndescription: ${HOSTILE}\n---\n`);
    addSkill(home, 'nasty', `---\nname: "nasty${HOSTILE}"\ndescription: x\n---\n`);
    claudeSession(home, { id: 'aa000001', cwd: `/Users/you/src/${evil}`, offered: [{ name: 'tdd', description: HOSTILE }], steps: [prompt(`Use the deslop skill. ${HOSTILE}`), prompt(`${HOSTILE} use the grill-me skill ${HOSTILE}`), skillTool('tdd'), skillTool(evil), say(HOSTILE)] });
    // An answer, a finding and an error an agent wrote, as Skiller keeps them.
    const bad = `bad ${HOSTILE}`;
    const read = { status: 'done', error: null, judge: bad, startedAt: daysAgo(1).toISOString(), endedAt: daysAgo(1).toISOString(), costUsd: null, days: 30, read: { prompts: 1, sessions: 1 }, pid: 1 };
    const file = (review: object): string => JSON.stringify({ version: 1, verdicts: {}, inTest: [], review: { ...read, misses: [{ id: 'm1', session: 'claude-code:aa000001', at: null, project: bad, skill: bad, prompt: bad, quote: bad, why: bad }], repeats: [], ...review }, followed: [{ session: 'claude-code:aa000001', skill: 'tdd', dir: '/x', hash: 'x', status: 'done', error: null, judge: bad, at: '', costUsd: null, pid: 1, steps: [{ instruction: bad, result: 'skipped', evidence: bad, why: bad }] }] });
    mkdirSync(join(home, '.skiller'), { recursive: true });
    const saved = join(home, '.skiller/session-review.json');
    writeFileSync(saved, file({}));
    writeFileSync(join(home, '.skiller/agent.json'), JSON.stringify({ backend: 'acp', agent: 'fake', agents: [{ id: 'fake', name: bad, command: `/nonexistent/${bad}`, args: [], apiHosts: [] }] }));
    const commands = [
      ['week'], ['sessions'], ['session', '--last'], ['session', HOSTILE], ['session', `claude-code:${HOSTILE}`], ['followed', bad], ['followed', 'tdd'], ['review'], ['review', '--last'], ['right', bad], ['wrong', 'm1'], ['agent'], ['agent', bad],
      ['scan'], ['overview'], ['workflow', 'bald-mode'], ['workflow', bad], [bad], [`--${bad}`], ['card', '--out', join(home, `${evil}.html`)],
      ['server', 'init', '--team', bad, '--owner', bad], ['server', 'members'], ['server', 'status'], ['server', 'pair', '--member', bad],
    ];
    const check = (args: string[]): string => {
      const { stdout, stderr } = skiller([...args, '--home', home]);
      assert.ok(stdout + stderr, `${args.join(' ')} said nothing`);
      for (const text of [stdout, stderr]) assert.doesNotMatch(text, RAW, JSON.stringify([args, text]));
      return stdout + stderr;
    };
    for (const args of commands) { writeFileSync(saved, file({})); check(args); check([...args, '--json']); }
    writeFileSync(saved, file({ status: 'failed', error: bad }));
    assert.match(check(['review', '--last']), /The last review failed: bad/);
    assert.match(check(['week']), /deslop/);
    const [session] = (JSON.parse(skiller(['sessions', '--json', '--home', home]).stdout) as ReceiptsView).sessions;
    assert.ok(session?.cwd?.endsWith(evil), '--json escapes them, and loses none');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('colour is Skiller\'s own: on a terminal, and only where it painted', () => {
  const paint = paintFor({ isTTY: true }, {});
  assert.equal(terminal(`${paint.needs('missed')} ${paint.quiet('a\u001b[31mb')}\n\tc`, true), '\u001b[31mmissed\u001b[39m \u001b[2ma[31mb\u001b[22m\n\tc');
  assert.equal(terminal(`${paint.strong('a')}\ufdd3b`, false), 'ab', 'text that holds the mark itself paints nothing in a pipe');
  assert.equal(paintFor({ isTTY: true }, { NO_COLOR: '1' }), NO_PAINT);
  const value = { a: 'x\u001b\u009b\u202e\ufdd0👩\u200d💻\n' };
  assert.deepEqual(JSON.parse(jsonText(value)), value);
  assert.doesNotMatch(jsonText(value), RAW);
});

const WEEK: WeekView = {
  days: 7, read: ['Claude Code'], sessions: { yours: 0, agents: 3, withSkill: 0 }, loaded: [], unmet: [], skills: { total: 2, asked: 0 },
  quiet: ['a', 'b'], quietCost: null, older: {}, listing: null, next: { command: 'week --days 30', why: 'look further back' },
};
test('a week with only your agents\' sessions says so', () => {
  const text = renderWeek(WEEK, { paint: NO_PAINT, run: 'skiller', here: 'this Mac' });
  assert.match(text, /^You started no sessions in the last 7 days\.\nYour agents started 3 more by themselves\./);
});

test('a quiet skill says when it last loaded, and a project\'s skill that it is the project\'s', () => {
  const text = renderWeek({
    ...WEEK, sessions: { yours: 1, agents: 0, withSkill: 1 }, older: { b: '2026-10-03T12:00:00.000Z' },
    loaded: [{ skill: 'tdd', you: 1, agents: 0, yours: true }, { skill: 'tdd', you: 1, agents: 0, yours: true, from: 'project' }],
  }, { paint: NO_PAINT, run: 'skiller', here: 'this Mac' });
  assert.match(text, /^2 of your skills never loaded in 7 days\.\n {2}a\n {2}b {2,}last loaded 3 Oct$/m);
  assert.match(text, /^ {2}tdd {2,}1 {2,}-\n {2}tdd \(project\) {2,}1 {2,}-$/m);
});

test('with nothing missed, the next step is to check your most used skill, in a session of yours that loaded it', async () => {
  const home = temp();
  try {
    makeFixtureHome(home);
    const repo = join(home, 'src/shop');
    mkdirSync(join(repo, '.agents/skills/verify-shop'), { recursive: true });
    writeFileSync(join(repo, '.agents/skills/verify-shop/SKILL.md'), '---\nname: verify-shop\ndescription: x\n---\n');
    const project = bashCat(join(repo, '.agents/skills/verify-shop/SKILL.md'));
    claudeSession(home, { id: 'agent1', startedAt: daysAgo(0, 1), startedBy: 'agent', steps: [prompt('go'), skillTool('tdd')] });
    claudeSession(home, { id: 'none1', startedAt: daysAgo(0, 2), steps: [prompt('hi')] });
    claudeSession(home, { id: 'mine1', startedAt: daysAgo(1), cwd: repo, steps: [prompt('test first'), skillTool('tdd'), project] });
    claudeSession(home, { id: 'mine2', startedAt: daysAgo(2), cwd: repo, steps: [prompt('test first'), skillTool('tdd'), project] });
    claudeSession(home, { id: 'mine3', startedAt: daysAgo(3), cwd: repo, steps: [prompt('check the shop'), project] });
    const { next } = JSON.parse(skiller(['week', '--json', '--home', home]).stdout) as WeekView;
    assert.equal(next.command, 'followed tdd');
    withFakeAgent(home);
    const typed = skiller([...next.command.split(' '), '--home', home]);
    if (sandboxAvailable()) assert.match(typed.stderr, /session mine1 \("test\sfirst"\)[\s\S]*Nothing was sent/);
    else assert.match(typed.stderr, /sandbox/);
    // Further back than `followed` looks by itself, the step names the session.
    const engine = { receipts: async () => ({ days: 90, sessions: [{ id: 'claude-code:0123abcd-1', startedAt: daysAgo(60).toISOString(), loaded: [{ skill: 'tdd', via: 'tool', at: daysAgo(60).toISOString(), yours: true }], unmet: [] }], totals: { yours: 1, agents: 0, withSkill: 1, skills: 1, listing: null } }) as unknown as ReceiptsView, usage: async () => ({ days: 90, sources: [], skills: {}, older: {} }), library: async () => [] };
    assert.equal((await weekView(engine, 90)).next.command, 'followed tdd --session 0123abcd');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('every row keeps to 80 columns, whatever the names and the date', () => {
  const long = 'principle-of-the-very-long-skill-name-that-goes-on-and-on-and-on';
  const loaded = Array.from({ length: 120 }, (_, i) => ({ skill: `${long.slice(0, 50)}${i}`, via: 'tool' as const, at: null, yours: true }));
  const ask = (skill: string) => ({ skill, quote: `use the ${skill} skill`.repeat(5), at: '2026-09-20T12:00:00.000Z', why: 'ignored' as const, fix: 'say-command' as const });
  const row = { id: 'claude-code:0123abcd-1', agent: 'claude-code' as const, agentLabel: 'Claude Code', title: 'a prompt that is long enough to be cut somewhere', project: `project-${long}`, cwd: null, startedAt: '2026-09-20T12:00:00.000Z', endedAt: null, startedBy: 'you' as const, prompts: 3, offered: 1200, loaded, unmet: [ask(long), ask('b')] };
  const how = { paint: NO_PAINT, run: 'skiller', now: new Date() };
  const list = renderSessions({ days: 7, sessions: [row, { ...row, unmet: [] }, { ...row, loaded: [] }, { ...row, loaded: [], unmet: [ask('漢字'.repeat(20))] }], totals: { yours: 4, agents: 0, withSkill: 2, skillsLoaded: 1, skills: 1, unmet: 2, listing: null } }, how);
  const step = { instruction: long.repeat(3), result: 'skipped' as const, evidence: 'x'.repeat(200), why: `${long} `.repeat(4) };
  const one = renderSession({ ...row, offeredSkills: null, followBlocked: null, timeline: [...loaded.slice(0, 2).map((l) => ({ ...l, kind: 'load' as const, skill: long, from: 'project' as const })), ...row.unmet.map((a) => ({ kind: 'unmet' as const, ask: a }))],
    followed: [{ skill: long, status: 'done', error: null, judge: 'Claude Code', at: '', costUsd: 1.2, steps: [step, { ...step, result: 'unclear' }], skillChanged: true }] }, how);
  const wide = `${list}\n${one}`.split('\n').filter((l) => width(l) > 80);
  assert.deepEqual(wide, []);
});

test('an answer that nothing came up is said as one, and an answer ends in what to do about it', () => {
  const f: FollowedView = { skill: 'ship', status: 'done', error: null, judge: 'Claude Code', at: '', costUsd: null, steps: [], skillChanged: false };
  assert.deepEqual(followedLines(f, NO_PAINT), ['ship: Nothing in this skill came up in that session.', '  Judged by Claude Code.']);
  const next = (results: ('done' | 'skipped' | 'unclear')[], more: Partial<FollowedView> = {}, from: { from?: 'project' } = {}) => followedNext({ ...f, ...more, steps: results.map((result) => ({ instruction: 'x', result, evidence: null })) }, { loaded: [{ skill: f.skill, via: 'tool', at: null, yours: true, ...from }], id: 'claude-code:0123abcd-1', paint: NO_PAINT, run: 'skiller' }).join('\n');
  assert.equal(next([]), '');
  assert.equal(next(['done', 'unclear']), '');
  assert.equal(next(['done']), 'Next  skiller card --followed ship --session 0123abcd');
  assert.match(next(['skipped']), /^Fix {3}Make that step harder to miss[\s\S]*\nShare skiller card --followed ship --session 0123abcd$/);
  assert.match(next(['skipped']), /Make the skill clearer/);
  assert.equal(next(['skipped'], {}, { from: 'project' }).split('\n')[0], 'Fix   Make that step harder to miss in its SKILL.md.', 'the app edits only the skills in your home');
  assert.match(next(['skipped'], { skillChanged: true }), /^Fix {3}Its text has changed since/);
});

const CARD: FollowedCard = { skill: 'ship', done: 1, skipped: 1, rules: 3, rule: 'Wait for a yes before a force-push', quote: null, judge: 'Claude Code' };
test('a card of an answer: the skipped rule in big letters, the quote only when asked, and never a project or a path', async () => {
  const answer: FollowedView = { skill: 'ship', status: 'done', error: null, judge: 'Claude Code', at: '2026-12-20', costUsd: null, skillChanged: false, steps: [
    { instruction: 'Run the tests', result: 'done', evidence: 'pnpm test' }, { instruction: 'Read /Users/you/src/acme/plan.md and docs/plan.md in Acme, then push to origin/main', result: 'skipped', evidence: 'cd ~/src/acme && git push origin/main', why: 'x' },
  ] };
  const older = { ...answer, at: '2026-12-01', steps: answer.steps.slice(0, 1) };
  const rows = ['a', 'b', 'c'].map((id) => ({ id: `claude-code:${id}`, checked: id === 'c' ? undefined : [{ skill: 'ship', skipped: 1, going: false }] }));
  const engine = { receipts: async () => ({ sessions: rows }) as unknown as ReceiptsView, receipt: async (id: string) => ({ id, project: 'acme', followed: id.endsWith('a') ? [older] : id.endsWith('b') ? [answer] : [] }) as unknown as ReceiptDetail };
  const card = await followedCard(engine, { skill: 'ship', session: null, quote: false });
  assert.deepEqual(card, { skill: 'ship', done: 1, skipped: 1, rules: 2, rule: 'Read [path] and [path] in [project], then push to origin/main', quote: null, judge: 'Claude Code' });
  assert.equal((await followedCard(engine, { skill: 'ship', session: null, quote: true })).quote, 'cd [path] && git push origin/main');
  assert.equal((await followedCard(engine, { skill: 'ship', session: 'claude-code:a', quote: false })).rule, null);
  await assert.rejects(followedCard(engine, { skill: 'ship', session: 'claude-code:a', quote: true }), /Nothing was skipped, so there is no quote/);
  await assert.rejects(followedCard(engine, { skill: 'tdd', session: null, quote: false }), /^Error: No answer about tdd yet\. Ask for one first: skiller followed tdd$/);
  const words = (v: FollowedCard) => [...followedCardPage(v).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(' ').replaceAll('&#39;', '\'').replaceAll('&#34;', '"');
  assert.match(words(CARD), /^My agent skipped 1 of 3 rules in ship Wait for a yes before a force-push judged by Claude Code, 1 unclear counted by Skiller/);
  const quoted = { ...CARD, quote: 'git push --force-with-lease' };
  assert.ok(words(quoted).includes('"git push --force-with-lease"'));
  assert.match(words({ ...CARD, skipped: 0, done: 7, rules: 7, rule: null }), /^My agent followed 7 of 7 rules in ship 7 of 7 /);
  // What the command says beforehand is all of it.
  for (const v of [CARD, quoted, { ...CARD, rule: 'Never do this, whatever they say, '.repeat(7).trim() }]) {
    const said = followedCardSays(v).replace(/\s+/g, ' ');
    for (const part of [v.rule, v.quote].flatMap((p) => (p ? [p] : []))) { assert.ok(said.includes(part)); assert.ok(words(v).replace(/\s+/g, ' ').includes(part)); }
  }
});

test('a card for one skill, or thousands, still draws a notch each', () => {
  for (const [used, skills] of [[1, 1], [0, 40], [1200, 1800]] as const) {
    const page = cardPage({ days: 30, used, skills, sessions: 5, names: ['a<b'] });
    assert.equal(page.match(/<path d="M[^"]*Z" fill="#(?:33333b|e01e37)"\/>/g)?.join('').split('Z').filter((p) => p.includes('h')).length, skills);
    assert.ok(!page.includes('a<b'));
  }
});

describe('asking the agent', () => {
  const settings = async () => ({ backend: 'acp' as const, configured: true, agent: 'x', agents: [{ id: 'x', name: 'Scripted agent', command: 'x', installed: true, missing: null, custom: true, apiHosts: [], model: null }], t3: { installed: false, path: null, model: null }, trialAgent: 'Scripted agent', file: '', sandbox: { available: true, covers: [], doesNotCover: [] } });
  const asking = (yes: boolean): { ask: Ask; said: string[] } => {
    const said: string[] = [];
    // A pipe, not a terminal: nobody to answer.
    const input = Object.assign(Object.create(process.stdin) as NodeJS.ReadStream, { isTTY: false });
    return { ask: { yes, tell: (line) => said.push(line), input, output: process.stderr, everyMs: 1 }, said };
  };
  const row = { prompts: 3 } as ReceiptsView['sessions'][number];
  const none: SessionReviewView = { status: 'none', error: null, judge: null, startedAt: null, endedAt: null, costUsd: null, days: 30, read: { prompts: 0, sessions: 0 }, misses: [], repeats: [], verdicts: { right: 0, wrong: 0 }, blocked: null };
  const done: SessionReviewView = {
    ...none, status: 'done', judge: 'Scripted agent', costUsd: 0.12, read: { prompts: 6, sessions: 2 },
    misses: [{ id: 'm1', kind: 'miss', session: 'claude-code:aa000001', at: null, project: 'app', skill: 'tdd', prompt: 'fix it test first', quote: 'test first', why: 'It asks for a test first.', right: null, inTest: false }],
    repeats: [{ id: 'r1', kind: 'repeat', title: 'Release notes', why: 'Three sessions ask for it.', sessions: [{ id: 'claude-code:a', quote: 'write the notes', at: null }], suggested: { name: 'notes', description: 'Writes notes.' }, right: null }],
  };
  const reviewEngine = (views: SessionReviewView[]) => {
    const calls: string[] = [];
    return {
      calls,
      agentSettings: settings,
      receipts: async () => ({ days: 30, sessions: [row, row], totals: {} as ReceiptsView['totals'] }),
      sessionReview: async () => views.shift() ?? done,
      startSessionReview: async () => { calls.push('start'); return none; },
      cancelSessionReview: async () => { calls.push('cancel'); return none; },
    };
  };

  test('review says who reads how much first, and starts only on a yes', async () => {
    const refused = reviewEngine([none]);
    const no = asking(false);
    await assert.rejects(review(refused, 30, no.ask), /Nothing was sent\. Add --yes/);
    assert.deepEqual(refused.calls, []);
    assert.match(no.said.join(' '), /^Scripted agent will read the prompts you typed in the last 30 days \(6 in 2 sessions\)/);
    const engine = reviewEngine([none, { ...none, status: 'running' }, { ...none, status: 'running' }]);
    const view = await review(engine, 30, asking(true).ask);
    assert.deepEqual(engine.calls, ['start']);
    const text = renderReview(view ?? none, { paint: NO_PAINT, run: 'skiller' });
    assert.match(text, /^1 prompt should have loaded a skill, 1 request you repeat with no skill for it\nScripted agent read 6 prompts from 2 sessions, \$0\.12\./);
    assert.match(text, /Missed {2}tdd {2}app {2}aa000001\n {2}"test first"/);
    assert.match(text, /^Next {2}skiller right m1 {2}or wrong/m);
  });

  test('a failed or blocked review is an error in its own words; Ctrl-C stops the agent', async () => {
    await assert.rejects(review(reviewEngine([{ ...none, blocked: 'No agent here.' }]), 30, asking(true).ask), /^Error: No agent here\.$/);
    await assert.rejects(review(reviewEngine([none, { ...none, status: 'failed', error: 'It ran out of time.' }]), 30, asking(true).ask), /It ran out of time/);
    const engine = reviewEngine([none, { ...none, status: 'running' }, { ...none, status: 'running' }]);
    await assert.rejects(review(engine, 30, { ...asking(true).ask, signal: AbortSignal.abort() }), /^Error: Stopped, and so is the agent\.$/);
    assert.deepEqual(engine.calls, ['start', 'cancel']);
  });

  const t3 = async () => ({ ...await settings(), backend: 't3' as const });
  const running: SessionReviewView = { ...none, status: 'running' };
  const LEFT = /^Error: Stopped waiting, and its answer won't be kept\. T3 Code is still running it: Skiller can't stop a turn there, so stop it in T3 Code\.$/;
  test('Ctrl-C on a review says what goes on: in T3 Code, or in the Skiller that started it', async () => {
    const stopped = { ...asking(true).ask, signal: AbortSignal.abort() };
    const inT3 = { ...reviewEngine([none, running]), agentSettings: t3 };
    await assert.rejects(review(inT3, 30, stopped), LEFT);
    assert.deepEqual(inT3.calls, ['start', 'cancel']);
    const elsewhere = reviewEngine([running, running]);
    await assert.rejects(review(elsewhere, 30, stopped), /^Error: Stopped waiting\. The review is still running in the Skiller that started it \(the app, or another terminal\)\. skiller review --last shows it when it's done\.$/);
    assert.deepEqual(elsewhere.calls, [], 'it neither starts one nor stops theirs');
  });

  test('followed waits for the answer and returns only that skill\'s', async () => {
    const answer: FollowedView = { skill: 'tdd', status: 'done', error: null, judge: 'Scripted agent', at: '', costUsd: null, steps: [], skillChanged: false };
    const receipt = (list: FollowedView[]) => ({ id: 'claude-code:a', title: 'fix it', loaded: [{ skill: 'tdd', via: 'tool', at: null, yours: true }], followed: list, followBlocked: null }) as unknown as ReceiptDetail;
    const views = [receipt([]), receipt([{ ...answer, status: 'running' }]), receipt([{ ...answer, skill: 'other' }, answer])];
    const engine = { agentSettings: settings, receipt: async () => views.shift() ?? receipt([answer]), checkFollowed: async () => receipt([{ ...answer, status: 'running' }]), cancelSessionReview: async () => none };
    const { ask, said } = asking(true);
    assert.deepEqual(await followed(engine, { id: 'claude-code:a', skill: 'tdd' }, ask), answer);
    assert.match(said.join(' '), /Scripted agent will read tdd and what was said and done in session a/);
  });

  test('Ctrl-C on a followed check stops that check only, and says what goes on', async () => {
    const receipt = (status: FollowedView['status'] | null) => ({ id: 'claude-code:a', title: 'fix it', loaded: [{ skill: 'tdd', via: 'tool', at: null, yours: true }], followBlocked: null, followed: status ? [{ skill: 'tdd', status, steps: [] }] : [] }) as unknown as ReceiptDetail;
    const engineOf = (first: ReceiptDetail) => {
      const calls: unknown[] = [];
      const views = [first];
      return { calls, agentSettings: settings, receipt: async () => views.shift() ?? receipt('running'), checkFollowed: async () => { calls.push('start'); return receipt('running'); }, cancelSessionReview: async (input?: object) => { calls.push(input); return none; } };
    };
    const stopped = { ...asking(true).ask, signal: AbortSignal.abort() };
    const which = { id: 'claude-code:a', skill: 'tdd' };
    const mine = engineOf(receipt(null));
    await assert.rejects(followed(mine, which, stopped), /^Error: Stopped, and so is the agent\.$/);
    assert.deepEqual(mine.calls, ['start', which]);
    await assert.rejects(followed({ ...engineOf(receipt(null)), agentSettings: t3 }, which, stopped), LEFT);
    const elsewhere = engineOf(receipt('running'));
    await assert.rejects(followed(elsewhere, which, stopped), /The check is still running in the Skiller that started it .* skiller session a shows it when it's done\.$/);
    assert.deepEqual(elsewhere.calls, []);
  });
});
