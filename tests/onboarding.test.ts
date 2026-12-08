// The first-launch tour: when it opens (a home Skiller hasn't used, not one it has), how it resumes, skips and starts
// again, a skill folder Skiller can't read, and what each step shows from a scan.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import type { LocationReport, Skill } from '../src/core/types.ts';
import { createEngine } from '../src/engine/index.ts';
import { ONBOARDING_STEPS, type AgentSettingsView } from '../src/engine/types.ts';
import {
  STEPS, agentChoices, agentRows, agentsFound, connectInput, defaultPick, skillsOnlyRows, t3TrialAgent, countAt, deniedRows, enterAdvances, firstEvalPicks, goneAgent, listWords, needsLine, needsWords, nextStep, prevStep, skillReveal, stepAnnouncement, trialSetup,
} from '../app/renderer/screens/onboarding/onboarding.logic.ts';
import { makeFixtureHome } from './fixture-home.ts';

const homes: string[] = [];
const newHome = (): string => { const h = mkdtempSync(join(tmpdir(), 'skiller-tour-')); homes.push(h); return h; };
after(() => { for (const h of homes) { chmodSync(h, 0o755); rmSync(h, { recursive: true, force: true }); } });

describe('when the tour opens', () => {
  test('a home Skiller has never used opens it at the welcome, and reading it writes nothing', async () => {
    const home = newHome();
    makeFixtureHome(home);
    const api = createEngine({ home });
    assert.deepEqual(await api.onboarding(), { state: 'new', step: 'welcome', show: true });
    assert.equal(existsSync(join(home, '.skiller/onboarding.json')), false);
  });

  test('a home Skiller already keeps things for (a lock, settings, history, evals or a team) does not: an update never stops a user', async () => {
    for (const kept of ['lock.json', 'settings.json', 'history.json', 'evals', 'team']) {
      const home = newHome();
      mkdirSync(join(home, '.skiller'), { recursive: true });
      if (kept === 'evals' || kept === 'team') mkdirSync(join(home, '.skiller', kept));
      else writeFileSync(join(home, '.skiller', kept), '{}');
      assert.deepEqual(await createEngine({ home }).onboarding(), { state: 'done', step: 'welcome', show: false }, kept);
    }
  });

  test('the scripted agent alone (agent.json) is not use: the tour still opens', async () => {
    const home = newHome();
    mkdirSync(join(home, '.skiller'), { recursive: true });
    writeFileSync(join(home, '.skiller/agent.json'), '{}');
    assert.equal((await createEngine({ home }).onboarding()).show, true);
  });
});

describe('moving through it', () => {
  test('each step is kept, so a restart resumes there', async () => {
    const home = newHome();
    await createEngine({ home }).setOnboarding({ state: 'active', step: 'trials' });
    assert.deepEqual(await createEngine({ home }).onboarding(), { state: 'active', step: 'trials', show: true });
  });

  test('skipped or done, it stays closed; Take the tour starts it again at the welcome', async () => {
    const home = newHome();
    const api = createEngine({ home });
    await api.setOnboarding({ state: 'active', step: 'skills' });
    assert.deepEqual(await api.setOnboarding({ state: 'skipped' }), { state: 'skipped', step: 'skills', show: false });
    assert.equal((await createEngine({ home }).onboarding()).show, false);
    assert.deepEqual(await api.setOnboarding({ state: 'active', step: 'welcome' }), { state: 'active', step: 'welcome', show: true });
    assert.deepEqual(await api.setOnboarding({ state: 'done' }), { state: 'done', step: 'welcome', show: false });
  });

  test('it lives in its own file, so an Undo (which puts settings.json back) never reopens or closes it', async () => {
    const home = newHome();
    await createEngine({ home }).setOnboarding({ state: 'done' });
    const saved: unknown = JSON.parse(readFileSync(join(home, '.skiller/onboarding.json'), 'utf8'));
    assert.ok(saved && typeof saved === 'object' && 'state' in saved && saved.state === 'done');
    assert.equal(existsSync(join(home, '.skiller/settings.json')), false);
  });

  test('anything else is refused, and a broken file reads as never started', async () => {
    const home = newHome();
    const api = createEngine({ home });
    await assert.rejects(api.setOnboarding({ state: 'new' as never }), /state must be/);
    await assert.rejects(api.setOnboarding({ state: 'active', step: 'nowhere' as never }), /step must be one of/);
    mkdirSync(join(home, '.skiller'), { recursive: true });
    writeFileSync(join(home, '.skiller/onboarding.json'), '{ not json');
    assert.equal((await api.onboarding()).state, 'new');
  });
});

