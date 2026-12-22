// Receipts through the engine: what your sessions were shown, loaded and asked for but never got, usage by skill, the
// cache that makes a second read cheap, and the history that outlives the logs. Session logs are fixtures.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { askMatchers, findAsks } from '../src/engine/asks.ts';
import { createEngine } from '../src/engine/index.ts';
import type { ReceiptsView } from '../src/engine/types.ts';
import { makeFixtureHome, SESSION_USES, withSessionLogs } from './fixture-home.ts';
import { bash, bashCat, claudeSession, codexSession, command, prompt, say, skillTool } from './fixture-sessions.ts';

const homes: string[] = [];
const newHome = ({ skills = true } = {}): string => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-receipts-')));
  homes.push(home);
  if (skills) makeFixtureHome(home);
  return home;
};
after(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });

const daysAgo = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
const uses = (skills: Record<string, { uses: number }>): Record<string, number> => Object.fromEntries(Object.entries(skills).map(([k, v]) => [k, v.uses]));
const skill = (dir: string, name: string, extra = ''): void => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: A skill.\n${extra}---\n`);
};

describe('receipts', () => {
  test('your sessions newest first, each skill once with how it came in; agents\' sessions are counted, not listed', async () => {
    const home = newHome();
    claudeSession(home, { id: 'old', startedAt: daysAgo(3), steps: [prompt('fix the pager\nplease'), bashCat('~/.agents/skills/tdd/SKILL.md'), skillTool('tdd'), skillTool('architect')] });
    codexSession(home, { id: 'new', startedAt: daysAgo(1), cwd: '/Users/you/src/lib', steps: [command('grill-me')] });
    claudeSession(home, { id: 'theirs', startedAt: daysAgo(1), startedBy: 'agent', steps: [prompt('Act as the reviewer.'), skillTool('deslop')] });
    claudeSession(home, { id: 'ancient', startedAt: daysAgo(12), steps: [prompt('long ago')] });
    const v = await createEngine({ home }).receipts();
    assert.deepEqual(v.sessions.map((s) => s.id), ['codex:new', 'claude-code:old']);
    const [codex, claude] = v.sessions;
    assert.deepEqual([codex?.agentLabel, codex?.project, codex?.title], ['Codex', 'lib', '$grill-me']);
    assert.deepEqual(codex?.loaded.map((l) => [l.skill, l.via, l.yours]), [['grill-me', 'command', true]]);
    assert.equal(claude?.title, 'fix the pager please');
    assert.equal(claude?.prompts, 1);
    assert.deepEqual(claude?.loaded.map((l) => [l.skill, l.via]), [['tdd', 'file'], ['architect', 'tool']]);
    assert.equal(claude?.offered, null);
    assert.equal(v.days, 7);
    const { yours, agents, withSkill, skillsLoaded, unmet, listing } = v.totals;
    assert.deepEqual({ yours, agents, withSkill, skillsLoaded, unmet, listing }, { yours: 2, agents: 1, withSkill: 2, skillsLoaded: 4, unmet: 0, listing: null });
    assert.equal((await createEngine({ home }).receipts({ days: 30 })).sessions.length, 3);
  });

  test('a command of the agent is not a skill; a project\'s own skill is, and is yours; a built-in one is not yours', async () => {
    const home = newHome();
    const repo = join(home, 'src/shop');
    skill(join(repo, '.agents/skills'), 'verify-shop');
    skill(join(repo, '.claude/skills'), 'ship-shop');
    claudeSession(home, { id: 'a', cwd: join(repo, 'web'), offered: [{ name: 'review', description: 'Review.' }], steps: [
      command('compact'), command('ship-shop'), command('review'), bashCat(join(repo, '.agents/skills/verify-shop/SKILL.md')), skillTool('anthropic-skills:skill-creator'),
    ] });
    // Its worktree is gone, but the log shows where the skill came from.
    claudeSession(home, { id: 'b', cwd: '/Users/you/src/gone', steps: [prompt('check it'), bashCat('.agents/skills/verify-gone/SKILL.md')] });
    const v = await createEngine({ home }).receipts();
    const loaded = (id: string) => v.sessions.find((s) => s.id === id)?.loaded.map((l) => [l.skill, l.yours]);
    assert.deepEqual(loaded('claude-code:a'), [['ship-shop', true], ['review', false], ['verify-shop', true], ['skill-creator', false]]);
    assert.deepEqual(loaded('claude-code:b'), [['verify-gone', true]]);
  });

  test('what a listing costs: every skill shown, and the part that is yours, from your newest session', async () => {
    const home = newHome();
    claudeSession(home, { id: 'mine', startedAt: daysAgo(2), offered: [{ name: 'tdd', description: 'Test first.' }, { name: 'org:pdf', description: 'Read PDFs.' }, { name: 'loop' }], steps: [prompt('hi')] });
    claudeSession(home, { id: 'older', startedAt: daysAgo(4), offered: [{ name: 'tdd' }], steps: [prompt('hi')] });
    claudeSession(home, { id: 'trial', startedAt: daysAgo(1), startedBy: 'agent', offered: [{ name: 'why' }], steps: [prompt('go')] });
    const { listing } = (await createEngine({ home }).receipts()).totals;
    assert.deepEqual(listing, { skills: 3, chars: '- tdd: Test first.\n- org:pdf: Read PDFs.\n- loop\n'.length, yours: 1, yourChars: '- tdd: Test first.\n'.length });
  });

  test('one session in full: what it was shown, and prompts, loads and misses in order', async () => {
    const home = newHome();
    claudeSession(home, { id: 'a', offered: [{ name: 'tdd' }, { name: 'org:pdf' }], steps: [command('grill-me', 'the plan'), say('ok'), prompt('now use the tdd skill'), skillTool('architect')] });
    const d = await createEngine({ home }).receipt('claude-code:a');
    assert.deepEqual(d.offeredSkills, [{ name: 'tdd', yours: true }, { name: 'org:pdf', yours: false }]);
    assert.deepEqual(d.timeline.map((e) => (e.kind === 'prompt' ? e.text : e.kind === 'load' ? `load ${e.skill}` : `unmet ${e.ask.skill}`)), ['/grill-me the plan', 'load grill-me', 'now use the tdd skill', 'unmet tdd', 'load architect']);
    await assert.rejects(createEngine({ home }).receipt('claude-code:nope'), /No session with that id\. Its log may be gone\./);
  });
});

describe('asked for by name, never loaded', () => {
  const unmet = (v: ReceiptsView) => v.sessions.flatMap((s) => s.unmet.map((u) => [u.skill, u.why, u.quote]));
  test('hidden, ignored or unknown, with your words', async () => {
    const home = newHome();
    skill(join(home, '.agents/skills'), 'end-of-day', 'disable-model-invocation: true\n');
    claudeSession(home, { id: 'ignored', startedAt: daysAgo(5), offered: [{ name: 'grill-me' }], steps: [prompt('Here is the plan. Use grill-me on it. Then stop.')] });
    claudeSession(home, { id: 'hidden', startedAt: daysAgo(2), offered: [{ name: 'tdd' }], steps: [prompt('can you use grill me and ask me about it')] });
    claudeSession(home, { id: 'unknown', startedAt: daysAgo(3), steps: [prompt('/grill-me the plan')] });
    claudeSession(home, { id: 'asked', startedAt: daysAgo(4), offered: [{ name: 'tdd' }], steps: [prompt('run the end-of-day skill')] });
    const v = await createEngine({ home }).receipts();
    assert.deepEqual(unmet(v), [
      ['grill-me', 'hidden', 'can you use grill me and ask me about it'], ['grill-me', 'unknown', '/grill-me the plan'],
      ['end-of-day', 'hidden', 'run the end-of-day skill'], ['grill-me', 'ignored', 'Use grill-me on it.'],
    ]);
    assert.equal(v.totals.unmet, 4);
  });
  test('not when it loaded, a subagent loaded it, its folder was opened, or an agent asked', async () => {
    const home = newHome();
    const ask = prompt('use the tdd skill');
    claudeSession(home, { id: 'loaded', steps: [ask, skillTool('tdd')] });
    claudeSession(home, { id: 'parent', steps: [ask] });
    claudeSession(home, { id: 'child', subagentOf: 'parent', steps: [prompt('Write the test.'), skillTool('tdd')] });
    claudeSession(home, { id: 'opened', steps: [ask, bash('sed -n 40,90p ~/.agents/skills/tdd/SKILL.md')] });
    claudeSession(home, { id: 'agent', startedBy: 'agent', steps: [ask] });
    claudeSession(home, { id: 'other', steps: [prompt('use the no-such-skill skill')] });
    assert.deepEqual(unmet(await createEngine({ home }).receipts()), []);
  });
  test('not a skill made after you asked, when both its folder and the logs say so', async () => {
    const home = newHome();
    claudeSession(home, { id: 'before', startedAt: daysAgo(5), offered: [{ name: 'tdd' }], steps: [prompt('use the orphan skill')] });
    assert.equal(unmet(await createEngine({ home }).receipts()).length, 1, 'a new folder alone can be a reinstall');
    claudeSession(home, { id: 'since', startedAt: daysAgo(1), offered: [{ name: 'orphan' }], steps: [prompt('hi')] });
    assert.deepEqual(unmet(await createEngine({ home }).receipts()), []);
  });
});

describe('which words ask for a skill', () => {
  const matchers = askMatchers(['show-visually', 'grill-me', 'council', 'why', 'access', 'docs', 'launch-video', 'tdd']);
  const asks = (text: string): string[] => findAsks(text, matchers).map((a) => a.skill);
  test('a clear request does', () => {
    for (const [text, skills] of [
      ['Can you use show visually and explain the queue?', ['show-visually']], ['please run show-visually', ['show-visually']], ['fix the tests, then use the council skill to judge it', ['council']],
      ['Review this with the council skill', ['council']], ['draw it using my show-visually skill.', ['show-visually']], ['/council on this', ['council']], ['$grill-me', ['grill-me']],
      ['Merge both.\nUse `grill-me` first', ['grill-me']], ['I want you to use show-visually and grill-me skill', ['show-visually']], ['Make the plan, then use /grill-me', ['grill-me']], ['/why is it slow?', ['why']],
    ] satisfies [string, string[]][]) assert.deepEqual(asks(text), skills, text);
  });
  test('talk about a skill, an ordinary word, a path, code or a pasted block does not', () => {
    for (const text of [
      'use council to decide', 'why is it slow', 'run docs', 'do you have the council skill?', 'Do you have access to council skill ?', 'fix the show-visually skill', 'create a grill-me skill', 'update the launch-video skill to use music',
      'the council skill is great', 'what does the tdd skill do?', 'did you use the tdd skill?', 'don\'t use the tdd skill', 'do not run show-visually', 'instead of the tdd skill', 'when I use the council skill it hangs', 'there is a bug with the council skill',
      'use the launch video from last week', 'grill me with questions', 'set up /docs, /guides and /access', 'cat ~/.agents/skills/tdd/SKILL.md', 'see https://example.com/skills/council', 'read skills/council/SKILL.md',
      '```\nuse the tdd skill\n```', '> use the tdd skill', '<pasted_content>use the tdd skill</pasted_content>', 'the video was made with the launch-video skill', 'name it using show-visually as the skill name', 'we used the council skill',
    ]) assert.deepEqual(asks(text), [], text);
  });
  test('the quote is in the prompt, word for word', () => {
    const text = 'See https://example.com/a/b.\n  Then use the council skill, twice!  Thanks.';
    const [ask] = findAsks(text, matchers);
    assert.equal(ask?.quote, 'Then use the council skill, twice!');
    assert.ok(text.includes(ask.quote));
  });
});

describe('usage', () => {
  test('sessions per skill in 30 days, only names that are skills here, and how many were yours', async () => {
    const home = newHome();
    withSessionLogs(home);
    claudeSession(home, { id: 'theirs', startedBy: 'agent', steps: [prompt('go'), skillTool('architect'), skillTool('architect')] });
    const u = await createEngine({ home }).usage();
    assert.deepEqual(uses(u.skills), { ...SESSION_USES, architect: SESSION_USES.architect + 1 }, 'no compact, no deslop from 40 days ago');
    assert.equal(u.skills.architect?.byYou, SESSION_USES.architect);
    assert.equal(u.days, 30);
    assert.deepEqual(u.sources.map((s) => [s.source, s.label]), [['claude-code', 'Claude Code'], ['codex', 'Codex']]);
  });
  test('fewer days count fewer loads, even of a session that goes on', async () => {
    const home = newHome();
    const row = (name: string, at: string) => ({ kind: 'row' as const, row: { type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: name, name: 'Skill', input: { skill: name } }] } } });
    const path = claudeSession(home, { id: 'long', startedAt: daysAgo(20), steps: [prompt('go'), row('tdd', daysAgo(20)), row('architect', daysAgo(1))] });
    utimesSync(path, new Date(), new Date());
    const engine = createEngine({ home });
    assert.deepEqual(uses((await engine.usage({ days: 7 })).skills), { architect: 1 });
    assert.deepEqual(uses((await engine.usage()).skills), { tdd: 1, architect: 1 });
  });
  test('a resumed Codex session in an old date folder counts, and so does an archived one', async () => {
    const home = newHome();
    const path = codexSession(home, { id: 'resumed', startedAt: '2020-01-02T12:00:00Z', steps: [prompt('go'), { kind: 'row', row: { timestamp: daysAgo(1), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c', arguments: JSON.stringify({ cmd: 'cat ~/.agents/skills/deslop/SKILL.md' }) } } }] });
    const now = new Date();
    for (const p of ['2020/01/02', '2020/01', '2020']) utimesSync(join(home, '.codex/sessions', p), new Date('2020-01-02'), new Date('2020-01-02'));
    utimesSync(path, now, now);
    mkdirSync(join(home, '.codex/archived_sessions'), { recursive: true });
    writeFileSync(join(home, '.codex/archived_sessions/rollout-x.jsonl'), readFileSync(codexSession(home, { id: 'arch', steps: [prompt('go'), bashCat('~/.agents/skills/tdd/SKILL.md')] })));
    assert.deepEqual(uses((await createEngine({ home }).usage()).skills), { deslop: 1, tdd: 1 }, 'the same session in both places is one');
  });
});

describe('what is kept in ~/.skiller', () => {
  const cacheFile = (home: string): string => join(home, '.skiller/session-cache.json');
  const historyFile = (home: string): string => join(home, '.skiller/history-sessions.json');
  const history = (home: string): Record<string, { skills: string[]; unmet: string[]; project: string }> => (JSON.parse(readFileSync(historyFile(home), 'utf8')) as { sessions: Record<string, { skills: string[]; unmet: string[]; project: string }> }).sessions;
  const seeded = (): string => {
    const home = newHome();
    claudeSession(home, { id: 'a', startedAt: daysAgo(2), cwd: '/Users/you/src/secret-client/app', offered: [{ name: 'tdd', description: 'Test first.' }], steps: [command('grill-me', 'the zebra plan'), prompt('the walrus question. Use the tdd skill.')] });
    claudeSession(home, { id: 'b', startedAt: daysAgo(1), startedBy: 'agent', steps: [prompt('go'), skillTool('architect')] });
    return home;
  };

  test('a new start reads the same receipts from the cache, prompts included, and neither file holds a prompt', async () => {
    const home = seeded();
    const first = await createEngine({ home }).receipts();
    assert.deepEqual(await createEngine({ home }).receipts(), first);
    assert.equal(first.sessions[0]?.unmet[0]?.quote, 'Use the tdd skill.');
    for (const file of [cacheFile(home), historyFile(home)]) assert.doesNotMatch(readFileSync(file, 'utf8'), /zebra|walrus|Use the/, file);
    assert.doesNotMatch(readFileSync(historyFile(home), 'utf8'), /secret-client/, 'the history keeps the folder\'s name, not its path');
  });
  test('a broken or old cache is read past, a changed log is read again, and the old cache file goes', async () => {
    const home = seeded();
    mkdirSync(join(home, '.skiller'), { recursive: true });
    writeFileSync(join(home, '.skiller/usage-cache.json'), '{"version":2,"files":{}}');
    const first = await createEngine({ home }).receipts();
    assert.equal(existsSync(join(home, '.skiller/usage-cache.json')), false);
    const entry = Object.keys((JSON.parse(readFileSync(cacheFile(home), 'utf8')) as { files: object }).files)[0] ?? '';
    for (const text of ['{not json', '{"version":0}', JSON.stringify({ version: 1, skills: [7], listings: [[0], 'x'], files: { [entry]: { mtimeMs: 'nope' }, '/gone': null } })]) {
      writeFileSync(cacheFile(home), text);
      assert.deepEqual(await createEngine({ home }).receipts(), first, text);
    }
    claudeSession(home, { id: 'a', startedAt: daysAgo(2), cwd: '/Users/you/src/secret-client/app', steps: [prompt('all new'), skillTool('deslop')] });
    assert.deepEqual((await createEngine({ home }).receipts()).sessions[0]?.loaded.map((l) => l.skill), ['deslop']);
  });
  test('the history keeps a session after its log is gone', async () => {
    const home = seeded();
    await createEngine({ home }).usage();
    const kept = history(home);
    assert.deepEqual([kept['claude-code:a']?.skills, kept['claude-code:a']?.unmet, kept['claude-code:a']?.project], [['grill-me'], ['tdd'], 'app']);
    unlinkSync(join(home, '.claude/projects/-Users-you-src-secret-client-app/a.jsonl'));
    claudeSession(home, { id: 'c', steps: [prompt('hi')] });
    await createEngine({ home }).usage();
    assert.deepEqual(Object.keys(history(home)).sort(), ['claude-code:a', 'claude-code:b', 'claude-code:c']);
  });
  test('nothing new writes nothing, and a broken history is started again', async () => {
    const home = seeded();
    await createEngine({ home }).usage();
    const past = new Date('2026-01-01');
    for (const f of [historyFile(home), cacheFile(home)]) utimesSync(f, past, past);
    await createEngine({ home }).usage();
    for (const f of [historyFile(home), cacheFile(home)]) assert.equal(statSync(f).mtimeMs, past.getTime(), f);
    writeFileSync(historyFile(home), '[1');
    await createEngine({ home }).usage();
    assert.equal(Object.keys(history(home)).length, 2);
  });
  test('a home that can\'t be written still shows receipts', async () => {
    const home = seeded();
    mkdirSync(join(home, '.skiller'), { recursive: true });
    chmodSync(join(home, '.skiller'), 0o500);
    try { assert.equal((await createEngine({ home }).receipts()).sessions.length, 1); } finally { chmodSync(join(home, '.skiller'), 0o700); }
  });
  test('no logs at all is an empty view', async () => {
    const v = await createEngine({ home: newHome({ skills: false }) }).receipts();
    assert.deepEqual(v.sessions, []);
    assert.deepEqual(v.totals, { yours: 0, agents: 0, withSkill: 0, skillsLoaded: 0, skills: 0, unmet: 0, listing: null });
  });
});
