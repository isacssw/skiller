// The session-log reader: which files a shell command shows, which SKILL.md counts as a skill loaded, who started a
// session, what a person typed, what the agent was shown, and the transcript a judge reads.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { loadedSkill, readSessionLog, readSessions, readTranscript, SessionCache, typedText, type SessionLog } from '../src/core/sessions.ts';
import { printedFiles } from '../src/core/shell-prints.ts';
import { bash, bashCat, claudeSession, codexSession, command, prompt, read, say, skillTool, type SessionSeed, type SessionStep } from './fixture-sessions.ts';

const homes: string[] = [];
const newHome = (): string => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-sessions-')));
  homes.push(home);
  return home;
};
after(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });

const claude = (home: string, seed: Partial<SessionSeed> & { steps: SessionStep[]; entrypoint?: string; subagentOf?: string }): Promise<SessionLog> =>
  readSessionLog(claudeSession(home, { id: 'one', ...seed }), 'claude-code', home);
const codex = (home: string, seed: Partial<SessionSeed> & { steps: SessionStep[]; commandItems?: boolean }): Promise<SessionLog> =>
  readSessionLog(codexSession(home, { id: 'one', ...seed }), 'codex', home);
const loads = (log: SessionLog): string[] => log.facts.loads.map((l) => `${l.skill}:${l.via}`);
const FRONTMATTER = '---\nname: tdd\ndescription: Test first.\n---';

describe('what a shell command shows from the top', () => {
  const shows = (line: string): string[] => printedFiles(line, { cwd: '/repo', home: '/Users/you' });
  test('whole files and long starts, through cd, variables, loops, groups and pipes', () => {
    assert.deepEqual(shows('cat ~/.agents/skills/x/SKILL.md'), ['/Users/you/.agents/skills/x/SKILL.md']);
    assert.deepEqual(shows('cat a/SKILL.md b/SKILL.md 2>/dev/null | head -80'), ['/repo/a/SKILL.md', '/repo/b/SKILL.md']);
    assert.deepEqual(shows('sed -n 1,80p x; sed -n \'1,$p\' y'), ['/repo/x', '/repo/y']);
    assert.deepEqual(shows('head -60 x && less y && bat z'), ['/repo/x', '/repo/y', '/repo/z']);
    assert.deepEqual(shows('cd ~/.agents/skills && cat x/SKILL.md'), ['/Users/you/.agents/skills/x/SKILL.md']);
    assert.deepEqual(shows('S=~/.agents; cat $S/x "${S}/y"'), ['/Users/you/.agents/x', '/Users/you/.agents/y']);
    assert.deepEqual(shows('for f in a b; do echo "== $f"; cat p-$f/SKILL.md | grep -v "^$"; done | head -230'), ['/repo/p-a/SKILL.md', '/repo/p-b/SKILL.md']);
    assert.deepEqual(shows('(cd /q && cat S.md); cat T.md'), ['/q/S.md', '/repo/T.md']);
    assert.deepEqual(shows('cat {a,b}/S'), ['/repo/a/S', '/repo/b/S']);
    assert.deepEqual(shows('if [ -f x ]; then cat x; fi'), ['/repo/x']);
  });
  test('not a middle, a glance, a search, a write, a heredoc, git, or what it can\'t resolve', () => {
    for (const line of [
      'sed -n 60,90p x', 'cat x | sed -n 60,90p', 'sed -n 1,8p x', 'head -5 x', 'tail -40 x', 'bat -r 60:90 x',
      'grep -n "cat x" x', 'cat x | grep name', 'cat x | wc -l', 'ls x', 'find . -name x', 'wc -l x', 'git show HEAD:x', 'git show HEAD:x | cat', 'git diff x', 'rm x', 'cp x y',
      'cat x > y', 'cat a b >> y', '{ cat a; cat b; } > out', 'for f in a b; do cat $f; done > out', 'sed -i "" s/a/b/ x',
      'cat <<\'EOF\' > x\ncat z\nEOF', 'python3 - <<PY\ncat x\nPY', 'echo "$(cat x)"', 'echo cat x', '# cat x', 'cat "$(ls | head -1)/SKILL.md"', 'cat */SKILL.md', 'cat $UNSET/x',
    ]) assert.deepEqual(shows(line), [], line);
  });
  test('nesting too deep to follow, and loops in loops, read as nothing and end soon', () => {
    assert.deepEqual(shows(`${'('.repeat(50_000)}cat x${')'.repeat(50_000)}`), []);
    const loop = `for v in ${'a '.repeat(50)}; do `;
    const started = Date.now();
    assert.deepEqual(shows(`${loop.repeat(5)}cat x; ${'done; '.repeat(5)}`), []);
    assert.ok(Date.now() - started < 2000);
  });
  test('broken shell reads as nothing, not an error', () => {
    for (const line of ['cat "x', 'for f in', 'cat $(', 'cat <<EOF', '((', 'done; }', 'cat ${x', '|| | &&']) assert.doesNotThrow(() => shows(line), line);
  });
});

