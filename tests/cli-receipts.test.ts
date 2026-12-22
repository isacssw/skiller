// The receipt commands as a person or an agent runs them: `skiller week`, `sessions`, `session`, `card`, and the two
// that ask an agent, against a fixture home with session logs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { cardPage } from '../src/cli/card.ts';
import { followed, renderReview, review, type Ask } from '../src/cli/review.ts';
import { cut, NO_PAINT, oneLine } from '../src/cli/text.ts';
import { renderWeek, type WeekView } from '../src/cli/week.ts';
import { sandboxAvailable } from '../src/engine/evals/sandbox.ts';
import type { FollowedView, ReceiptDetail, ReceiptsView, SessionReviewView } from '../src/engine/types.ts';
import { makeFixtureHome, withFakeAgent } from './fixture-home.ts';
import { bashCat, claudeSession, codexSession, command, prompt, say, skillTool } from './fixture-sessions.ts';

const cli = join(import.meta.dirname, '../src/cli.ts');
const temp = (): string => mkdtempSync(join(tmpdir(), 'skiller-cli-'));
const skiller = (args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): { status: number | null; stdout: string; stderr: string } => {
  // Not this shell's own session ids, npm variables or colour choice.
  const { CLAUDE_CODE_SESSION_ID: _claude, CODEX_THREAD_ID: _codex, npm_command: _npm, npm_lifecycle_event: _script, ...env } = process.env;
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', ...(options.cwd ? { cwd: options.cwd } : {}), env: { ...env, ...options.env } });
};