describe('a skill folder Skiller may not read', () => {
  test('is reported as denied, not as an empty folder', { skip: process.getuid?.() === 0 }, async () => {
    const home = newHome();
    const folder = join(home, '.codex/skills');
    mkdirSync(join(folder, 'mine'), { recursive: true });
    writeFileSync(join(folder, 'mine/SKILL.md'), '---\nname: mine\ndescription: x\n---\n');
    chmodSync(folder, 0o000);
    try {
      const scan = await createEngine({ home }).scan();
      const codex = scan.locations.find((l) => l.path === folder);
      assert.equal(codex?.exists, true);
      assert.equal(codex?.denied, true);
      assert.deepEqual(deniedRows(agentRows(scan)).map((r) => [r.label, r.folder]), [['Codex', '~/.codex/skills']]);
      assert.equal(scan.locations.filter((l) => l.denied).length, 1, 'only that folder');
    } finally {
      chmodSync(folder, 0o755);
    }
  });
});

const loc = (agent: LocationReport['agent'], kind: LocationReport['kind'], exists: boolean, skills = 0): LocationReport =>
  ({ path: `/h/${agent}/${kind}`, agent, kind, exists, skills, notLoaded: 0 });
const skill = (name: string, builtIn?: Skill['builtIn']): Skill => ({ id: builtIn ? `${builtIn}/${name}` : name, name, description: '', copies: [], drift: false, clash: false, ...(builtIn ? { builtIn } : {}) });

describe('what the steps show', () => {
  test('the renderer\'s steps are the engine\'s, in order', () => {
    assert.deepEqual(STEPS, ONBOARDING_STEPS);
    assert.equal(nextStep('welcome'), 'agents');
    assert.equal(nextStep('first-eval'), null);
    assert.equal(prevStep('welcome'), null);
    assert.equal(stepAnnouncement('skills'), 'Step 3 of 6: Skills');
  });

  test('agents: found ones first with your skills counted (a tool\'s left out); the shared folder is no agent', () => {
    const scan = { locations: [
      loc('claude-code', 'user', true, 4), loc('claude-code', 'plugin', true, 30), loc('codex', 'user', true), loc('cursor', 'user', false),
      loc('antigravity', 'user', true, 1), loc('shared', 'user', true, 3),
    ] };
    assert.deepEqual(agentRows(scan).map((r) => [r.label, r.state, r.skills, r.also]), [
      ['Claude Code', 'found', 4, []], ['Codex', 'found', 3, ['~/.agents']], ['Cursor', 'found', 7, ['~/.agents', '~/.claude']], ['Antigravity', 'found', 1, []],
    ], 'Codex and Cursor count ~/.agents too, and say so; Cursor has no folder of its own but loads from others');
    // With the Overview's coverage, each counts what it loads from every folder it reads (Codex reads ~/.agents too).
    assert.deepEqual(agentRows(scan, [{ agent: 'codex', loadable: 3 }]).find((r) => r.agent === 'codex')?.skills, 3);
    assert.equal(agentsFound(agentRows(scan)), 4);
  });

  test('no agent folder on this Mac: none found, even with an empty shared folder; the shared folder shows only when it can\'t be read', () => {
    const rows = agentRows({ locations: [loc('claude-code', 'user', false), loc('shared', 'user', true, 0)] });
    assert.equal(agentsFound(rows), 0);
    assert.deepEqual(rows.map((r) => r.label), ['Claude Code', 'Codex', 'Cursor', 'Antigravity']);
    const blocked = agentRows({ locations: [{ ...loc('shared', 'user', true), denied: true }] });
    assert.deepEqual(deniedRows(blocked).map((r) => r.label), ['Shared folder']);
  });

  test('words: needs you agrees with its count; lists join with and', () => {
    assert.equal(needsWords(1), '1 needs you');
    assert.equal(needsWords(3), '3 need you');
    assert.equal(listWords(['Claude Code', 'Codex', 'Cursor']), 'Claude Code, Codex and Cursor');
    assert.equal(listWords(['Codex']), 'Codex');
    assert.equal(needsLine(1, { skill: 'handoff', text: '2 different skills share this name' }), 'handoff needs you · 2 different skills share this name');
    assert.equal(needsLine(3, { skill: 'handoff', text: 'x' }), '3 need you · see the Overview');
  });

  test('skills: yours by name, once each; a tool\'s only counted', () => {
    assert.deepEqual(skillReveal({ skills: [skill('tdd'), skill('architect'), skill('pdf', 'claude-code'), skill('pdf', 'codex')] }), { yours: ['architect', 'tdd'], tools: 2 });
  });

  test('the count-up starts at 0, rises fast, and lands on the number', () => {
    assert.equal(countAt(40, 0), 0);
    assert.ok(countAt(40, 0.5) > 30);
    assert.equal(countAt(40, 1), 40);
    assert.equal(countAt(40, 3), 40);
  });

  test('trials: who drafts and who runs, or nobody', () => {
    const base: AgentSettingsView = {
      backend: 't3', configured: true, agent: null, agents: [{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true, missing: null, custom: false, apiHosts: [], model: null }],
      t3: { installed: true, path: '/x/t3', model: null }, trialAgent: 'Claude Code', file: '', sandbox: { available: true, covers: [], doesNotCover: [] },
    };
    assert.deepEqual(trialSetup(base), { drafts: 'T3 Code', runs: 'Claude Code', offer: null });
    assert.deepEqual(trialSetup({ ...base, t3: { ...base.t3, installed: false } }), { drafts: null, runs: 'Claude Code', offer: { id: 'claude', name: 'Claude Code' } },
      'T3 Code picked but not here, Claude Code is: one click makes it the drafter');
    assert.deepEqual(trialSetup({ ...base, backend: 'acp', agent: 'claude' }), { drafts: 'Claude Code', runs: 'Claude Code', offer: null });
    const gone = { ...base, backend: 'acp' as const, agent: 'gone', trialAgent: 'Gone', agents: [{ ...base.agents[0]!, id: 'gone', name: 'Gone', installed: false }] };
    assert.deepEqual(trialSetup(gone), { drafts: null, runs: null, offer: null }, 'a picked agent whose command is gone runs nothing');
    assert.equal(goneAgent(gone), 'Gone', 'and is named as gone');
    assert.equal(goneAgent({ ...base, t3: { ...base.t3, installed: false } }), 'T3 Code', 'T3 Code picked and not here is named, so the offer reads "T3 Code isn’t on this Mac. Claude Code is."');
    assert.equal(goneAgent(base), null);
  });

  test('first eval: skills that start a workflow first, then by name, eight at most', () => {
    const picks = firstEvalPicks(['architect', 'deslop', 'bald-mode', 'tdd', 'why'], [{ kind: 'playbook', skill: 'bald-mode' }, { kind: 'built', skill: 'tdd' }, { kind: 'skill', skill: 'why' }], 4);
    assert.deepEqual(picks, ['bald-mode', 'architect', 'deslop', 'tdd']);
  });

  test('Enter moves on from the page or a picked radio, never from a button or a field', () => {
    assert.equal(enterAdvances(null), true);
    assert.equal(enterAdvances({ tagName: 'H1' }), true);
    assert.equal(enterAdvances({ tagName: 'INPUT', type: 'radio' }), true);
    assert.equal(enterAdvances({ tagName: 'INPUT', type: 'text' }), false);
    assert.equal(enterAdvances({ tagName: 'BUTTON' }), false);
    assert.equal(enterAdvances({ tagName: 'DIV', isContentEditable: true }), false);
  });
});