describe('which SKILL.md is a skill an agent loads', () => {
  const at = (path: string, cwd: string | null = '/Users/you/src/app') => loadedSkill(path, { cwd, home: '/Users/you' });
  test('your home, a project, a plugin', () => {
    for (const agent of ['.claude', '.agents', '.codex', '.cursor']) assert.deepEqual(at(`/Users/you/${agent}/skills/tdd/SKILL.md`), { skill: 'tdd' });
    assert.deepEqual(at('/Users/you/.codex/skills/.system/imagegen/SKILL.md'), { skill: 'imagegen' });
    assert.deepEqual(at('/Users/you/src/app/.agents/skills/verify-app/SKILL.md'), { skill: 'verify-app', from: 'project' });
    assert.deepEqual(at('/Users/you/.claude/plugins/cache/official/figma/1.0.0/skills/figma-use/SKILL.md'), { skill: 'figma-use', from: 'plugin', plugin: 'figma' });
  });
  test('your home when its folder is a link: opened by its own path or by the real one', () => {
    const [home, dotfiles] = [newHome(), newHome()];
    mkdirSync(join(dotfiles, '.agents/skills/tdd'), { recursive: true });
    symlinkSync(join(dotfiles, '.agents'), join(home, '.agents'));
    for (const base of [home, dotfiles]) assert.deepEqual(loadedSkill(join(base, '.agents/skills/tdd/SKILL.md'), { cwd: '/Users/you/src/app', home }), { skill: 'tdd' });
  });
  test('not a skill\'s source, a loose folder, or a copy in a temporary folder', () => {
    assert.equal(at('/Users/you/src/stack/skills/tdd/SKILL.md'), null);
    assert.equal(at('/Users/you/src/app/skill/SKILL.md'), null);
    assert.equal(at('/private/tmp/copy/home/.agents/skills/tdd/SKILL.md'), null);
    assert.equal(at('/Users/you/.agents/skills/tdd/references/SKILL.md'), null);
    assert.deepEqual(at('/tmp/demo/.agents/skills/tdd/SKILL.md', '/private/tmp/demo'), { skill: 'tdd', from: 'project' }, 'the project the session runs in');
  });
});

