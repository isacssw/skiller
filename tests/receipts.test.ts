// Receipts through the engine: what your sessions were shown, loaded and asked for but never got, usage by skill, the
// cache that makes a second read cheap, and the history that outlives the logs. Session logs are fixtures.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { readSessions, SessionCache } from '../src/core/sessions.ts';
import { askMatchers, findAsks } from '../src/engine/asks.ts';
import { createEngine } from '../src/engine/index.ts';
import { createReceipts, type Receipts } from '../src/engine/receipts.ts';
import { loadingOf } from '../src/engine/records.ts';
import { writePrivateJson } from '../src/engine/store.ts';
import { scan } from '../src/core/scan.ts';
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

const receiptsOf = (home: string): Receipts => createReceipts({ home, scan: () => scan(home) });
/** The agent's Skill tool at a time of its own. */
const skillAt = (name: string, at: string) => ({ kind: 'row' as const, row: { type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: `${name}${at}`, name: 'Skill', input: { skill: name } }] } } });
const promptAt = (text: string, at: string) => ({ kind: 'row' as const, row: { type: 'user', timestamp: at, message: { role: 'user', content: text } } });
const justNow = (path: string): void => utimesSync(path, new Date(), new Date());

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

  test('a project\'s or a plugin\'s skill with the name of one of yours is kept apart from it, and is no use of yours', async () => {
    const home = newHome();
    const repo = join(home, 'src/shop');
    skill(join(repo, '.agents/skills'), 'tdd');
    claudeSession(home, { id: 'a', cwd: repo, steps: [prompt('go'), bashCat(join(repo, '.agents/skills/tdd/SKILL.md')), skillTool('acme:architect')] });
    claudeSession(home, { id: 'b', cwd: repo, startedAt: daysAgo(1), steps: [prompt('go'), bashCat(join(repo, '.agents/skills/tdd/SKILL.md')), bashCat('~/.agents/skills/tdd/SKILL.md')] });
    const engine = createEngine({ home });
    const v = await engine.receipts();
    const loaded = (id: string) => v.sessions.find((s) => s.id === id)?.loaded.map((l) => [l.skill, l.from, l.yours]);
    assert.deepEqual(loaded('claude-code:a'), [['tdd', 'project', true], ['architect', 'plugin', false]]);
    assert.deepEqual(loaded('claude-code:b'), [['tdd', 'project', true], ['tdd', undefined, true]]);
    assert.equal(v.totals.skillsLoaded, 1);
    assert.deepEqual(uses((await engine.usage()).skills), { tdd: 1 });
    assert.deepEqual((await engine.receipt('claude-code:a')).timeline.flatMap((e) => (e.kind === 'load' ? [e.from] : [])), ['project', 'plugin']);
  });

  test('a session that began before the days asked for counts only with what happened in them', async () => {
    const home = newHome();
    justNow(claudeSession(home, { id: 'long', startedAt: daysAgo(20), steps: [
      promptAt('Use the deslop skill.', daysAgo(20)), skillAt('tdd', daysAgo(20)), promptAt('and now?', daysAgo(1)),
    ] }));
    justNow(claudeSession(home, { id: 'both', startedAt: daysAgo(20), steps: [
      promptAt('Use the deslop skill.', daysAgo(20)), skillAt('tdd', daysAgo(20)), promptAt('I said: go.\nUse the deslop skill now.', daysAgo(1)), skillAt('architect', daysAgo(1)), promptAt('ok', daysAgo(1)),
    ] }));
    const engine = createEngine({ home });
    const week = await engine.receipts();
    const row = (v: ReceiptsView, id: string) => v.sessions.filter((s) => s.id === `claude-code:${id}`).map((s) => [s.loaded.map((l) => l.skill), s.unmet.map((u) => u.quote)])[0];
    assert.deepEqual(row(week, 'long'), [[], []]);
    assert.deepEqual(row(week, 'both'), [['architect'], ['Use the deslop skill now.']]);
    assert.deepEqual([week.totals.yours, week.totals.withSkill, week.totals.skillsLoaded, week.totals.unmet], [2, 1, 1, 1]);
    const month = await engine.receipts({ days: 30 });
    assert.deepEqual(row(month, 'long'), [['tdd'], ['Use the deslop skill.']]);
    assert.deepEqual((await engine.receipt('claude-code:long')).loaded.map((l) => l.skill), ['tdd'], 'one session in full has all of it');
  });

  test('a session opens at any age, by its id, with its prompts and what its subagents did', async () => {
    const home = newHome();
    claudeSession(home, { id: 'old1', startedAt: daysAgo(200), offered: [{ name: 'tdd' }], steps: [prompt('Use the tdd skill.'), skillTool('architect')] });
    claudeSession(home, { id: 'helper', subagentOf: 'old1', startedAt: daysAgo(200), steps: [prompt('Write the test.'), skillTool('tdd')] });
    codexSession(home, { id: 'old2', startedAt: daysAgo(90), steps: [prompt('older still')] });
    claudeSession(home, { id: 'new1', steps: [prompt('hi')] });
    const receipts = receiptsOf(home);
    const facts = await receipts.find('claude-code:old1');
    assert.deepEqual([facts?.prompts.map((p) => p.text), facts?.loads.map((l) => l.skill)], [['Use the tdd skill.'], ['architect']]);
    assert.deepEqual((await receipts.detail('claude-code:old1')).unmet, [], 'its subagent loaded tdd');
    assert.equal((await receipts.find('codex:old2'))?.prompts.length, 1);
    assert.equal(await receipts.find('claude-code:nope'), null);
    assert.equal(await receipts.find(''), null);
    // A short look back keeps what a long one read.
    const cached = (): number => Object.keys((JSON.parse(readFileSync(join(home, '.skiller/session-cache.json'), 'utf8')) as { files: object }).files).length;
    assert.equal(cached(), 4);
    await receiptsOf(home).receipts({ days: 7 });
    assert.equal(cached(), 4);
  });

  test('what a listing costs: every skill shown, and the part that is yours, from your newest session', async () => {
    const home = newHome();
    claudeSession(home, { id: 'mine', startedAt: daysAgo(2), offered: [{ name: 'tdd', description: 'Test first.' }, { name: 'org:pdf', description: 'Read PDFs.' }, { name: 'loop' }], steps: [prompt('hi')] });
    claudeSession(home, { id: 'older', startedAt: daysAgo(4), offered: [{ name: 'tdd' }], steps: [prompt('hi')] });
    claudeSession(home, { id: 'trial', startedAt: daysAgo(1), startedBy: 'agent', offered: [{ name: 'why' }], steps: [prompt('go')] });
    const { listing } = (await createEngine({ home }).receipts()).totals;
    assert.deepEqual(listing, { skills: 3, chars: '- tdd: Test first.\n- org:pdf: Read PDFs.\n- loop\n'.length, yours: 1, yourChars: '- tdd: Test first.\n'.length, each: [{ name: 'tdd', chars: '- tdd: Test first.\n'.length }] });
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
  test('Codex is shown a skill that Claude Code may not load by itself, and hides one by its own switch', async () => {
    const home = newHome();
    const skills = join(home, '.agents/skills');
    skill(skills, 'end-of-day', 'disable-model-invocation: true\n');
    skill(skills, 'send-mail');
    mkdirSync(join(skills, 'send-mail/agents'));
    writeFileSync(join(skills, 'send-mail/agents/openai.yaml'), 'interface:\n  display_name: Mail\npolicy:\n  # off\n  allow_implicit_invocation: false\n');
    codexSession(home, { id: 'shown', startedAt: daysAgo(3), offered: [{ name: 'end-of-day' }], steps: [prompt('run the end-of-day skill')] });
    codexSession(home, { id: 'off', startedAt: daysAgo(2), steps: [prompt('run the send-mail skill')] });
    codexSession(home, { id: 'silent', startedAt: daysAgo(1), steps: [prompt('run the end-of-day skill')] });
    assert.deepEqual(unmet(await createEngine({ home }).receipts()).map(([name, why]) => [name, why]), [['end-of-day', 'unknown'], ['send-mail', 'hidden'], ['end-of-day', 'ignored']]);
  });
  test('each comes with what would get it loaded: install it there, type its command, or nothing Skiller can tell', async () => {
    const home = newHome();
    skill(join(home, '.agents/skills'), 'only-shared');
    skill(join(home, '.claude/skills'), 'only-claude');
    skill(join(home, '.claude/skills'), 'end-of-day', 'disable-model-invocation: true\n');
    skill(join(home, '.claude/skills'), 'plain-one');
    const ask = (name: string) => [prompt(`Use the ${name} skill.`)];
    claudeSession(home, { id: 'a', startedAt: daysAgo(1), offered: [{ name: 'tdd' }], steps: ask('only-shared') });
    codexSession(home, { id: 'b', startedAt: daysAgo(2), offered: [{ name: 'tdd' }], steps: ask('only-claude') });
    claudeSession(home, { id: 'c', startedAt: daysAgo(3), steps: ask('end-of-day') });
    claudeSession(home, { id: 'd', startedAt: daysAgo(5), offered: [{ name: 'plain-one' }], steps: ask('plain-one') });
    claudeSession(home, { id: 'e', startedAt: daysAgo(4), offered: [{ name: 'tdd' }], steps: ask('plain-one') });
    codexSession(home, { id: 'f', startedAt: daysAgo(6), steps: ask('only-shared') });
    const v = await createEngine({ home }).receipts();
    assert.deepEqual(v.sessions.map((s) => s.unmet.map((u) => [u.why, u.fix])[0]), [
      ['hidden', 'install'], ['hidden', 'install'], ['hidden', 'asked-only'], ['hidden', 'none'], ['ignored', 'say-command'], ['unknown', 'none'],
    ]);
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
      ['Review this with the council skill', ['council']], ['draw it using my show-visually skill.', ['show-visually']], ['$grill-me', ['grill-me']], ['/show-visually the queue', ['show-visually']],
      ['Merge both.\nUse `grill-me` first', ['grill-me']], ['I want you to use show-visually and grill-me skill', ['show-visually', 'grill-me']], ['Make the plan, then use /grill-me', ['grill-me']], ['Run "/tdd" on it, please', ['tdd']], ['review it with /council', ['council']],
      ['Look at the plan: it is long. Use the council skill on it.', ['council']], ['Do these:\n1. fix the pager\n2. use the tdd skill for the test', ['tdd']], ['Would you use the council skill here?', ['council']],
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
  test('words quoted or dictated, a condition, a plan for later, a page, a route and a variable do not', () => {
    for (const text of [
      'Add this line to the README: use the tdd skill for every fix', 'Add this to AGENTS.md:\n\nUse the tdd skill for every fix.\nRun show-visually.', 'Reply: thanks. Use the council skill next.', 'Tip: use the council skill',
      'He wrote "Plan it, then use the council skill" and left', 'He wrote “First plan. Use the council skill.” and left', 'the docs say `then use /tdd` there',
      'if it fails, use the tdd skill', 'Use the tdd skill when the tests are red', 'use the council skill unless it is late', 'once it is green, run the show-visually skill', 'we can use the council skill later', 'next time use the tdd skill',
      'You will want to use the council skill', 'from now on, use the tdd skill', 'it would be good, please, use the tdd skill',
      '/deploy endpoint returns 500', '/docs endpoint returns 500', '/docs', '/access token is null', '/launch-video page is 404', '/show-visually returns 500', 'then use the /docs endpoint', 'use /launch-video route instead',
      '$access is null', '$access', 'export $access=1', '$grill-me is undefined', 'run $access variable through it',
    ]) assert.deepEqual(asks(text), [], text);
    assert.deepEqual(asks('Add this to AGENTS.md:\n```\nuse the tdd skill\n```\nThen use the council skill.'), ['council'], 'dictation ends with the block');
    assert.deepEqual(asks('Add this to AGENTS.md:\nuse the tdd skill\n\nThen use the council skill.'), ['council'], 'and with its paragraph');
  });
  test('a first word the log marks as a command is one, whatever it looks like', () => {
    const typed = (text: string) => findAsks(text, matchers, { command: true }).map((a) => a.skill);
    assert.deepEqual(typed('/council on this'), ['council']);
    assert.deepEqual(typed('/why is it slow?'), ['why']);
    assert.deepEqual(typed('/compact, the /docs endpoint returns 500'), []);
  });
  test('a long paste is read in time that grows with its length, not its square', () => {
    for (const line of ['/tdd did it\n', 'then use the tdd skil ', '<a <b> /tdd ', '"tdd: $tdd `/tdd. ']) {
      const started = Date.now();
      findAsks(line.repeat(20_000), matchers);
      assert.ok(Date.now() - started < 1500, `${line.trim()}: ${Date.now() - started} ms`);
    }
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
    justNow(claudeSession(home, { id: 'long', startedAt: daysAgo(20), steps: [prompt('go'), skillAt('tdd', daysAgo(20)), skillAt('architect', daysAgo(1))] }));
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
  const loadsFile = (home: string): string => join(home, '.skiller/last-loaded.json');
  const lastLoads = (home: string): Record<string, string> => (JSON.parse(readFileSync(loadsFile(home), 'utf8')) as { skills: Record<string, string> }).skills;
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
    for (const file of [cacheFile(home), loadsFile(home)]) {
      assert.doesNotMatch(readFileSync(file, 'utf8'), /zebra|walrus|Use the/, file);
      assert.equal(statSync(file).mode & 0o777, 0o600, 'only you can read it');
    }
    assert.deepEqual(Object.keys(lastLoads(home)).toSorted((a, b) => a.localeCompare(b)), ['architect', 'grill-me'], 'names and times, nothing about the sessions');
  });
  test('a cached read says what a fresh one said, subagents and agents\' sessions included', async () => {
    const home = newHome();
    claudeSession(home, { id: 'parent', steps: [prompt('use the tdd skill')] });
    // Its subagent only opened the middle of the skill: reached, not loaded.
    claudeSession(home, { id: 'child', subagentOf: 'parent', steps: [prompt('Write the test.'), bash('sed -n 40,90p ~/.agents/skills/tdd/SKILL.md')] });
    const views = async (r: Receipts) => [await r.receipts(), await r.detail('claude-code:parent'), await r.detail('claude-code:agent-child'), await r.find('claude-code:agent-child')];
    const cold = await views(receiptsOf(home));
    assert.deepEqual((cold[0] as ReceiptsView).totals.unmet, 0);
    assert.deepEqual(await views(receiptsOf(home)), cold);
    const { logs } = await readSessions(home, { sinceMs: 0, cache: new SessionCache() });
    assert.equal(logs.length, 2);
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
  test('when a skill last loaded outlives the logs, for a year, and shows once nothing loaded it in the days asked for', async () => {
    const home = seeded();
    const [longAgo, tooOld] = [daysAgo(100), daysAgo(400)];
    mkdirSync(join(home, '.skiller'));
    writePrivateJson(loadsFile(home), { version: 1, skills: { deslop: longAgo, orphan: tooOld, 'gone-skill': longAgo, architect: longAgo, tdd: 7 } });
    const month = await createEngine({ home }).usage();
    assert.deepEqual(month.older, { deslop: longAgo }, 'not one that loaded since, is no longer here, or is over a year old');
    assert.deepEqual(Object.keys(lastLoads(home)).toSorted((a, b) => a.localeCompare(b)), ['architect', 'deslop', 'gone-skill', 'grill-me']);
    const kept = lastLoads(home)['grill-me'] ?? '';
    assert.ok(kept > longAgo);
    assert.deepEqual((await createEngine({ home }).usage({ days: 1 })).older['grill-me'], kept, 'a shorter look back says when, too');
    unlinkSync(join(home, '.claude/projects/-Users-you-src-secret-client-app/a.jsonl'));
    const after = await createEngine({ home }).usage();
    assert.deepEqual([after.skills['grill-me'], after.older['grill-me']], [undefined, kept]);
  });
  test('a date to come, from a wrong clock, is forgotten and never hides a real load', async () => {
    const home = seeded();
    const toCome = daysAgo(-300);
    mkdirSync(join(home, '.skiller'));
    writePrivateJson(loadsFile(home), { version: 1, skills: { 'grill-me': toCome, deslop: toCome } });
    const { older } = await createEngine({ home }).usage();
    assert.equal(older.deslop, undefined, 'nothing knows when it loaded');
    assert.deepEqual(Object.keys(lastLoads(home)).toSorted((a, b) => a.localeCompare(b)), ['architect', 'grill-me']);
    assert.ok((lastLoads(home)['grill-me'] ?? toCome) < new Date().toISOString(), 'the load in the log is the one kept');
  });
  test('nothing new writes nothing, and a broken file is started again', async () => {
    const home = seeded();
    await createEngine({ home }).usage();
    const past = new Date('2026-01-01');
    for (const f of [loadsFile(home), cacheFile(home)]) utimesSync(f, past, past);
    await createEngine({ home }).usage();
    for (const f of [loadsFile(home), cacheFile(home)]) assert.equal(statSync(f).mtimeMs, past.getTime(), f);
    writeFileSync(loadsFile(home), '[1');
    await createEngine({ home }).usage();
    assert.equal(Object.keys(lastLoads(home)).length, 2);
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

test('who may load a skill by itself: each agent reads its own switch, a comment after it or not', () => {
  const home = newHome({ skills: false });
  const loading = (folder: string, name: string) => {
    const found = scan(home).skills.find((s) => s.name === name);
    assert.ok(found, `${folder}/${name}`);
    return [loadingOf(found), loadingOf(found, 'claude-code'), loadingOf(found, 'codex')];
  };
  const make = (folder: string, name: string, extra = '', policy = ''): void => {
    skill(join(home, folder), name, extra);
    if (policy) { mkdirSync(join(home, folder, name, 'agents')); writeFileSync(join(home, folder, name, 'agents/openai.yaml'), policy); }
  };
  make('.claude/skills', 'flagged', 'disable-model-invocation: true # only when I say so\n');
  assert.deepEqual(loading('.claude/skills', 'flagged').slice(0, 2), ['asked', 'asked']);
  make('.claude/skills', 'not-flagged', 'disable-model-invocation: false # not true\n');
  assert.equal(loading('.claude/skills', 'not-flagged')[0], 'automatic');
  make('.agents/skills', 'codex-off', '', 'policy:\n  allow_implicit_invocation: false # quiet\n');
  assert.deepEqual(loading('.agents/skills', 'codex-off'), ['asked', 'automatic', 'asked']);
  make('.claude/skills', 'codex-off', '', 'policy:\n  allow_implicit_invocation: false # quiet\n');
  assert.deepEqual(loading('.claude/skills', 'codex-off'), ['automatic', 'automatic', 'asked'], 'Claude Code has it too, and may load it');
  make('.agents/skills', 'commented', '', 'interface:\n  allow_implicit_invocation: false\npolicy:\n  # allow_implicit_invocation: false\n  allow_implicit_invocation: true\n');
  assert.equal(loading('.agents/skills', 'commented')[0], 'automatic');
});