describe('the agent step', () => {
  const agent = (id: string, name: string, installed: boolean, missing: string | null = null, command = id) =>
    ({ id, name, command, installed, missing, custom: false, apiHosts: [], model: null });
  const view: AgentSettingsView = {
    backend: 'acp', configured: true, agent: 'claude',
    agents: [
      agent('claude', 'Claude Code', true), agent('codex', 'Codex', false, 'Skiller can\'t find `codex-acp`, Codex\'s ACP adapter. Install it, or pick another agent.', 'codex-acp'),
      agent('gemini', 'Gemini CLI', false, 'Skiller can\'t find `gemini`. Install it, or pick another agent.'), agent('opencode', 'OpenCode', true),
    ],
    t3: { installed: true, path: '/x/t3', model: null }, trialAgent: 'Claude Code', file: '', sandbox: { available: true, covers: [], doesNotCover: [] },
  };
  const scan = {
    home: '/h',
    locations: [
      { agent: 'claude-code', kind: 'user', path: '/h/.claude/skills', exists: true, skills: 3 },
      { agent: 'shared', kind: 'user', path: '/h/.agents/skills', exists: true, skills: 2 },
    ] as LocationReport[],
  };

  test('lists what can run first, says why the rest can\'t, and leaves out agents that are neither here nor main', () => {
    const choices = agentChoices(view, agentRows(scan));
    assert.deepEqual(choices.map((c) => [c.key, c.ready, c.status]), [
      ['acp:claude', true, null], ['t3', true, null], ['acp:opencode', true, null], ['acp:codex', false, 'needs an adapter'],
    ], 'Gemini CLI, not here, is left out; Codex says it misses its adapter, not that Codex is gone');
    const claude = choices[0]!;
    assert.equal(claude.connected, true, 'the picked agent that can run is connected');
    assert.equal(claude.folder, '~/.claude/skills');
    assert.equal(claude.skills, 3);
    const codex = choices.find((c) => c.key === 'acp:codex')!;
    assert.deepEqual([codex.folder, codex.also], ['~/.codex/skills', ['~/.agents']], 'Codex: its folder, and ~/.agents it loads too');
    assert.equal(codex.fix, 'Install codex-acp to connect Codex.', 'a missing adapter says what to install');
    assert.equal(choices[0]!.fix, null);
    const t3 = choices.find((c) => c.key === 't3')!;
    assert.deepEqual([t3.folder, t3.via, t3.connected], [null, ['Claude Code', 'Codex'], false], 'T3 Code has no folder of its own: it runs other agents');
  });

  test('T3 Code is connected only when picked and here; a picked agent that can\'t run is never connected', () => {
    assert.equal(agentChoices({ ...view, backend: 't3' }, null).find((c) => c.key === 't3')?.connected, true);
    assert.equal(agentChoices({ ...view, backend: 't3', t3: { ...view.t3, installed: false } }, null).find((c) => c.key === 't3')?.status, 'not on this Mac');
    assert.equal(agentChoices({ ...view, agent: 'codex' }, null).some((c) => c.connected), false);
  });

  test('the pick starts on the connected agent, else Claude Code, else the first that can run, else none', () => {
    assert.equal(defaultPick(agentChoices({ ...view, backend: 't3' }, null)), 't3');
    assert.equal(defaultPick(agentChoices({ ...view, agent: 'codex' }, null)), 'acp:claude');
    const noClaude = { ...view, agent: null, agents: view.agents.filter((a) => a.id !== 'claude') };
    assert.equal(defaultPick(agentChoices(noClaude, null)), 't3');
    assert.equal(defaultPick(agentChoices({ ...noClaude, agents: [], t3: { ...view.t3, installed: false } }, null)), null);
  });

  test('connecting is Settings › Agent\'s own change, and with T3 Code trials run on the first agent that can', () => {
    assert.deepEqual(connectInput('t3'), { backend: 't3' });
    assert.deepEqual(connectInput('acp:claude'), { backend: 'acp', agent: 'claude' });
    assert.equal(t3TrialAgent(view), 'Claude Code');
    assert.equal(t3TrialAgent({ agents: [] }), null);
  });

  test('a default nobody chose is never Connected: a fresh home with T3 Code here still asks, Claude Code first', () => {
    const fresh = { ...view, backend: 't3' as const, configured: false };
    assert.equal(agentChoices(fresh, null).some((c) => c.connected), false);
    assert.equal(defaultPick(agentChoices(fresh, null)), 'acp:claude');
  });

  test('the engine says whether agent.json names a backend', async () => {
    const home = newHome();
    makeFixtureHome(home);
    rmSync(join(home, '.skiller/agent.json'), { force: true });
    const api = createEngine({ home });
    assert.equal((await api.agentSettings()).configured, false, 'no file: T3 Code by default, never chosen');
    await api.updateAgentSettings({ backend: 't3' });
    assert.equal((await api.agentSettings()).configured, true, 'T3 Code chosen');
  });

  test('the folders of agents Skiller can\'t connect to are listed apart', () => {
    assert.deepEqual(skillsOnlyRows(agentRows(scan)).map((r) => r.agent), ['cursor', 'antigravity']);
  });
});

describe('T3 Code, pinned', () => {
  test('SKILLER_T3 decides whether T3 Code is here: the stand-in at that path, or nothing', async () => {
    const home = newHome();
    makeFixtureHome(home);
    const was = process.env.SKILLER_T3;
    try {
      const stand = join(home, 't3');
      process.env.SKILLER_T3 = stand;
      assert.equal((await createEngine({ home }).agentSettings()).t3.installed, false, 'no file there: not on this Mac');
      writeFileSync(stand, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      assert.equal((await createEngine({ home }).agentSettings()).t3.path, stand, 'an executable there is T3 Code');
      process.env.SKILLER_T3 = '';
      assert.equal((await createEngine({ home }).agentSettings()).t3.installed, false, 'empty: T3 Code is never found');
    } finally {
      if (was === undefined) delete process.env.SKILLER_T3; else process.env.SKILLER_T3 = was;
    }
  });
});