describe('loads in Claude Code', () => {
  test('its Skill tool, a Read, a shell print and a typed command, in order', async () => {
    const home = newHome();
    const log = await claude(home, { steps: [
      command('grill-me', 'about the plan'), skillTool('anthropic-skills:pdf'), read(join(home, '.claude/skills/architect/SKILL.md')), bashCat('~/.agents/skills/tdd/SKILL.md', '~/.agents/skills/deslop/SKILL.md'),
      bash('sed -n 60,90p ~/.agents/skills/why/SKILL.md'), read(join(home, '.claude/skills/why/SKILL.md'), { offset: 60 }), bash('cat ~/src/stack/skills/why/SKILL.md', { output: '---\nname: why\n---' }),
    ] });
    assert.deepEqual(loads(log), ['grill-me:command', 'pdf:tool', 'architect:file', 'tdd:file', 'deslop:file']);
    assert.equal(log.facts.loads[1]?.from, 'plugin');
    assert.ok(log.reached.includes('why'), 'its folder was named, though the skill was not loaded');
    assert.deepEqual(log.facts.loads.map((l) => l.at), log.facts.loads.map((l) => l.at).toSorted((a, b) => (a ?? '').localeCompare(b ?? '')));
  });
  test('a failed call does not count, unless its output shows the skill', async () => {
    const home = newHome();
    const cat = 'cat ~/.agents/skills/tdd/SKILL.md';
    assert.deepEqual(loads(await claude(home, { steps: [skillTool('nope', true), read(join(home, '.claude/skills/nope/SKILL.md'), { failed: true })] })), []);
    assert.deepEqual(loads(await claude(home, { steps: [bash(cat, { failed: true, output: 'cat: /x/tdd/SKILL.md: No such file or directory' })] })), []);
    assert.deepEqual(loads(await claude(home, { steps: [bash(`${cat}; ls`, { output: 'cat: /x/tdd/SKILL.md: No such file or directory\na.ts' })] })), [], 'the call passed, the cat did not');
    assert.deepEqual(loads(await claude(home, { steps: [bash(`${cat} 2>/dev/null; ls`, { output: 'a.ts\nb.ts' })] })), [], 'its error was hidden');
    assert.deepEqual(loads(await claude(home, { steps: [bash(`${cat}; grep x y`, { failed: true, output: `Exit code 1\n${FRONTMATTER}` })] })), ['tdd:file']);
  });
  test('a /name inside a prompt loads the skill once, with what was typed around it', async () => {
    const home = newHome();
    const body = { type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: 'ship it, keep following /tdd' }, { type: 'text', text: `Base directory for this skill: ${home}/.claude/skills/tdd\n\n# TDD` }] } };
    const log = await claude(home, { steps: [command('tdd'), { kind: 'row', row: body }] });
    assert.deepEqual(loads(log), ['tdd:command']);
    assert.deepEqual(log.facts.prompts.map((p) => p.text), ['/tdd ship it, keep following /tdd']);
  });
  test('a command Claude Code does not know is not a load', async () => {
    const unknown = { type: 'user', message: { role: 'user', content: '<local-command-stdout>Unknown skill: tdd</local-command-stdout>' } };
    assert.deepEqual(loads(await claude(newHome(), { steps: [command('tdd'), { kind: 'row', row: unknown }] })), []);
  });
  test('a command nobody can follow costs its own load, not the session', async () => {
    assert.deepEqual(loads(await claude(newHome(), { steps: [bash(`${'('.repeat(50_000)}cat ~/.agents/skills/why/SKILL.md`), skillTool('tdd')] })), ['tdd:tool']);
  });
  test('text that only mentions a skill is not a load', async () => {
    assert.deepEqual(loads(await claude(newHome(), { steps: [say('I read ~/.agents/skills/tdd/SKILL.md with the "Skill" tool'), bash('ls ~/.agents/skills')] })), []);
  });
});

