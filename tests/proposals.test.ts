// The agent proposes an edit to a skill, on a fake home with the scripted agent: the proposal arrives with its why
// and a diff, becomes a normal save plan, applying it changes the skill and Undo restores it. Built-in skills are
// refused, a proposal made before the skill changed is refused, and a reply with no SKILL.md says so plainly.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { parseProposal } from '../src/engine/proposals.ts';
import { createEngine, type Engine } from '../src/engine/index.ts';
import type { EditProposalView } from '../src/engine/types.ts';
import { makeFixtureHome, makeScoreHistory, NEEDS_SANDBOX, withFakeAgent } from './fixture-home.ts';

const homes: string[] = [];
const engines: Engine[] = [];
const newHome = (args: string[] = []): { home: string; engine: Engine; skillMd: string } => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-proposals-')));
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
async function until(engine: Engine, id: string, done: (p: EditProposalView) => boolean): Promise<EditProposalView> {
  for (let i = 0; i < 300; i++) {
    const p = await engine.proposal(id);
    if (done(p)) return p;
    await sleep(100);
  }
  throw new Error('timed out waiting on the proposal');
}

describe('the agent proposes an edit you approve', () => {
  test('propose, see the why and the diff, approve as a save plan, then undo restores the skill', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    const original = readFileSync(skillMd, 'utf8');
    const started = await engine.proposeEdit({ skill: 'architect', goal: 'Say to name the boundary before changing it.' });
    assert.equal(started.skill, 'architect');
    assert.equal(started.status, 'drafting');
    const ready = await until(engine, started.id, (p) => p.status !== 'drafting');
    assert.equal(ready.status, 'ready', ready.error ?? '');
    assert.equal(ready.error, null);
    assert.equal(ready.stale, null);
    assert.equal(ready.why, 'The skill never said to check this.');
    assert.deepEqual(ready.files.map((f) => [f.path, f.change]), [['SKILL.md', 'modified']]);
    assert.equal(ready.files[0]?.before, original);
    assert.match(ready.files[0]?.after ?? '', /## Checks\n\n- Say to name the boundary before changing it\.\n$/);
    assert.equal(readFileSync(skillMd, 'utf8'), original, 'nothing is written before you approve');
    assert.match(ready.agent.entries[0]?.text ?? '', /^\[skiller:edit\]/, 'the conversation is kept');

    const plan = await engine.planProposal(started.id);
    assert.equal(plan.kind, 'save');
    assert.deepEqual(plan.skills, ['architect']);
    assert.deepEqual(plan.changedFiles, [{ path: 'SKILL.md', change: 'modified' }]);
    const applied = await engine.applyPlan(plan.id);
    assert.equal(applied.failed, 0);
    assert.equal(readFileSync(skillMd, 'utf8'), ready.files[0]?.after);
    assert.equal((await engine.proposal(started.id)).status, 'applied');
    await assert.rejects(engine.planProposal(started.id), /already applied/);

    const history = await engine.history('architect');
    assert.equal(history[0]?.id, applied.id);
    assert.equal(history[0]?.canUndo, true);
    await engine.undo(applied.id);
    assert.equal(readFileSync(skillMd, 'utf8'), original, 'Undo restores the skill');
    assert.equal((await engine.proposal(started.id)).status, 'ready', 'after Undo the proposal can be approved again');
  });

  test('asking again revises the proposal; discarding it closes it', NEEDS_SANDBOX, async () => {
    const { engine } = newHome();
    const started = await engine.proposeEdit({ skill: 'architect', goal: 'Name the boundary first.' });
    await until(engine, started.id, (p) => p.status === 'ready');
    await engine.askProposal({ id: started.id, message: 'Also say to list the callers.' });
    const revised = await until(engine, started.id, (p) => p.status === 'ready' && p.agent.status === 'idle' && /list the callers/.test(p.files[0]?.after ?? ''));
    assert.match(revised.files[0]?.after ?? '', /- Name the boundary first\.\n- Also say to list the callers\.\n$/);
    assert.deepEqual((await engine.skillProposals('architect')).map((p) => p.id), [started.id]);
    const gone = await engine.discardProposal(started.id);
    assert.equal(gone.status, 'discarded');
    assert.deepEqual(await engine.skillProposals('architect'), []);
    await assert.rejects(engine.planProposal(started.id), /discarded/);
  });

  test('a built-in skill is refused with why it is read-only', async () => {
    const { engine } = newHome();
    await assert.rejects(engine.proposeEdit({ skill: 'codex/skill-creator', goal: 'Shorter.' }), /Built into Codex/);
  });

  test('a proposal made before the skill changed is refused: ask again', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome();
    const started = await engine.proposeEdit({ skill: 'architect', goal: 'Name the boundary first.' });
    await until(engine, started.id, (p) => p.status === 'ready');
    writeFileSync(skillMd, `${readFileSync(skillMd, 'utf8')}\nEdited by hand.\n`);
    const view = await engine.proposal(started.id);
    assert.equal(view.stale, 'The skill changed since; ask again.');
    await assert.rejects(engine.planProposal(started.id), /The skill changed since; ask again\./);
    // Asking again gives the agent the skill as it is now, and the new proposal can be approved.
    await engine.askProposal({ id: started.id, message: 'Keep my hand edit.' });
    const fresh = await until(engine, started.id, (p) => p.status === 'ready' && p.agent.status === 'idle' && /Keep my hand edit/.test(p.files[0]?.after ?? ''));
    assert.equal(fresh.stale, null);
    assert.match(fresh.files[0]?.after ?? '', /Edited by hand\./);
    const plan = await engine.planProposal(started.id);
    assert.equal(plan.kind, 'save');
  });

  test('a reply with no SKILL.md block is a plain-words error, not a proposal', NEEDS_SANDBOX, async () => {
    const { engine, skillMd } = newHome(['--bad-edit']);
    const original = readFileSync(skillMd, 'utf8');
    const started = await engine.proposeEdit({ skill: 'architect', goal: 'Tighter steps.' });
    const failed = await until(engine, started.id, (p) => p.status !== 'drafting');
    assert.equal(failed.status, 'failed');
    assert.match(failed.error ?? '', /answered without a new SKILL\.md/);
    assert.deepEqual(failed.files, []);
    await assert.rejects(engine.planProposal(started.id), /answered without a new SKILL\.md/);
    assert.equal(readFileSync(skillMd, 'utf8'), original);
  });

  test('from a run: the agent is given the failed trials, and a skill the run did not use is refused', NEEDS_SANDBOX, async () => {
    const { home, engine } = newHome();
    const { runs } = makeScoreHistory(home);
    const run = runs[5]!;
    await assert.rejects(engine.proposeEdit({ skill: 'grill-me', goal: 'Fix it.', runId: run.id }), new RegExp(`Run #${run.number} didn't use grill-me`));
    const started = await engine.proposeEdit({ skill: 'architect', goal: 'Make the failing tasks pass.', runId: run.id });
    assert.equal(started.runId, run.id);
    const ready = await until(engine, started.id, (p) => p.status === 'ready');
    const brief = ready.agent.entries[0]?.text ?? '';
    assert.match(brief, new RegExp(`Run #${run.number} of .* failed 2 trials`));
    assert.match(brief, /Task review-edge-case \(trial 1\): Answer the reviewer's edge-case comment/);
    assert.match(brief, /Expected: page\(\) returns exactly size items/);
    assert.match(brief, /Failed check: hidden-tests/);
    assert.match(brief, /Never name the eval, its graders or checks, or this fixture's files/, 'the agent is told to teach the habit, not the test');
    assert.equal(ready.why, `Run #${run.number} failed review-edge-case, review-edge-case; the skill never said to check this.`);
  });
});

describe('proposing on T3 Code (a stand-in t3 command)', () => {
  test('a reply still being written is not read; after a restart the proposal finds its thread again', async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-proposals-')));
    homes.push(home);
    makeFixtureHome(home);
    const state = join(home, 'fake-t3.json');
    writeFileSync(join(home, 'reply.md'), 'Name the boundary first.\n\n````skiller-skill\n---\nname: architect\ndescription: "Shape a change across a boundary."\n---\n\n# architect\n\nName the boundary first.\n````\n');
    process.env.FAKE_T3_STATE = state;
    process.env.FAKE_T3_REPLY = join(home, 'reply.md');
    process.env.FAKE_T3_STREAMING_READS = '6';
    const t3Bin = join(import.meta.dirname, '../fixtures/fake-t3/t3.mjs');
    const first = createEngine({ home, t3Bin });
    engines.push(first);
    const started = await first.proposeEdit({ skill: 'architect', goal: 'Name the boundary first.' });
    assert.equal(started.status, 'drafting');
    assert.equal(started.error, null, 'the opening words of a reply still being written are not an error');
    assert.equal(started.agent.label, 'Claude Code via T3 Code', 'names the agent T3 Code runs it on, not T3 Code alone');
    assert.equal(started.agent.model, 'claude-test', 'and the model the thread runs');
    await first.close();

    const second = createEngine({ home, t3Bin });
    engines.push(second);
    const ready = await until(second, started.id, (p) => p.status === 'ready');
    assert.equal(ready.why, 'Name the boundary first.');
    assert.match(ready.agent.link ?? '', /^https:\/\/app\.t3\.codes\/threads\//, 'the proposal links to the T3 thread');
    assert.equal(ready.agent.label, 'Claude Code via T3 Code', 'a restart still names the agent');
    const plan = await second.planProposal(started.id);
    assert.ok(plan.ops.some((o) => o.kind === 'write-file'), 'a ready proposal plans its write');
    assert.equal((JSON.parse(readFileSync(state, 'utf8')) as { starts: number }).starts, 1, 'no second thread');
  });
});

describe('reading the agent\'s proposal', () => {
  test('fences inside the SKILL.md stay inside it; other files come in their own blocks', () => {
    const skill = '---\nname: x\ndescription: "Do x."\n---\n\n```bash\nls\n```\n';
    const reply = `Because.\n\n\`\`\`\`skiller-skill\n${skill}\`\`\`\`\n\n\`\`\`\`skiller-file path=references/a.md\nA.\n\`\`\`\`\n`;
    const { why, files } = parseProposal(reply, 'x');
    assert.equal(why, 'Because.');
    assert.deepEqual(files, [{ path: 'SKILL.md', content: skill }, { path: 'references/a.md', content: 'A.\n' }]);
  });

  test('a path outside the folder, or a SKILL.md that renames the skill, is refused', () => {
    const ok = '````skiller-skill\n---\nname: x\ndescription: "D."\n---\n````\n';
    assert.throws(() => parseProposal(`${ok}\`\`\`\`skiller-file path=../y/SKILL.md\nY\n\`\`\`\`\n`, 'x'), /outside x's folder/);
    assert.throws(() => parseProposal(ok.replace('name: x', 'name: y'), 'x'), /name must stay x/);
  });
});
