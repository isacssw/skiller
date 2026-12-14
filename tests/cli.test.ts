import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { ScanResult, Workflow } from '../src/core/types.ts';
import { scan } from '../src/core/scan.ts';
import { excerpt } from '../src/core/workflow.ts';
import { makeFixtureHome } from './fixture-home.ts';

const cli = join(import.meta.dirname, '../src/cli.ts');
let home: string;

function run<T>(...args: string[]): T {
  return JSON.parse(execFileSync(process.execPath, [cli, ...args, '--json', '--home', home], { encoding: 'utf8' })) as T;
}

/** Every path under `dir` with its link target or content hash and mtime, to prove a command wrote nothing. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const child = join(rel, entry.name);
      const full = join(dir, child);
      if (entry.isSymbolicLink()) out.push(`${child} -> ${readlinkSync(full)}`);
      else if (entry.isDirectory()) walk(child);
      else out.push(`${child} ${createHash('sha1').update(readFileSync(full)).digest('hex')} ${statSync(full).mtimeMs}`);
    }
  };
  walk('');
  return out.sort();
}

before(() => {
  home = mkdtempSync(join(tmpdir(), 'skiller-home-'));
  makeFixtureHome(home);
});
after(() => rmSync(home, { recursive: true, force: true }));

describe('skiller scan', () => {
  test('one copy reached through two agent folders is one copy with two installs', () => {
    const { skills } = run<ScanResult>('scan');
    const architect = skills.find((s) => s.name === 'architect');
    assert.equal(architect?.copies.length, 1);
    assert.deepEqual(architect.copies[0]?.installs.map((i) => `${i.agent}:${i.via}`).sort(), ['claude-code:symlink', 'shared:symlink']);
    assert.equal(architect.drift, false);
    assert.equal(architect.source?.url, 'https://github.com/example/stack');
    assert.equal(architect.source?.skillPath, 'skills/architect/SKILL.md');
  });

  test('each agent\'s built-in skills are its own: one skill per agent, read-only, never drift or clash', () => {
    const { skills } = run<ScanResult>('scan');
    const figma = skills.filter((s) => s.name === 'figma-use');
    assert.deepEqual(figma.map((s) => [s.id, s.builtIn, s.copies.length, s.drift, s.clash]), [
      ['claude-code/figma-use', 'claude-code', 1, false, false],
      ['codex/figma-use', 'codex', 1, false, false],
      ['cursor/figma-use', 'cursor', 1, false, false],
    ], 'Claude\'s, Codex\'s and Cursor\'s figma-use stay three skills; .staging is skipped');
    assert.equal(figma[0]?.source?.kind, 'plugin');
    const creator = skills.filter((s) => s.name === 'skill-creator');
    assert.deepEqual(creator.map((s) => [s.id, s.clash]), [['claude-code/skill-creator', false], ['codex/skill-creator', false]], 'claude.ai\'s and Codex\'s skill-creator are not a clash');
    assert.equal(skills.some((s) => s.name === 'old-skill'), false, '.trash is skipped');
  });

  test('leftovers are not loaded skills: a signed-out claude.ai account, old or disabled plugins, catalogs', () => {
    const { skills, locations } = run<ScanResult>('scan');
    const pdf = skills.filter((s) => s.name === 'pdf');
    assert.deepEqual(pdf.map((s) => s.id), ['codex/pdf'], 'the signed-out account\'s pdf is not listed');
    assert.match(readFileSync(join(pdf[0]?.copies[0]?.realPath ?? '', 'SKILL.md'), 'utf8'), /Newest/, 'only the newest enabled plugin version');
    assert.equal(skills.some((s) => s.name === 'visualize'), false, 'a plugin turned off in config.toml');
    assert.equal(skills.some((s) => s.name === 'access'), false, 'a marketplace catalog is not installed');
    const notLoaded = Object.fromEntries(locations.filter((l) => l.notLoaded > 0).map((l) => [l.path.slice(home.length), l.notLoaded]));
    assert.deepEqual(notLoaded, { '/.claude/skills/synced': 1, '/.claude/plugins/marketplaces': 2, '/.codex/plugins/cache': 2, '/.codex/vendor_imports/skills': 1 });
  });

  test('a signed-out account\'s claude.ai skill you link into Codex is yours, not Claude Code\'s', () => {
    const own = mkdtempSync(join(tmpdir(), 'skiller-linked-sync-'));
    try {
      const dir = join(own, '.claude/skills/synced/old_me/humanize');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), '---\nname: humanize\ndescription: Rewrite copy so it reads like a person.\n---\n');
      writeFileSync(join(own, '.claude.json'), JSON.stringify({ oauthAccount: { organizationUuid: 'org', accountUuid: 'me' } }));
      mkdirSync(join(own, '.codex/skills'), { recursive: true });
      symlinkSync(dir, join(own, '.codex/skills/humanize'));
      const humanize = scan(own).skills.filter((s) => s.name === 'humanize');
      assert.deepEqual(humanize.map((s) => [s.id, s.builtIn]), [['humanize', undefined]], 'Claude Code no longer loads it; Codex loads it through your link');
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });

  test('a clash is two different skills of yours with one name', () => {
    const { skills } = run<ScanResult>('scan');
    const handoff = skills.find((s) => s.name === 'handoff');
    assert.equal(handoff?.clash, true);
    assert.equal(handoff.drift, false);
    assert.deepEqual(handoff.copies.map((c) => c.lineage).sort(), ['user (~/.agents/skills)', 'user (~/.claude/skills)']);
    assert.deepEqual(skills.filter((s) => s.clash).map((s) => s.id), ['handoff'], 'the only clash in the fixture');
  });

  test('the disk wins over a stale installer lock', () => {
    const { skills } = run<ScanResult>('scan');
    const tdd = skills.find((s) => s.name === 'tdd');
    assert.equal(tdd?.source?.kind, 'local-repo');
    assert.equal(tdd.staleLock?.lockedSource, 'mattpocock/skills');
    assert.equal(tdd.staleLock?.reason, 'on disk it comes from ~/src/stack', 'the reason names the folder under ~, never the home path');
    const grill = skills.find((s) => s.name === 'grill-me');
    assert.equal(grill?.source?.url, 'https://github.com/mattpocock/skills');
    assert.equal(grill.staleLock, undefined);
    assert.equal(skills.find((s) => s.name === 'orphan')?.source, undefined);
  });

  test('scanning writes nothing under home', () => {
    const before = snapshot(home);
    run<ScanResult>('scan');
    run<Workflow>('workflow', 'bald-mode');
    run<unknown>('overview');
    assert.deepEqual(snapshot(home), before);
  });
});

describe('skiller workflow', () => {
  const edge = (w: Workflow, from: string, to: string) => w.edges.find((e) => e.from === from && e.to === to);

  test('each way of wiring a skill becomes an edge with its section and line', () => {
    const w = run<Workflow>('workflow', 'bald-mode');
    const architect = edge(w, 'skill:bald-mode', 'skill:architect');
    assert.equal(architect?.calls[0]?.via, 'name');
    assert.equal(architect.calls[0]?.section, 'Rules');
    assert.match(architect.calls[0]?.context ?? '', /across a function boundary/);

    assert.equal(edge(w, 'skill:bald-mode', 'doc:bald-mode/worker.md')?.calls[0]?.via, 'path', 'a <path>/ placeholder inside a longer code span');
    assert.equal(edge(w, 'skill:bald-mode', 'skill:tdd')?.calls[0]?.via, 'code', 'a skill named in backticks');
    assert.equal(edge(w, 'skill:bald-mode', 'doc:bald-mode/references/triage.md')?.calls[0]?.via, 'path');
    assert.equal(edge(w, 'skill:bald-mode', 'skill:principle-laziness-protocol')?.calls[0]?.via, 'name');
    for (const playbook of ['feature', 'bug-fix', 'review']) {
      const e = edge(w, 'skill:bald-mode', `doc:bald-mode/playbooks/${playbook}.md`);
      assert.equal(e?.calls[0]?.via, 'list', playbook);
      assert.equal(e.calls[0]?.section, 'Playbooks');
    }
    assert.equal(edge(w, 'doc:bald-mode/playbooks/feature.md', 'skill:architect')?.calls[0]?.via, 'link');
    assert.equal(edge(w, 'doc:bald-mode/playbooks/feature.md', 'skill:tdd')?.calls[0]?.via, 'path');
    assert.equal(edge(w, 'doc:bald-mode/playbooks/feature.md', 'doc:bald-mode/playbooks/opening-a-pr.md')?.calls[0]?.via, 'path');
    assert.equal(edge(w, 'skill:architect', 'skill:deslop')?.calls[0]?.via, 'name', 'references are followed into called skills');
  });

  test('text that names no real file never becomes a node', () => {
    const w = run<Workflow>('workflow', 'bald-mode');
    const ids = w.nodes.map((n) => n.id);
    assert.equal(ids.some((id) => /not-a-skill|fenced|verifier|code$/.test(id)), false, ids.join(' '));
    const roles = w.edges.flatMap((e) => e.calls).filter((c) => c.context.startsWith('Roles'));
    assert.deepEqual(roles, [], 'a playbook template only applies in the section that declares it');
    assert.equal(edge(w, 'doc:bald-mode/references/triage.md', 'skill:bald-mode'), undefined, 'prose "a SKILL.md" is not a reference to the skill root');
    assert.equal(edge(w, 'skill:architect', 'skill:why'), undefined, 'a bold label like **Why:** is not a call');
    assert.equal(edge(w, 'doc:bald-mode/playbooks/feature.md', 'skill:deslop'), undefined, 'a list of code-span words is not a call');
  });

  test('a SKILL.md path that is gone shows as a missing node', () => {
    const w = run<Workflow>('workflow', 'bald-mode');
    const ghost = w.nodes.find((n) => n.label === 'ghost');
    assert.equal(ghost?.missing, true);
  });

  test('nodes carry their group and shortest depth', () => {
    const w = run<Workflow>('workflow', 'bald-mode');
    const byId = new Map(w.nodes.map((n) => [n.id, n]));
    assert.equal(byId.get('skill:bald-mode')?.group, 'entry');
    assert.equal(byId.get('doc:bald-mode/playbooks/feature.md')?.group, 'playbook');
    assert.equal(byId.get('skill:architect')?.depth, 1);
    assert.equal(byId.get('skill:deslop')?.depth, 1);
  });
});

describe('skiller workflow on a playbook: bald-mode\'s bug-fix', () => {
  const entry = 'bald-mode/playbooks/bug-fix.md';
  const edge = (w: Workflow, from: string, to: string) => w.edges.find((e) => e.from === from && e.to === to);
  const id = (name: string) => `doc:bald-mode/playbooks/${name}.md`;

  test('the stages run in order: bug-fix, then opening-a-pr, then babysit', () => {
    const w = run<Workflow>('workflow', entry);
    assert.equal(w.kind, 'playbook');
    assert.equal(w.title, 'bug-fix');
    assert.equal(w.entry, id('bug-fix'));
    const stages = w.nodes.filter((n) => n.stage !== undefined).sort((a, b) => (a.stage ?? 0) - (b.stage ?? 0));
    assert.deepEqual(stages.map((n) => [n.label, n.stage]), [['bug-fix', 0], ['opening-a-pr', 1], ['babysit', 2]]);
    assert.equal(w.nodes.some((n) => /feature|review\.md/.test(n.id)), false, 'playbooks the chain never runs stay off the map');
  });

  test('each stage links to the next with the line that runs it', () => {
    const w = run<Workflow>('workflow', entry);
    const run1 = edge(w, id('bug-fix'), id('opening-a-pr'))?.calls;
    assert.deepEqual(run1?.map((c) => [c.via, c.file.replace(/^.*\/skills\//, ''), c.line, c.context]), [
      ['path', 'bald-mode/playbooks/bug-fix.md', 10, 'Run Opening a PR (opening-a-pr.md).'],
    ]);
    const handOff = edge(w, id('opening-a-pr'), id('babysit'))?.calls;
    assert.deepEqual(handOff?.map((c) => [c.via, c.line, c.context]), [
      ['name', 7, 'PR status → the Babysit playbook.'],
      ['path', 8, 'Opening a PR does not start a babysit; babysit.md does.'],
    ], '"the Babysit playbook" and a bare file name both count');
  });

  test('each stage shows the skills and docs it calls, without following them further', () => {
    const w = run<Workflow>('workflow', entry);
    const calls = (stage: string) => w.edges.filter((e) => e.from === id(stage)).map((e) => e.to).sort();
    assert.deepEqual(calls('bug-fix'), ['doc:bald-mode/playbooks/opening-a-pr.md', 'skill:architect', 'skill:bald-mode', 'skill:tdd', 'skill:why']);
    assert.deepEqual(calls('opening-a-pr'), ['doc:bald-mode/playbooks/babysit.md', 'skill:deslop', 'skill:unslop']);
    assert.deepEqual(calls('babysit'), ['doc:bald-mode/references/triage.md', 'skill:architect']);
    assert.equal(w.edges.some((e) => e.from === 'skill:architect' || e.from === 'skill:bald-mode'), false, 'called skills and the router are leaves');
    const tdd = edge(w, id('bug-fix'), 'skill:tdd')?.calls[0];
    assert.equal(tdd?.line, 9);
    assert.equal(tdd.context, 'Write the failing test first: see the tdd skill (../../tdd/SKILL.md).');
  });

  test('a skill the playbook names that is not on disk stays on the map, missing', () => {
    const w = run<Workflow>('workflow', entry);
    const missing = w.nodes.filter((n) => n.missing);
    assert.deepEqual(missing.map((n) => n.id), ['skill:unslop']);
    assert.equal(edge(w, id('opening-a-pr'), 'skill:unslop')?.calls[0]?.line, 5);
  });

  test('a path outside the skill or not a markdown file is refused', () => {
    assert.throws(() => run('workflow', 'bald-mode/../architect/SKILL.md'));
    assert.throws(() => run('workflow', 'bald-mode/playbooks/nope.md'));
  });

  test('reading the playbook workflow writes nothing under home', () => {
    const before = snapshot(home);
    run<Workflow>('workflow', entry);
    assert.deepEqual(snapshot(home), before);
  });
});

test('a long call line is cut at a word and ends in …, never mid-word', () => {
  const line = 'Work from a git worktree off trunk, and keep unrelated work out of it. Run deslop before review.';
  assert.equal(excerpt(line, 200), line, 'a short line is whole');
  assert.equal(excerpt(line, 80), 'Work from a git worktree off trunk, and keep unrelated work out of it. Run…');
  assert.equal(excerpt(line, 36), 'Work from a git worktree off trunk…', 'trailing punctuation goes before the …');
  assert.ok(excerpt('x'.repeat(400)).length <= 280);
});

describe('skiller server', () => {
  let serverHome: string;
  const server = <T>(...args: string[]): T =>
    JSON.parse(execFileSync(process.execPath, [cli, 'server', ...args, '--json', '--home', serverHome], { encoding: 'utf8' })) as T;
  const fails = (...args: string[]): string => {
    try {
      execFileSync(process.execPath, [cli, 'server', ...args, '--home', serverHome], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      const stderr = (error as { stderr?: unknown }).stderr;
      return typeof stderr === 'string' ? stderr : '';
    }
    throw new Error(`skiller server ${args.join(' ')} succeeded`);
  };
  before(() => { serverHome = mkdtempSync(join(tmpdir(), 'skiller-server-')); });
  after(() => rmSync(serverHome, { recursive: true, force: true }));

  test('init makes the creator the owner; members get roles; a code and three words pair one of their Macs', () => {
    assert.match(fails('members'), /no team yet/);
    const { identity, owner } = server<{ identity: { team: string }; owner: { id: string; role: string } }>('init', '--team', 'acme', '--owner', 'Ana');
    assert.deepEqual([identity.team, owner.role], ['acme', 'owner']);
    const ben = server<{ id: string; role: string }>('members', 'add', 'Ben', '--role', 'admin');
    assert.equal(ben.role, 'admin');
    assert.equal(server<{ role: string }>('members', 'role', ben.id, 'member').role, 'member');
    assert.deepEqual(server<{ name: string; role: string }[]>('members').map((m) => `${m.name}:${m.role}`), ['Ana:owner', 'Ben:member']);
    const pairing = server<{ code: string; words: string[]; member: string }>('pair', '--member', ben.id, '--no-wait');
    assert.match(pairing.code, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
    assert.equal(pairing.words.length, 3);
    assert.equal(pairing.member, ben.id);
    assert.equal(statSync(join(serverHome, '.skiller/server/gateway/pairing.json')).mode & 0o777, 0o600, 'only a hash of the code is kept, privately');
    assert.ok(!readFileSync(join(serverHome, '.skiller/server/gateway/pairing.json'), 'utf8').includes(pairing.code.replace('-', '')));
  });

  test('the agent kind decides who runs team deep checks: allowing others needs an API key', () => {
    const ben = server<{ id: string; name: string }[]>('members').find((m) => m.name === 'Ben');
    assert.ok(ben);
    assert.match(fails('evals', 'allow', ben.id), /Only with an API-key agent/);
    assert.equal(server<{ agentKind: string }>('agent', '--kind', 'api-key', '--label', 'pi').agentKind, 'api-key');
    assert.deepEqual(server<{ evalRunners: string[] }>('evals', 'allow', ben.id).evalRunners, [ben.id]);
    assert.deepEqual(server<{ evalRunners: string[] }>('agent', '--kind', 'subscription').evalRunners, [], 'a subscription allows nobody else');
    const status = server<{ team: string; running: unknown; members: number }>('status');
    assert.deepEqual([status.team, status.running, status.members], ['acme', null, 2]);
  });
});

test('--help prints the usage and exits 0; no command prints it and exits 1', () => {
  for (const args of [['--help'], ['server', '--help']]) {
    const help = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(help.status, 0, args.join(' '));
    assert.match(help.stdout, /usage:/);
  }
  for (const args of [[], ['server']]) {
    const bare = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(bare.status, 1, args.join(' ') || '(nothing)');
    assert.match(bare.stdout, /usage:/);
  }
});
