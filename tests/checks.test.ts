// "Does it fire?" on a fake home with the scripted agent: the agent drafts six prompts, one Run checks each in an
// empty folder with only the skill installed, the score reads right of total, an Improve from the check's misses
// raises it, and the next run shows before → after. Nothing is written to the skill until you approve the edit.
// Also: the session-log reader that ranks skills by use.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { claudeLineSkills, codexLineSkills, readUsage } from '../src/core/usage.ts';
import { loadsSkill, parseCheckDraft } from '../src/engine/checks.ts';
import { createEngine, type Engine } from '../src/engine/index.ts';
import type { CheckView, EditProposalView } from '../src/engine/types.ts';
import { makeFixtureHome, NEEDS_SANDBOX, SESSION_USES, withFakeAgent, withSessionLogs } from './fixture-home.ts';

const homes: string[] = [];
const engines: Engine[] = [];
const newHome = (args: string[] = []): { home: string; engine: Engine; skillMd: string } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-checks-')));
  homes.push(home);
  const { stack } = makeFixtureHome(home);
  withFakeAgent(home, args);
  const engine = createEngine({ home });
  engines.push(engine);
  return { home, engine, skillMd: join(stack, 'skills/architect/SKILL.md') };
};
after(async () => {
  for (const e of engines) await e.close();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, what: string): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const v = await read();
    if (done(v)) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting on ${what}`);
}
const drafted = (v: CheckView) => v.prompts.length > 0 || v.drafting?.status === 'failed';
const finished = (v: CheckView) => v.latest !== null && v.latest.status !== 'running';

describe('does it fire?', () => {
  test('draft six prompts, run, read 4/6; improve from the misses; re-check reads 4/6 → 6/6', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    const original = readFileSync(skillMd, 'utf8');
    const empty = await engine.check('architect');
    assert.deepEqual(empty.prompts, []);
    assert.equal(empty.latest, null);
    assert.equal(empty.blocked, null, 'the scripted agent can run trials here');
    assert.deepEqual(empty.limits, { trials: 0, secondsEach: 120, spendUsd: 1, atOnce: 3 });

    await engine.draftCheck('architect');
    const ready = await until(() => engine.check('architect'), drafted, 'the draft');
    assert.equal(ready.drafting, null, ready.drafting?.error ?? '');
    assert.equal(ready.prompts.length, 6);
    assert.deepEqual(ready.prompts.map((p) => p.should), [true, true, true, false, false, false]);
    assert.equal(ready.draftedBy, 'Scripted agent');

    await engine.runCheck('architect');
    const first = await until(() => engine.check('architect'), finished, 'the first run');
    assert.equal(first.latest?.status, 'done');
    assert.equal(first.last?.right, 4, JSON.stringify(first.last?.results.map((r) => [r.text, r.state, r.reason])));
    assert.equal(first.last?.total, 6);
    assert.deepEqual(first.last?.fires, { right: 1, of: 3 });
    assert.deepEqual(first.last?.quiet, { right: 3, of: 3 });
    assert.equal(first.before, null, 'one run: nothing to compare yet');
    assert.equal(first.edited, false);
    const fired = first.last?.results.find((r) => r.state === 'fired');
    assert.ok(fired?.events.some((e) => e.kind === 'skill' && /architect/.test(e.text)), 'the transcript shows the load');
    assert.equal(readFileSync(skillMd, 'utf8'), original, 'a check never writes to the skill');
    assert.deepEqual((await engine.checks()).find((c) => c.skill === 'architect'), { skill: 'architect', last: { right: 4, total: 6, errors: 0, at: first.last?.endedAt ?? '', costUsd: first.last?.costUsd ?? null }, before: null, running: false, edited: false });

    const proposal = await engine.proposeEdit({ skill: 'architect', goal: 'Fire on the prompts it missed.', fromCheck: true });
    const done = await until(() => engine.proposal(proposal.id), (p: EditProposalView) => p.status !== 'drafting', 'the proposal');
    assert.equal(done.status, 'ready', done.error ?? '');
    assert.match(done.agent.entries[0]?.text ?? '', /should have loaded the skill for these/);
    const applied = await engine.applyPlan((await engine.planProposal(proposal.id)).id);
    assert.equal(applied.failed, 0);
    await engine.scan();
    assert.equal((await engine.check('architect')).edited, true, 'the edit makes the score out of date');

    await engine.runCheck('architect');
    const second = await until(() => engine.check('architect'), (v) => finished(v) && v.latest?.number === 2, 'the re-check');
    assert.equal(second.last?.right, 6);
    assert.equal(second.before?.right, 4, 'before → after on the same prompts');
    assert.equal(second.edited, false);
    assert.deepEqual(second.history.map((h) => h.right), [4, 6]);
  });

  test('Add fresh prompts: six new ones beside the old, unlike them; the next run is on all twelve', NEEDS_SANDBOX, async () => {
    const { engine } = newHome();
    await engine.draftCheck('architect');
    const first = await until(() => engine.check('architect'), drafted, 'the draft');
    await engine.runCheck('architect');
    await until(() => engine.check('architect'), finished, 'the run');
    await engine.draftCheck('architect', { fresh: true });
    const more = await until(() => engine.check('architect'), (v) => v.prompts.length > 6 || v.drafting?.status === 'failed', 'fresh prompts');
    assert.equal(more.drafting, null, more.drafting?.error ?? '');
    assert.equal(more.prompts.length, 12);
    assert.deepEqual(more.prompts.slice(0, 6), first.prompts, 'the old six stay, first');
    assert.equal(new Set(more.prompts.map((p) => p.text)).size, 12, 'none repeated');
    assert.equal(more.promptsChanged, true, 'the score is on the old six: Re-check');
  });

  test('prompts edited by hand are kept; a blank one is refused; a run on new prompts has no before', NEEDS_SANDBOX, async () => {
    const { engine } = newHome();
    await assert.rejects(engine.runCheck('tdd'), /Draft the prompts first/);
    await assert.rejects(engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: '  ', should: true }] }), /empty/);
    const saved = await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: 'Write the failing test first, then the code.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    assert.equal(saved.prompts.length, 2);
    assert.equal(saved.draftedBy, null);
    await engine.runCheck('tdd');
    const run = await until(() => engine.check('tdd'), finished, 'the run');
    assert.equal(run.last?.total, 2);
    assert.equal(run.last?.right, 2);
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [...run.prompts, { id: 'c', text: 'Rename this variable.', should: false }] });
    assert.equal((await engine.check('tdd')).promptsChanged, true);
    await engine.runCheck('tdd');
    const next = await until(() => engine.check('tdd'), (v) => finished(v) && v.latest?.number === 2, 'the second run');
    assert.equal(next.before, null, 'different prompts: no before → after');
  });

  test('before → after needs the same agent: a run on another is a fresh baseline', NEEDS_SANDBOX, async () => {
    const { home, engine } = newHome();
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: 'Write the failing test first, then the code.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    await engine.runCheck('tdd');
    await until(() => engine.check('tdd'), finished, 'the run');
    const file = join(home, '.skiller/agent.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"Scripted agent"', '"Another agent"'));
    await engine.runCheck('tdd');
    const next = await until(() => engine.check('tdd'), (v) => finished(v) && v.latest?.number === 2, 'the second run');
    assert.equal(next.last?.agent, 'Another agent');
    assert.equal(next.before, null, 'another agent: no before → after');
    assert.equal(next.agentChanged, true);
  });

  test('with your other skills installed: the run says how many, and compares only with runs alike', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: 'Write the failing test first, then the code.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    const ready = await engine.check('tdd');
    assert.ok(ready.othersAvailable > 0, 'the fixture home has other skills of yours');
    await engine.runCheck('tdd');
    const alone = await until(() => engine.check('tdd'), finished, 'the run alone');
    assert.equal(alone.last?.others, 0);
    assert.match(alone.last?.results[0]?.events[0]?.text ?? '', /with only tdd installed/);
    await engine.runCheck('tdd', { others: true });
    const crowd = await until(() => engine.check('tdd'), (v) => finished(v) && v.latest?.number === 2, 'the run with others');
    assert.equal(crowd.last?.others, ready.othersAvailable);
    assert.match(crowd.last?.results[0]?.events[0]?.text ?? '', new RegExp(`with tdd and your ${ready.othersAvailable} other skills installed`));
    assert.equal(crowd.before, null, 'alone and with others: no before → after');
    await engine.runCheck('tdd', { others: true });
    const again = await until(() => engine.check('tdd'), (v) => finished(v) && v.latest?.number === 3, 'a second run with others');
    assert.equal(again.before?.number, 2, 'two runs with others compare');
    // Another skill of yours changed: the competition changed, so it's a fresh baseline.
    writeFileSync(skillMd, `${readFileSync(skillMd, 'utf8')}\nEdited.\n`);
    await engine.scan();
    await engine.runCheck('tdd', { others: true });
    const changed = await until(() => engine.check('tdd'), (v) => finished(v) && v.latest?.number === 4, 'a run after another skill changed');
    assert.equal(changed.before, null, 'another skill\'s new revision: no before → after');
    assert.equal(changed.agentChanged, true, 'and it says the setup changed');
    // Compare answers with your others: both sides get them.
    await engine.compareAnswers({ skill: 'tdd', prompt: 'a', others: true });
    const compared = await until(() => engine.check('tdd'), (v) => v.compares[0]?.status === 'done', 'both answers with others');
    assert.equal(compared.compares[0]?.others, ready.othersAvailable);
  });

  test('a link that leads nowhere inside another skill does not stop a run with your other skills', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    symlinkSync(join(dirname(skillMd), 'gone-for-good.md'), join(dirname(skillMd), 'dangling.md'));
    await engine.scan();
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: 'Write the failing test first, then the code.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    await engine.runCheck('tdd', { others: true });
    const run = await until(() => engine.check('tdd'), finished, 'the run with others');
    assert.equal(run.last?.errors, 0, run.last?.results.map((r) => r.reason).filter(Boolean).join(' ') ?? '');
  });

  test('compare answers: one prompt answered with the skill and without, and which is better', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    const original = readFileSync(skillMd, 'utf8');
    await engine.saveCheckPrompts({ skill: 'architect', prompts: [{ id: 'a', text: 'Help me shape this change across the boundary.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    await assert.rejects(engine.pickAnswer({ skill: 'architect', prompt: 'a', pick: 'with' }), /Compare those answers first/);
    const started = await engine.compareAnswers({ skill: 'architect', prompt: 'a' });
    assert.equal(started.compares[0]?.status, 'running');
    await assert.rejects(engine.compareAnswers({ skill: 'architect', prompt: 'a' }), /being compared/);
    const done = await until(() => engine.check('architect'), (v) => v.compares[0]?.status === 'done', 'both answers');
    const c = done.compares[0];
    assert.equal(c?.with.state, 'done', c?.with.reason ?? '');
    assert.equal(c?.without.state, 'done', c?.without.reason ?? '');
    assert.equal(c?.with.loaded, true, 'with it installed, the agent loaded it');
    assert.equal(c?.without.loaded, false);
    assert.match(c?.with.text ?? '', /Following architect/);
    assert.match(c?.without.text ?? '', /short answer/);
    assert.notEqual(c?.with.text, c?.without.text);
    assert.equal(c?.pick, null);
    const picked = await engine.pickAnswer({ skill: 'architect', prompt: 'a', pick: 'with' });
    assert.equal(picked.compares[0]?.pick, 'with');
    await assert.rejects(engine.pickAnswer({ skill: 'architect', prompt: 'a', pick: 'better' as never }), /Pick with, without or same/);
    assert.equal((await engine.check('architect')).compares.length, 1, 'one comparison a prompt');
    // A prompt it doesn't load the skill for: both answers ran without it, so there's nothing to judge.
    await engine.saveCheckPrompts({ skill: 'architect', prompts: [...done.prompts, { id: 'c', text: 'Walk me through this, step by step.', should: true }] });
    await engine.compareAnswers({ skill: 'architect', prompt: 'c' });
    const unloaded = await until(() => engine.check('architect'), (v) => v.compares.find((x) => x.prompt === 'c')?.status === 'done', 'answers without a load');
    assert.equal(unloaded.compares.find((x) => x.prompt === 'c')?.with.loaded, false);
    await assert.rejects(engine.pickAnswer({ skill: 'architect', prompt: 'c', pick: 'same' }), /didn't load architect/);
    assert.equal(readFileSync(skillMd, 'utf8'), original, 'comparing never writes to the skill');
  });

  test('runs from before setups were recorded never compare: a fresh baseline', NEEDS_SANDBOX, async () => {
    const { home, engine } = newHome();
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: 'Write the failing test first, then the code.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    await engine.runCheck('tdd');
    await until(() => engine.check('tdd'), finished, 'the first run');
    await engine.runCheck('tdd');
    const two = await until(() => engine.check('tdd'), (v) => finished(v) && v.latest?.number === 2, 'the second run');
    assert.equal(two.before?.number, 1, 'recorded setups, alike: comparable');
    const file = join(home, '.skiller/checks/tdd.json');
    const f = JSON.parse(readFileSync(file, 'utf8')) as { runs: { setup?: string }[] };
    for (const r of f.runs) delete r.setup;
    writeFileSync(file, JSON.stringify(f));
    const legacy = await engine.check('tdd');
    assert.equal(legacy.before, null, 'setup unknown: no before → after');
    assert.equal(legacy.agentChanged, true, 'it says to start a fresh baseline');
  });

  test('an agent that fails is an error, never a pass for a prompt it should stay off', NEEDS_SANDBOX, async () => {
    const { home, engine } = newHome();
    writeFileSync(join(home, '.skiller/agent.json'), JSON.stringify({ backend: 'acp', agent: 'fake', agents: [{ id: 'fake', name: 'Broken agent', command: process.execPath, args: ['-e', 'process.exit(1)'], apiHosts: [] }] }));
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    await engine.runCheck('tdd');
    const run = await until(() => engine.check('tdd'), finished, 'the run');
    assert.equal(run.last?.results[0]?.state, 'error');
    assert.equal(run.last?.right, 0);
    assert.equal(run.last?.errors, 1);
    // Nothing to judge when a side has no answer.
    await engine.saveCheckPrompts({ skill: 'tdd', prompts: [{ id: 'a', text: 'Write the failing test first.', should: true }, { id: 'b', text: 'What time is it in Tokyo?', should: false }] });
    await engine.compareAnswers({ skill: 'tdd', prompt: 'a' });
    const failed = await until(() => engine.check('tdd'), (v) => v.compares[0]?.status === 'done', 'both sides, failed');
    assert.equal(failed.compares[0]?.with.state, 'error');
    await assert.rejects(engine.pickAnswer({ skill: 'tdd', prompt: 'a', pick: 'with' }), /no answer/, 'a failed side can\'t be judged');
  });

  test('More prompts twice never gives two prompts one id', NEEDS_SANDBOX, async () => {
    const { engine } = newHome();
    await engine.draftCheck('architect');
    const first = await until(() => engine.check('architect'), drafted, 'the draft');
    // The six there carry the ids an earlier More prompts minted (f + the drafted id), as after editing down to six.
    await engine.saveCheckPrompts({ skill: 'architect', prompts: first.prompts.map((p) => ({ ...p, id: `f${p.id}` })) });
    await engine.draftCheck('architect', { fresh: true });
    const again = await until(() => engine.check('architect'), (v) => v.prompts.length > 6 || v.drafting?.status === 'failed', 'fresh prompts again');
    assert.equal(again.drafting, null, again.drafting?.error ?? '');
    assert.equal(new Set(again.prompts.map((p) => p.id)).size, again.prompts.length, `unique ids: ${again.prompts.map((p) => p.id).join(' ')}`);
  });

  test('prompts saved while a draft runs are kept; a cancelled draft is over when cancel returns', NEEDS_SANDBOX, async () => {
    const { engine } = newHome(['--delay-ms', '1500']);
    const mine = Array.from({ length: 6 }, (_, i) => ({ id: `m${i}`, text: `My own prompt number ${i}.`, should: i < 3 }));
    await engine.draftCheck('architect');
    assert.equal((await engine.check('architect')).drafting?.status, 'drafting');
    await engine.saveCheckPrompts({ skill: 'architect', prompts: mine });
    await new Promise((r) => setTimeout(r, 2500));
    assert.deepEqual((await engine.check('architect')).prompts.map((p) => p.id), mine.map((p) => p.id), 'the late draft never overwrites them');
    await engine.draftCheck('architect');
    const cancelled = await engine.cancelCheck('architect');
    assert.equal(cancelled.drafting, null, 'no draft left running');
    await engine.draftCheck('architect');
    assert.equal((await engine.check('architect')).drafting?.status, 'drafting', 'a new draft starts at once');
    await engine.cancelCheck('architect');
  });

  test('a picked agent that is not on this computer blocks Draft and Run, saying what is missing', NEEDS_SANDBOX, async () => {
    const { home, engine } = newHome();
    writeFileSync(join(home, '.skiller/agent.json'), JSON.stringify({ backend: 'acp', agent: 'codex', agents: [{ id: 'codex', name: 'Codex', command: '/nonexistent/codex-acp', needs: '/nonexistent/codex', apiHosts: [] }] }));
    const v = await engine.check('architect');
    assert.match(v.blocked ?? '', /Codex needs the \/nonexistent\/codex command/);
    assert.match(v.draftBlocked ?? '', /Codex needs the \/nonexistent\/codex command/, 'Draft too: Codex would draft');
  });

  test('with T3 Code picked, Draft is never blocked by what trials need', async () => {
    const { home, engine } = newHome();
    writeFileSync(join(home, '.skiller/agent.json'), JSON.stringify({ backend: 't3', agent: 'codex', agents: [{ id: 'codex', name: 'Codex', command: '/nonexistent/codex-acp', needs: '/nonexistent/codex', apiHosts: [] }] }));
    assert.equal((await engine.check('architect')).draftBlocked, null, 'T3 Code drafts outside the sandbox');
  });

  test('cancel keeps the prompts that finished', NEEDS_SANDBOX, async () => {
    const { engine } = newHome(['--delay-ms', '400']);
    await engine.saveCheckPrompts({ skill: 'architect', prompts: Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, text: `Tell me a fact number ${i}.`, should: false })) });
    await engine.runCheck('architect');
    await assert.rejects(engine.runCheck('architect'), /is running/);
    await until(() => engine.check('architect'), (v) => (v.latest?.results.some((r) => r.state === 'quiet') ?? false), 'a finished prompt');
    const cancelled = await engine.cancelCheck('architect');
    assert.equal(cancelled.latest?.status, 'cancelled');
    assert.ok(cancelled.latest?.results.some((r) => r.state === 'quiet'), 'finished prompts stay');
    assert.ok(cancelled.latest?.results.some((r) => r.state === 'cancelled'));
    assert.equal(cancelled.last, null, 'a cancelled run is no score');
  });

  test('checks() summary list matches check() detail and updates when the check file or skill changes', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    assert.deepEqual(await engine.checks(), []);
    await engine.saveCheckPrompts({ skill: 'architect', prompts: [{ id: 's1', text: 'Design a clean module.', should: true }, { id: 'n1', text: 'What is 2+2?', should: false }] });
    await engine.runCheck('architect');
    await until(() => engine.check('architect'), (v) => v.latest?.status === 'done', 'first run');

    const detail = await engine.check('architect');
    const [summary] = await engine.checks();
    assert.ok(summary && detail.last);
    assert.deepEqual(summary, {
      skill: 'architect',
      last: { right: detail.last.right, total: detail.last.total, errors: detail.last.errors, at: detail.last.endedAt ?? detail.last.startedAt, costUsd: detail.last.costUsd },
      before: null,
      running: false,
      edited: false,
    });

    // Editing the skill marks the summary edited after a rescan.
    writeFileSync(skillMd, `${readFileSync(skillMd, 'utf8')}\nExtra guidance.\n`);
    await engine.scan();
    const [afterEdit] = await engine.checks();
    assert.equal(afterEdit?.edited, true);
  });
});

describe('parsing', () => {
  test('a draft needs both kinds; extra prompts are cut to three each', () => {
    const p = parseCheckDraft('ok\n```skiller-check\n{"should":["a","b","c","d"],"shouldNot":["x"]}\n```');
    assert.deepEqual(p.map((x) => [x.id, x.should]), [['s1', true], ['s2', true], ['s3', true], ['n1', false]]);
    assert.throws(() => parseCheckDraft('no block'), /The agent sent no prompts\. Draft again, or write your own\.$/);
    assert.throws(() => parseCheckDraft('```skiller-check\n{"should":["a"]}\n```'), /The agent sent only one kind of prompt\./);
  });
  test('a load is the Skill tool or a read of its SKILL.md, nothing else', () => {
    assert.equal(loadsSkill({ role: 'tool', text: 'Load skill: architect' }, 'architect'), true);
    assert.equal(loadsSkill({ role: 'tool', text: 'Load skill: plugin:architect' }, 'architect'), true);
    assert.equal(loadsSkill({ role: 'tool', text: 'Read /h/.claude/skills/architect/SKILL.md' }, 'architect'), true);
    assert.equal(loadsSkill({ role: 'tool', text: 'Read /h/.claude/skills/architecture/SKILL.md' }, 'architect'), false);
    assert.equal(loadsSkill({ role: 'assistant', text: 'skills/architect/SKILL.md' }, 'architect'), false);
  });
});

describe('usage from session logs', () => {
  test('counts sessions per skill over 30 days, from Claude Code and Codex tool calls only', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-usage-')));
    homes.push(home);
    withSessionLogs(home);
    const u = await readUsage(home);
    assert.deepEqual(Object.fromEntries(Object.entries(u.skills).map(([k, v]) => [k, v.uses])), { ...SESSION_USES, compact: 4 });
    assert.equal(u.skills.deslop, undefined, '40 days ago is outside the window');
    assert.deepEqual(u.sources.map((s) => s.source), ['claude-code', 'codex']);
  });
  test('line readers ignore instructions that list skills', () => {
    assert.deepEqual(codexLineSkills(JSON.stringify({ type: 'session_meta', payload: { text: 'see skills/x/SKILL.md (a function_call)' } })), []);
    assert.deepEqual(claudeLineSkills(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'skills/x/SKILL.md "tool_use"' }] } })), []);
    assert.deepEqual(claudeLineSkills(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } })), []);
    assert.deepEqual(claudeLineSkills(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'plugin:architect' } }] } })), ['architect']);
    assert.deepEqual(claudeLineSkills(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/h/.agents/skills/tdd/SKILL.md' } }] } })), ['tdd']);
    assert.deepEqual(claudeLineSkills(JSON.stringify({ type: 'user', message: { content: '<command-name>/bald-mode</command-name>' } })), ['bald-mode']);
  });
  test('persisted usage cache survives a relaunch, ignores malformed cache files, and re-reads modified logs', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-usage-cache-')));
    homes.push(home);
    makeFixtureHome(home);
    withSessionLogs(home);
    const cacheFile = join(home, '.skiller', 'usage-cache.json');

    const first = await createEngine({ home }).usage();
    assert.equal(existsSync(cacheFile), true, 'cache file written under ~/.skiller');
    assert.equal(first.skills.architect?.uses, SESSION_USES.architect);

    // A fresh engine reads identical usage from the persisted cache.
    const second = await createEngine({ home }).usage();
    assert.deepEqual(second, first);

    // Malformed cache file is ignored without failing and rebuilt cleanly.
    writeFileSync(cacheFile, '{not valid json');
    const recovered = await createEngine({ home }).usage();
    assert.deepEqual(recovered, first);

    // Wrong version / malformed entries are ignored cleanly.
    writeFileSync(cacheFile, JSON.stringify({ version: 2, files: { '/bad': { mtimeMs: 'nope' } } }));
    const cleaned = await createEngine({ home }).usage();
    assert.deepEqual(cleaned, first);

    // Adding a new log file is picked up on the next relaunch.
    const extra = join(home, '.claude/projects/-Users-you-src-lib/extra.jsonl');
    writeFileSync(extra, `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'architect' } }] } })}\n`);
    const updated = await createEngine({ home }).usage();
    assert.equal(updated.skills.architect?.uses, SESSION_USES.architect + 1);
  });
  test('a resumed Codex session in an old date folder still counts: the session file, not its folder, has the time', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-codex-resume-')));
    homes.push(home);
    const oldDir = join(home, '.codex/sessions/2020/01/02');
    mkdirSync(oldDir, { recursive: true });
    const file = join(oldDir, 'resumed.jsonl');
    const now = new Date('2026-12-15T12:00:00Z');
    writeFileSync(file, `${JSON.stringify({ timestamp: now.toISOString(), type: 'response_item', payload: { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'cat skills/deslop/SKILL.md' }) } })}\n`);
    const ancient = new Date('2020-01-02T12:00:00Z');
    for (const p of [oldDir, join(home, '.codex/sessions/2020/01'), join(home, '.codex/sessions/2020')]) utimesSync(p, ancient, ancient);
    utimesSync(file, now, now);
    const u = await readUsage(home, { now, days: 30 });
    assert.equal(u.skills.deslop?.uses, 1);
  });
  test('a cached log never counts a use that has since left the window', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-usage-window-')));
    homes.push(home);
    const file = join(home, '.claude/projects/-Users-you-src-app/s.jsonl');
    mkdirSync(join(file, '..'), { recursive: true });
    const use = (skill: string, at: string) => JSON.stringify({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: skill, name: 'Skill', input: { skill } }] } });
    writeFileSync(file, `${use('old-one', '2026-11-01T12:00:00Z')}\n${use('recent', '2026-11-20T12:00:00Z')}\n`);
    const written = new Date('2026-11-20T12:00:00Z');
    utimesSync(file, written, written);
    const cache = new Map();
    const early = await readUsage(home, { now: new Date('2026-11-25T12:00:00Z'), cache });
    assert.deepEqual(Object.keys(early.skills).sort(), ['old-one', 'recent']);
    const later = await readUsage(home, { now: new Date('2026-12-15T12:00:00Z'), cache });
    assert.deepEqual(Object.keys(later.skills), ['recent'], 'the 1 Nov use is out of the window, cache or not');
  });
});