/** A week of work: 7 sessions of yours and 4 your agents started, in two projects. `README.md` shows its `skiller week`. */
function weekHome(): string {
  const home = temp();
  makeFixtureHome(home);
  const releaseNotes = join(home, '.agents/skills/release-notes');
  mkdirSync(releaseNotes, { recursive: true });
  writeFileSync(join(releaseNotes, 'SKILL.md'), '---\nname: release-notes\ndescription: Write the release notes.\ndisable-model-invocation: true\n---\n');
  const at = (days: number, hours = 0): Date => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);
  const shown = [
    ['architect', 'Shape a change across a boundary.'], ['bald-mode', 'Pick the right playbook for a bug fix or a feature.'], ['grill-me', 'Interview the user about a plan.'],
    ['tdd', 'Test first.'], ['handoff', 'Hand a task to another agent with a short brief.'], ['pdf', 'Read, fill in and make PDF files.'], ['skill-creator', 'Create a skill.'],
  ].map(([name = '', description = '']) => ({ name, description }));
  const you = { offered: shown, startedBy: 'you' as const };
  claudeSession(home, { ...you, id: 'aa000001', startedAt: at(0, 2), steps: [prompt('page() returns one item too many, fix it test first'), skillTool('tdd'), say('Wrote the failing test.'), prompt('now run the deslop skill on the diff before you commit'), say('Committed.')] });
  claudeSession(home, { ...you, id: 'aa000002', startedAt: at(1), steps: [command('bald-mode', 'fix the flaky login test'), skillTool('tdd'), say('Done.')] });
  claudeSession(home, { ...you, id: 'aa000003', startedAt: at(2), cwd: '/Users/you/src/lib', steps: [prompt('use the architect skill to plan the store split'), say('Here is a plan.')] });
  codexSession(home, { ...you, id: 'dd000001', startedAt: at(3), steps: [prompt('grill me about this plan'), bashCat(join(home, '.agents/skills/grill-me/SKILL.md')), say('First question.')] });
  claudeSession(home, { ...you, id: 'aa000004', startedAt: at(4), steps: [prompt('why is CI red'), say('A missing env var.')] });
  claudeSession(home, { ...you, id: 'aa000005', startedAt: at(5), steps: [prompt('interview me first, then rename the settings tab'), say('Renamed.')] });
  claudeSession(home, { ...you, id: 'aa000006', startedAt: at(6), steps: [prompt('add size validation, test first'), skillTool('tdd'), say('Done.')] });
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
    assert.match(lines[0] ?? '', /^4 of your 7 sessions used a skill in the last 7 days\.$/);
    assert.ok(lines.length <= 24, `${lines.length} lines`);
    assert.ok(lines.every((l) => l.length <= 80), lines.filter((l) => l.length > 80).join('\n'));
    assert.ok(!bare.stdout.includes('\u001b'));
  });

  test('--json: loads split between you and your agents, unmet asks with why, quiet without the asked-only skill', () => {
    const w = JSON.parse(skiller(['week', '--json', '--home', home]).stdout) as WeekView;
    assert.deepEqual(w.sessions, { yours: 7, agents: 4, withSkill: 4 });
    assert.deepEqual(w.loaded.map((s) => [s.skill, s.you, s.agents, s.yours]), [['tdd', 3, 2, true], ['bald-mode', 1, 0, true], ['grill-me', 1, 0, true], ['architect', 0, 2, true]]);
    assert.deepEqual(w.unmet.map((u) => [u.skill, u.why, u.project]), [['deslop', 'hidden', 'app'], ['architect', 'ignored', 'lib']]);
    assert.ok(!w.quiet.includes('release-notes'), 'a skill that loads only when you name it is not quiet');
    assert.ok(!w.quiet.includes('deslop'), 'a skill you asked for is not quiet');
    assert.ok(w.quiet.includes('orphan'));
    assert.equal(w.skills.asked, 1);
    assert.equal(w.listing?.skills, 7);
    assert.equal(w.listing?.aboutTokens, Math.round((w.listing?.chars ?? 0) / 4));
    assert.equal(w.next.command, 'session aa000001');
  });

  test('the sample in README.md is what this prints', () => {
    const readme = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');
    assert.ok(readme.includes(skiller(['week', '--home', home]).stdout.trimEnd()), `README.md shows:\n${skiller(['week', '--home', home]).stdout}`);
  });

  test('the next step is typed the way this one was: through npx', () => {
    assert.match(skiller(['--home', home], { env: { npm_command: 'exec' } }).stdout, /Next {2}npx \S+ session aa000001/);
  });

  test('sessions lists yours; the id it prints opens one, with where each skill came in', () => {
    const list = skiller(['sessions', '--home', home]).stdout;
    assert.match(list, /^7 sessions of yours in the last 7 days, 4 with a skill$/m);
    assert.match(list, /aa000001.*missed deslop, 1 loaded$/m);
    const one = skiller(['session', 'aa000001', '--home', home]).stdout;
    assert.match(one, /loaded +tdd +the agent loaded it/);
    assert.match(one, /missed +deslop +the agent was not shown it\n.*"[^"]*deslop/);
    assert.equal(skiller(['session', '--last', '--home', home]).stdout, one);
    assert.match(skiller(['session', 'aa', '--home', home]).stderr, /6 sessions start with aa/);
    assert.match(skiller(['session', 'zz', '--home', home]).stderr, /No session of yours starts with zz/);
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
    assert.match(page, />4<\/text>/);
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
    assert.equal(view.read.prompts, 8);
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
    assert.match(week.stdout, /^No Claude Code or Codex sessions on this (Mac|computer) in the last 7 days\./);
    assert.match(week.stdout, /No skills of yours yet/);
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

const WEEK: WeekView = {
  days: 7, read: ['Claude Code'], sessions: { yours: 0, agents: 3, withSkill: 0 }, loaded: [], unmet: [], skills: { total: 2, asked: 0 },
  quiet: ['a', 'b'], listing: null, next: { command: 'week --days 30', why: 'look further back' },
};
test('a week with only your agents\' sessions says so', () => {
  const text = renderWeek(WEEK, { paint: NO_PAINT, run: 'skiller', here: 'this Mac' });
  assert.match(text, /^You started no sessions in the last 7 days\.\nYour agents started 3 more by themselves\./);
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
    const stop = new AbortController();
    stop.abort();
    await assert.rejects(review(engine, 30, { ...asking(true).ask, signal: stop.signal }), /Stopped/);
    assert.deepEqual(engine.calls, ['start', 'cancel']);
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
});
