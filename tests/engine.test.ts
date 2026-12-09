// The engine behind SkillerApi: the Overview on the fixture, empty and large homes, the same Overview headless and
// through the app's IPC channel, and the channel refusing anything that isn't an API method.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { registerApi } from '../app/main/router.ts';
import { CHANNELS } from '../app/bridge.ts';
import { createEngine } from '../src/engine/index.ts';
import { NEEDS_YOU_MAX } from '../src/engine/overview.ts';
import type { Workflow, WorkflowEntry } from '../src/core/types.ts';
import type { Overview } from '../src/engine/types.ts';
import { makeFixtureHome, makeLargeLibrary } from './fixture-home.ts';

const cli = join(import.meta.dirname, '../src/cli.ts');
const homes: string[] = [];
const newHome = (): string => { const h = mkdtempSync(join(tmpdir(), 'skiller-engine-')); homes.push(h); return h; };
after(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });

/** The app's path: the engine registered on a fake ipcMain, called the way the preload calls it. */
function ipcFor(home: string): (method: unknown, args: unknown) => Promise<unknown> {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  registerApi({ handle: (channel, listener) => { handlers.set(channel, listener); } }, createEngine({ home }));
  const handler = handlers.get(CHANNELS.api);
  assert.ok(handler, 'one channel is registered for the API');
  return async (method, args) => handler({}, method, args);
}

describe('Overview on the fixture home', () => {
  let home: string;
  let overview: Overview;
  before(async () => {
    home = newHome();
    makeFixtureHome(home);
    overview = await createEngine({ home }).overview();
  });

  test('skills: your 8 skills, all private with no team; built-in skills are not counted', () => {
    assert.deepEqual(overview.skills, { total: 8, private: 8, shared: 0, team: 0 });
  });

  test('evidence: with no evals every skill is untested, and nothing is called failing', () => {
    assert.deepEqual(overview.evidence, { tested: 0, pass: 0, fail: 0, stale: 0, untested: 8, suites: 0, models: [] });
  });

  test('reach: every agent loads your 8 skills; claude.ai\'s skill-creator is Claude\'s, not a gap in Codex or Cursor', () => {
    assert.equal(overview.reach.loadable, 8);
    assert.equal(overview.reach.total, 8);
    const by = Object.fromEntries(overview.reach.agents.map((a) => [a.agent, a]));
    assert.deepEqual([by['claude-code']?.loadable, by['claude-code']?.missing], [8, []]);
    assert.deepEqual([by.codex?.loadable, by.codex?.missing], [8, []]);
    assert.deepEqual([by.cursor?.loadable, by.cursor?.missing], [8, []]);
  });

  test('needs you: the clash, then one grouped untested row; only the clash is urgent', () => {
    assert.deepEqual(overview.needsYou.rows.map((r) => [r.kind, 'skill' in r ? r.skill : r.text]), [
      ['clash', 'handoff'],
      ['untested', '8 skills have no deep check yet'],
    ]);
    assert.equal(overview.needsYou.urgent, 1);
    assert.equal(overview.inbox, 0);
    assert.deepEqual(overview.team, { state: 'unpaired' });
  });

  test('the headless CLI and the app IPC path return the same Overview', async () => {
    const headless = JSON.parse(execFileSync(process.execPath, [cli, 'overview', '--json', '--home', home], { encoding: 'utf8' })) as Overview;
    const app = await ipcFor(home)('overview', []) as Overview;
    const same = (o: Overview) => ({ ...o, scannedAt: 'scan time' });
    assert.deepEqual(same(app), same(headless));
    assert.equal(app.skills.total, 8);
  });

  test('the IPC channel runs only API methods with a list of arguments', async () => {
    const call = ipcFor(home);
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'nope']) {
      await assert.rejects(call(name, []), /Not a Skiller API method/, name);
    }
    await assert.rejects(call('overview', 'not a list'), /must be a list/);
    await assert.rejects(call('readSkillFile', ['/etc/hosts']), /Not a file Skiller found/);
  });

  test('the workflow picker over IPC: playbooks that run other playbooks, bug-fix first, then each skill\'s map', async () => {
    const list = await ipcFor(home)('workflows', []) as WorkflowEntry[];
    assert.deepEqual(list.filter((e) => e.kind === 'playbook').map((e) => e.id), [
      'bald-mode/playbooks/bug-fix.md', 'bald-mode/playbooks/feature.md', 'bald-mode/playbooks/opening-a-pr.md',
    ], 'review and babysit run no other playbook');
    assert.ok(list.some((e) => e.kind === 'skill' && e.id === 'bald-mode'), 'the whole bald-mode map is still there');
    const bugFix = await ipcFor(home)('workflow', ['bald-mode/playbooks/bug-fix.md']) as Workflow;
    assert.equal(bugFix.nodes.length, 10);
  });
});

test('an empty home: zeros, no agents, nothing needs you', async () => {
  const overview = await createEngine({ home: newHome() }).overview();
  assert.deepEqual(overview.skills, { total: 0, private: 0, shared: 0, team: 0 });
  assert.equal(overview.evidence.untested, 0);
  assert.deepEqual(overview.reach, { loadable: 0, total: 0, agents: [] });
  assert.deepEqual(overview.needsYou, { rows: [], more: 0, urgent: 0 });
  assert.equal(overview.folders.found, 0);
  assert.ok(overview.folders.checked > 0, 'it says how many folders it looked in');
});

test('a large library: exact counts, and Needs you stops at five rows with the rest counted', async () => {
  const home = newHome();
  const { gaps, drifted } = makeLargeLibrary(home, 400);
  const overview = await createEngine({ home }).overview();
  assert.equal(overview.skills.total, 400);
  assert.equal(overview.reach.loadable, 400 - gaps.length);
  const claude = overview.reach.agents.find((a) => a.agent === 'claude-code');
  assert.deepEqual(claude?.missing, gaps);
  assert.equal(overview.reach.agents.find((a) => a.agent === 'codex')?.loadable, 400);
  assert.equal(overview.needsYou.rows.length, NEEDS_YOU_MAX);
  assert.ok(overview.needsYou.rows.every((r) => r.kind === 'drift'), 'drift comes before untested');
  assert.equal(overview.needsYou.urgent, drifted.length);
  assert.equal(overview.needsYou.more, drifted.length + 1 - NEEDS_YOU_MAX, 'the drift rows left out and the untested row');
});
