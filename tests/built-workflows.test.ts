// Workflows you build from your own skills, through the engine: saved to `.skiller/workflows/<id>.json` and nowhere
// else, listed first, opened as a map whose edges carry each step's when and how, changed, deleted and put back, and
// refused when they name a built-in skill or repeat one. A step whose skill is gone shows as missing.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createEngine, type Engine } from '../src/engine/index.ts';
import { hashFolder } from '../src/core/hash.ts';
import { makeFixtureHome } from './fixture-home.ts';

const homes: string[] = [];
after(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });
const newHome = (): { home: string; engine: Engine } => {
  const home = mkdtempSync(join(tmpdir(), 'skiller-built-'));
  homes.push(home);
  makeFixtureHome(home);
  return { home, engine: createEngine({ home }) };
};

/** Every skill folder of the fixture home, hashed: the sources and the agents' folders. */
const skillFolders = (home: string): string => ['src/stack', '.agents/skills', '.claude/skills'].map((d) => hashFolder(join(home, d)).hash).join(' ');

const SHIP = {
  title: 'Ship a feature',
  description: 'Shape, test, clean up.',
  entry: 'architect',
  steps: [
    { skill: 'tdd', when: 'once the change is shaped', how: 'with the acceptance criteria' },
    { skill: 'deslop', when: 'before the PR', how: 'on the diff' },
  ],
};

describe('a workflow you build', () => {
  let home: string;
  let engine: Engine;
  let skillsBefore: string;
  before(() => { ({ home, engine } = newHome()); skillsBefore = skillFolders(home); });

  test('saving writes one JSON file under .skiller/workflows and touches no skill folder', async () => {
    const map = await engine.createWorkflow(SHIP);
    assert.equal(map.id, 'built:ship-a-feature');
    assert.deepEqual(readdirSync(join(home, '.skiller/workflows')), ['ship-a-feature.json']);
    const saved = JSON.parse(readFileSync(join(home, '.skiller/workflows/ship-a-feature.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(saved.entry, 'architect');
    assert.deepEqual(saved.steps, SHIP.steps);
    assert.equal(skillFolders(home), skillsBefore, 'no skill file changed');
  });

  test('it is listed first, as built, beside the workflows from the files', async () => {
    const list = await engine.workflows();
    assert.deepEqual(list[0], { id: 'built:ship-a-feature', kind: 'built', title: 'Ship a feature', skill: 'architect' });
    assert.ok(list.some((e) => e.kind === 'playbook'), 'the derived ones are still there');
  });

  test('its map is the entry and the steps in order, each edge saying when and how', async () => {
    const w = await engine.workflow('built:ship-a-feature');
    assert.equal(w.kind, 'built');
    assert.equal(w.entry, 'skill:architect');
    assert.deepEqual(w.nodes.map((n) => [n.label, n.group, n.stage, n.missing]), [['architect', 'entry', undefined, false], ['tdd', 'skill', 0, false], ['deslop', 'skill', 1, false]]);
    assert.deepEqual(w.edges.map((e) => [e.from, e.to, e.calls[0]?.via, e.calls[0]?.context]), [
      ['skill:architect', 'skill:tdd', 'list', 'When: once the change is shaped\nHow: with the acceptance criteria'],
      ['skill:architect', 'skill:deslop', 'list', 'When: before the PR\nHow: on the diff'],
    ]);
    assert.ok(w.edges[0]?.calls[0]?.file.endsWith('.skiller/workflows/ship-a-feature.json'));
    assert.equal(w.built?.description, 'Shape, test, clean up.');
    // The map's skills read like any other workflow's.
    assert.match(await engine.readSkillFile(w.nodes[1]!.path), /Test first/);
  });

  test('the skill drawer names the built workflows a skill sits in; one skill can sit in several', async () => {
    await engine.createWorkflow({ title: 'Just test', entry: 'grill-me', steps: [{ skill: 'tdd', when: 'always', how: '' }] });
    const detail = await engine.skillDetail('tdd');
    assert.ok(detail.workflows.includes('Ship a feature') && detail.workflows.includes('Just test'), detail.workflows.join(', '));
  });

  test('editing keeps the id and creation time, even with a new title', async () => {
    const before = JSON.parse(readFileSync(join(home, '.skiller/workflows/ship-a-feature.json'), 'utf8')) as { createdAt: string };
    const w = await engine.updateWorkflow({ id: 'built:ship-a-feature', title: 'Ship it', entry: 'architect', steps: [SHIP.steps[1]!, SHIP.steps[0]!] });
    assert.equal(w.id, 'built:ship-a-feature');
    assert.equal(w.title, 'Ship it');
    assert.deepEqual(w.nodes.slice(1).map((n) => n.label), ['deslop', 'tdd'], 'the new order');
    assert.equal(w.built?.createdAt, before.createdAt);
  });

  test('what can\'t be saved says why', async () => {
    const base = { title: 'Bad', entry: 'architect', steps: [{ skill: 'tdd', when: '', how: '' }] };
    await assert.rejects(engine.createWorkflow({ ...base, title: '  ' }), /title/);
    await assert.rejects(engine.createWorkflow({ ...base, entry: 'skill-creator' }), /skill-creator is not one of your skills/, 'a built-in skill is not yours to build with');
    await assert.rejects(engine.createWorkflow({ ...base, steps: [{ skill: 'figma-use', when: '', how: '' }] }), /figma-use is not one of your skills/);
    await assert.rejects(engine.createWorkflow({ ...base, steps: [...base.steps, ...base.steps] }), /tdd is a step twice/);
    await assert.rejects(engine.createWorkflow({ ...base, steps: [{ skill: 'architect', when: '', how: '' }] }), /starts the workflow/);
    await assert.rejects(engine.createWorkflow({ ...base, steps: [] }), /at least one step/);
    await assert.rejects(engine.createWorkflow({ ...base, title: 'Just test!' }), /already have a workflow called Just test/);
    assert.equal(existsSync(join(home, '.skiller/workflows/bad.json')), false);
  });

  test('delete hands back the workflow, and restoring it puts it back as it was', async () => {
    const before = readFileSync(join(home, '.skiller/workflows/just-test.json'), 'utf8');
    const gone = await engine.deleteWorkflow('just-test');
    assert.equal(existsSync(join(home, '.skiller/workflows/just-test.json')), false);
    assert.equal((await engine.workflows()).some((e) => e.id === 'built:just-test'), false);
    await assert.rejects(engine.workflow('built:just-test'), /No workflow of yours/);
    await engine.restoreWorkflow(gone);
    assert.equal(readFileSync(join(home, '.skiller/workflows/just-test.json'), 'utf8'), before);
  });

  test('a step whose skill is gone shows as missing, not an error', async () => {
    renameSync(join(home, 'src/stack/skills/deslop'), join(home, 'deslop-away'));
    await engine.scan();
    const w = await engine.workflow('built:ship-a-feature');
    assert.deepEqual(w.nodes.filter((n) => n.missing).map((n) => n.label), ['deslop']);
  });
});