describe('loads in Codex', () => {
  test('a shell print and a $name, with and without command events, each once', async () => {
    const home = newHome();
    const steps = [command('grill-me'), bashCat('~/.agents/skills/tdd/SKILL.md'), bash('cat ~/.agents/skills/nope/SKILL.md', { failed: true, output: 'cat: nope/SKILL.md: No such file or directory' })];
    assert.deepEqual(loads(await codex(home, { steps })), ['grill-me:command', 'tdd:file']);
    assert.deepEqual(loads(await codex(home, { steps, commandItems: false })), ['grill-me:command', 'tdd:file']);
  });
  test('a $name says which skill it sent: the project\'s own is not the one in your home', async () => {
    const home = newHome();
    const sent = (path: string): SessionStep => ({ kind: 'row', row: { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<skill>\n<name>tdd</name>\n<path>${path}</path>\n</skill>` }] } } });
    const from = async (path: string) => (await codex(home, { cwd: '/Users/you/src/app', steps: [prompt('$tdd'), sent(path)] })).facts.loads.map((l) => l.from);
    assert.deepEqual(await from('/Users/you/src/app/.agents/skills/tdd/SKILL.md'), ['project']);
    assert.deepEqual(await from(join(home, '.agents/skills/tdd/SKILL.md')), [undefined]);
  });
  test('the instructions that list every skill\'s path are not loads', async () => {
    const log = await codex(newHome(), { offered: [{ name: 'tdd', description: 'Test first.' }, { name: 'plug:pdf' }], steps: [prompt('hi')] });
    assert.deepEqual(loads(log), []);
    assert.deepEqual(log.facts.offered, [{ name: 'tdd', description: 'Test first.' }, { name: 'plug:pdf', description: '' }]);
  });
});

describe('who started it', () => {
  const by = (log: SessionLog): string => log.facts.startedBy;
  test('you, by default', async () => {
    assert.equal(by(await claude(newHome(), { steps: [prompt('hi')] })), 'you');
    assert.equal(by(await claude(newHome(), { entrypoint: 't3-code', steps: [prompt('hi')] })), 'you');
    assert.equal(by(await codex(newHome(), { steps: [prompt('hi')] })), 'you');
  });
  test('an agent: a subagent, claude -p, a delegated message, Codex\'s own word for it, a scratch folder', async () => {
    const home = newHome();
    const sub = await claude(home, { subagentOf: 'parent', steps: [prompt('Find the bug.')] });
    assert.equal(by(sub), 'agent');
    assert.equal(sub.parent, 'claude-code:parent');
    assert.equal(by(await claude(home, { entrypoint: 'sdk-cli', steps: [prompt('Summarise this.')] })), 'agent');
    assert.equal(by(await claude(home, { startedBy: 'agent', steps: [prompt('Act as the reviewer.')] })), 'agent');
    assert.equal(by(await codex(home, { startedBy: 'agent', steps: [prompt('Act as the reviewer.')] })), 'agent');
    assert.equal(by(await claude(home, { entrypoint: 'sdk-ts', cwd: '/private/var/folders/ab/T/trial-1', steps: [prompt('hi')] })), 'agent');
    assert.equal(by(await claude(home, { cwd: '/private/var/folders/ab/T/x', steps: [prompt('hi')] })), 'you', 'a person in a terminal can be anywhere');
    assert.equal(by(await claude(home, { steps: [prompt('Context handoff (full_thread_summary):\nProvider context handoff. Thread: mcp:launch:af32.')] })), 'agent');
  });
  test('an agent: Skiller\'s own turns, by their brief or by the folder they run in, whichever way it was started', async () => {
    const home = newHome();
    const brief = prompt('[skiller:followed] Did this session follow the skill "tdd" after it loaded it?');
    assert.equal(by(await claude(home, { steps: [brief] })), 'agent');
    assert.equal(by(await codex(home, { steps: [brief] })), 'agent');
    for (const label of ['review', 'check-tdd-s1', 'answer-tdd-s1', 'check-draft-tdd', 'edit-a1b2', 'draft-tdd', 'trial-pager-1']) {
      const cwd = `/private/var/folders/ab/T/skiller-${label}-Ab12Cd/empty`;
      assert.equal(by(await claude(home, { cwd, steps: [prompt('hi')] })), 'agent', label);
      assert.equal(by(await codex(home, { cwd, steps: [prompt('hi')] })), 'agent', label);
    }
    for (const cwd of ['/Users/you/src/skiller-review-abcdef', '/tmp/skiller-notes']) assert.equal(by(await claude(home, { cwd, steps: [prompt('hi')] })), 'you', cwd);
    assert.equal(by(await claude(home, { steps: [prompt('why does the brief start with [skiller:followed]?')] })), 'you');
  });
  test('what an agent sends later does not make your session its own', async () => {
    const log = await claude(newHome(), { steps: [prompt('fix the pager'), prompt('[T3 Code: the agent in T3 thread "a" sent this message, not the user.]\n\nDone.')] });
    assert.equal(by(log), 'you');
    assert.deepEqual(log.facts.prompts.map((p) => p.text), ['fix the pager']);
  });
  test('five sessions through the SDK that open with the same long words are a script; four, or a command, are not', async () => {
    const seed = async (count: number, first: SessionStep, entrypoint: string): Promise<string[]> => {
      const home = newHome();
      for (let i = 0; i < count; i++) claudeSession(home, { id: `s${i}`, entrypoint, steps: [first] });
      return (await readSessions(home, { sinceMs: 0, cache: new SessionCache() })).logs.map(by);
    };
    const brief = prompt('You are the release assistant for the storefront. Read the log below and say what broke.');
    assert.deepEqual(new Set(await seed(5, brief, 'sdk-ts')), new Set(['agent']));
    assert.deepEqual(new Set(await seed(4, brief, 'sdk-ts')), new Set(['you']));
    assert.deepEqual(new Set(await seed(5, brief, 'cli')), new Set(['you']));
    assert.deepEqual(new Set(await seed(5, command('tdd', 'write the failing test for the pager before you touch the code'), 'sdk-ts')), new Set(['you']));
  });
});

describe('what you typed', () => {
  test('injected context goes, your words stay whole', () => {
    assert.equal(typedText('fix it\n<system-reminder>be nice</system-reminder>'), 'fix it');
    assert.equal(typedText('<command-message>tdd</command-message>\n<command-name>/tdd</command-name>\n<command-args>the pager</command-args>'), '/tdd the pager');
    assert.equal(typedText('look\n\n[Attached image "a.png" is saved at: /Users/you/a.png]'), 'look');
    assert.equal(typedText('a <div> in my prompt'), 'a <div> in my prompt');
    for (const text of [
      'This session is being continued from a previous conversation that ran out of context.', '[Request interrupted by user]', '<task-notification>\n<task-id>a</task-id>', '<local-command-stdout>ok</local-command-stdout>',
      'Update on pull request #9 (https://example.com/9), which T3 Code is watching for you:\n- ok', '[T3 Code: scheduled task "x" sent this prompt, not the user typing in this chat.]\n\nRun', 'Context handoff (summary):\nx',
    ]) assert.equal(typedText(text), '', text);
  });
  test('a prompt typed while the agent worked is kept; a compaction summary and tool results are not', async () => {
    const log = await claude(newHome(), { steps: [
      prompt('start'), bash('ls'),
      { kind: 'row', row: { type: 'attachment', attachment: { type: 'queued_command', prompt: 'also the footer', commandMode: 'prompt' } } },
      { kind: 'row', row: { type: 'attachment', attachment: { type: 'queued_command', prompt: 'psst', commandMode: 'prompt', isMeta: true, origin: { kind: 'peer' } } } },
      { kind: 'row', row: { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'Summary of all that' } } },
    ] });
    assert.deepEqual(log.facts.prompts.map((p) => [p.turn, p.text]), [[1, 'start'], [2, 'also the footer']]);
  });
});

test('what the agent was shown: the first listing and later ones together, and null when the log does not say', async () => {
  const home = newHome();
  const log = await claude(home, { offered: [{ name: 'tdd', description: 'Test first.\n- one\n- two' }, { name: 'why' }], steps: [prompt('hi'), { kind: 'offer', skills: [{ name: 'org:pdf', description: 'Read PDFs: all of them.' }] }] });
  assert.deepEqual(log.facts.offered, [{ name: 'tdd', description: 'Test first.\n- one\n- two' }, { name: 'why', description: '' }, { name: 'org:pdf', description: 'Read PDFs: all of them.' }]);
  assert.equal((await claude(home, { steps: [prompt('hi')] })).facts.offered, null);
});

test('the log\'s place in time and on disk', async () => {
  const log = await claude(newHome(), { startedAt: '2026-12-01T10:00:00.000Z', cwd: '/Users/you/src/lib', steps: [prompt('a'), say('b'), prompt('c')] });
  const { id, cwd, startedAt, endedAt } = log.facts;
  assert.deepEqual({ id, cwd, startedAt, endedAt }, { id: 'claude-code:one', cwd: '/Users/you/src/lib', startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:01:00.000Z' });
});

test('a last row too long to hold its own time ends when the file was written', async () => {
  const home = newHome();
  const path = codexSession(home, { id: 'long', startedAt: '2026-12-01T10:00:00.000Z', steps: [prompt('go'), say('x'.repeat(200_000))] });
  assert.equal((await readSessionLog(path, 'codex', home)).facts.endedAt, '2026-12-01T10:00:30.000Z');
});

test('a row longer than the read buffer, a broken row and a file with no last newline are all read', async () => {
  const home = newHome();
  const path = claudeSession(home, { id: 'big', steps: [bash('ls', { output: 'é'.repeat(3_000_000) }), prompt('after the big one')] });
  appendFileSync(path, '{"type":"user","message":\n{"type":"user","timestamp":"2026-12-01T10:00:00.000Z","message":{"role":"user","content":"the last"}}');
  assert.deepEqual((await readSessionLog(path, 'claude-code', home)).facts.prompts.map((p) => p.text), ['after the big one', 'the last']);
});

describe('the transcript', () => {
  for (const [name, write] of [['Claude Code', claudeSession], ['Codex', codexSession]] as const) {
    test(`${name}: you, the agent, and each tool call with its result, cut to size`, async () => {
      const home = newHome();
      const path = write(home, { id: 't', steps: [prompt('fix the pager'), bash('node --test', { output: `1 fail ${'x'.repeat(500)}`, failed: true }), say('Found it.')] });
      const steps = await readTranscript(path, name === 'Codex' ? 'codex' : 'claude-code', { maxChars: 200 });
      assert.deepEqual(steps.map((s) => [s.index, s.role]), [[0, 'you'], [1, 'tool'], [2, 'agent']]);
      assert.equal(steps[0]?.text, 'fix the pager');
      assert.match(steps[1]?.text ?? '', /node --test\n→ failed: .*1 fail/s);
      assert.ok(steps.every((s) => s.text.length <= 200));
    });
  }
  test('what another agent or a program sends is a tool step, not your words', async () => {
    const home = newHome();
    const user = (content: string, more: Record<string, unknown> = {}) => ({ kind: 'row' as const, row: { type: 'user', message: { role: 'user', content }, ...more } });
    const reports = [
      'Delegated task node: 12 tests pass.', '<task-notification>\nThe tests passed.\n</task-notification>', '[T3 Code: the agent in T3 thread "3f0c" sent this message, not the user.]\n\nMerged it.',
      '[T3 Code: scheduled task "x" sent this prompt, not the user typing in this chat.]\n\nLook again.', 'Update on pull request #4 (open): checks passed.',
    ];
    const steps = await readTranscript(claudeSession(home, { id: 'a', steps: [
      prompt('Ship it.'), ...reports.map((r) => user(r)), user('It is done.', { isMeta: true, origin: { kind: 'peer' } }),
      { kind: 'row', row: { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', origin: { kind: 'task-notification' }, prompt: 'Build finished.' } } }, prompt('Thanks.'),
    ] }), 'claude-code');
    assert.deepEqual(steps.map((s) => s.role), ['you', ...Array.from({ length: 7 }, () => 'tool'), 'you']);
    assert.match(steps[1]?.text ?? '', /^Message from another agent or a tool, not the person\n→ Delegated task node: 12 tests pass\.$/);
    assert.match(steps[7]?.text ?? '', /Build finished\.$/);
    const codex = await readTranscript(codexSession(home, { id: 'c', steps: [prompt('Ship it.'), prompt(reports[0] ?? '')] }), 'codex');
    assert.deepEqual(codex.map((s) => s.role), ['you', 'tool']);
  });
  test('an agent\'s brief is in it, because it is what the session was asked to do', async () => {
    const home = newHome();
    const [first] = await readTranscript(claudeSession(home, { id: 'a', startedBy: 'agent', steps: [prompt('Review the diff.')] }), 'claude-code');
    assert.match(first?.text ?? '', /Review the diff\.$/);
  });
});
