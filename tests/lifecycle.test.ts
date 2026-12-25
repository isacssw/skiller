// The skills lifecycle through the engine, on fake homes: add from a local git repository by URL, create, edit
// (in-app, draft, external editor), sync missing, resolve drift and clash, delete (installs versus source), undo,
// partial failure with Retry failed, and files the plans don't name left exactly as they were.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, symlinkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { detectApps } from '../src/engine/editors.logic.ts';
import { createEngine } from '../src/engine/index.ts';
import { createLifecycle } from '../src/engine/lifecycle.ts';
import { homeTrashHost } from '../src/engine/ops.ts';
import { scan as scanHome } from '../src/core/scan.ts';
import { cloneProblem, parseRepoAddress } from '../src/engine/fetch.ts';
import type { Plan, SkillerApi } from '../src/engine/types.ts';
import { makeFixtureHome, makeSkillRepo, mirrorRepo } from './fixture-home.ts';
import { IS_MAC } from '../src/lib/platform.ts';

const homes: string[] = [];
/** A fake home under the temp folder, by its real path (macOS /var is /private/var), so link targets compare. */
const newHome = (): string => { const h = realpathSync(mkdtempSync(join(tmpdir(), 'skiller-life-'))); homes.push(h); return h; };
after(() => {
  for (const h of homes) { try { chmodSync(join(h, '.codex/skills'), 0o755); } catch { /* not made read-only */ } rmSync(h, { recursive: true, force: true }); }
});

const opsOf = (p: Plan, home: string) => p.ops.map((o) => {
  const t = (s: string) => s.replace(realpathSync(home), '~').replace(home, '~');
  switch (o.kind) {
    case 'link': return `${o.target}: link ${t(o.path)} -> ${t(o.to)}`;
    case 'unlink': return `${o.target}: unlink ${t(o.path)}`;
    case 'copy-dir': return `${o.target}: copy ${t(o.path)}`;
    case 'write-file': return `${o.target}: write ${t(o.path)}`;
    case 'trash': return `${o.target}: trash ${t(o.path)}`;
    case 'move': return `${o.target}: move ${t(o.from)} -> ${t(o.path)}`;
    case 'restore': return `${o.target}: restore ${t(o.path)}`;
    case 'skip': return `${o.target}: skip`;
    case 'record': return `${o.target}: record`;
  }
});

/** Every file and link under `home` (but Skiller's own data and the Trash), with its content or link target. */
function snapshot(home: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(home, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (child === '.skiller' || child === '.Trash') continue;
      const full = join(home, child);
      if (e.isSymbolicLink()) out.set(child, `-> ${readlinkSync(full)}`);
      else if (e.isDirectory()) walk(child);
      else out.set(child, readFileSync(full, 'utf8'));
    }
  };
  walk('');
  return out;
}

const detailSource = (d: { source: string | null }): string => { assert.ok(d.source, 'it has a copy on disk'); return d.source; };

describe('repository addresses', () => {
  test('a repo, tree and blob URL, owner/repo and file:// all parse', () => {
    assert.deepEqual(parseRepoAddress('example/skills'), { url: 'https://github.com/example/skills', cloneUrl: 'https://github.com/example/skills.git', display: 'example/skills', ref: null, subpath: '' });
    assert.equal(parseRepoAddress('https://github.com/example/skills.git').url, 'https://github.com/example/skills');
    assert.deepEqual(parseRepoAddress('github.com/example/skills/tree/main/skills/tdd'), { url: 'https://github.com/example/skills', cloneUrl: 'https://github.com/example/skills.git', display: 'example/skills/skills/tdd', ref: 'main', subpath: 'skills/tdd' });
    assert.equal(parseRepoAddress('https://github.com/example/skills/blob/v2/skills/tdd/SKILL.md').subpath, 'skills/tdd');
    assert.equal(parseRepoAddress('file:///tmp/repo').cloneUrl, 'file:///tmp/repo');
    assert.throws(() => parseRepoAddress('https://gitlab.com/a/b'), /Not a GitHub address/);
  });

  test('a failed fetch says what went wrong in a sentence, not git\'s output', () => {
    const at = parseRepoAddress('example/missing');
    const git = (stderr: string) => `git -c core.hooksPath=/dev/null exited 128: ${stderr}`;
    assert.equal(cloneProblem(at, git('fatal: unable to access \'https://github.com/example/missing.git/\': Failed to connect to github.com port 443 after 6 ms: Couldn\'t connect to server')),
      'Couldn\'t reach github.com. Check your connection and try again.');
    assert.equal(cloneProblem(at, git('fatal: unable to access \'https://github.com/example/missing.git/\': Could not resolve host: github.com')), 'Couldn\'t reach github.com. Check your connection and try again.');
    assert.equal(cloneProblem(at, git('fatal: could not read Username for \'https://github.com\': terminal prompts disabled')), 'example/missing isn\'t there, or it\'s private. Check the address.');
    assert.equal(cloneProblem(at, git('remote: Repository not found.\nfatal: repository \'https://github.com/example/missing.git/\' not found')), 'example/missing isn\'t there, or it\'s private. Check the address.');
    assert.equal(cloneProblem(at, 'git -c core.hooksPath=/dev/null timed out after 120000ms'), 'Fetching example/missing took too long. Check your connection and try again.');
    assert.equal(cloneProblem(parseRepoAddress('github.com/example/skills/tree/v9'), git('error: pathspec \'v9\' did not match any file(s) known to git')), 'example/skills has no branch, tag or commit v9.');
    const noGit = IS_MAC ? 'Fetching needs git, which isn\'t set up on this Mac. Run xcode-select --install, then try again.'
      : 'Fetching needs git, which isn\'t installed on this computer. Install it with your package manager, then try again.';
    assert.equal(cloneProblem(at, 'git -c core.hooksPath=/dev/null could not start: spawn git ENOENT'), noGit);
    assert.equal(cloneProblem(at, git('xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun')), noGit);
    assert.equal(cloneProblem(at, git('warning: something\nfatal: early EOF')), 'Could not fetch example/missing: early EOF', 'anything else keeps git\'s last line, without the command');
  });
});

describe('add from a repository', () => {
  let home: string;
  let repo: string;
  let commit: string;
  let api: SkillerApi;
  before(() => {
    home = newHome();
    makeFixtureHome(home);
    repo = join(home, 'remote/skills');
    commit = makeSkillRepo(repo);
    mirrorRepo(home, 'https://github.com/example/skills', repo);
    api = createEngine({ home });
  });

  test('fetch pins a commit, lists the skills with a SKILL.md preview, and flags the names you already have', async () => {
    const f = await api.fetchRepo('https://github.com/example/skills');
    assert.equal(f.commit, commit);
    assert.deepEqual(f.skills.map((s) => [s.name, s.clash !== null]), [['grill-me', true], ['tdd', true], ['write-a-prd', false]]);
    const prd = f.skills.find((s) => s.name === 'write-a-prd');
    assert.match(prd?.skillMd ?? '', /^---\nname: write-a-prd/);
    assert.equal(prd?.links, 1, 'the link out of the repo is counted');
    const grill = f.skills.find((s) => s.name === 'grill-me');
    assert.equal(grill?.clash?.source, 'mattpocock/skills', 'the clash says where yours came from');
    assert.match(grill?.clash?.skillMd ?? '', /Interview the user about a plan/, 'and gives your SKILL.md to compare');
  });

  test('fetching a repository that isn\'t there, or a branch it doesn\'t have, says so plainly', async () => {
    await assert.rejects(api.fetchRepo(`file://${home}/remote/missing`), (e: Error) => /remote\/missing isn't a git repository\.$/.test(e.message) && !e.message.includes('exited'));
    await assert.rejects(api.fetchRepo('github.com/example/skills/tree/no-such-branch'), { message: 'example/skills has no branch, tag or commit no-such-branch.' });
  });

  test('a subpath never leads out of the repository, and a failed fetch leaves nothing in the cache', async () => {
    assert.throws(() => parseRepoAddress('github.com/example/skills/tree/main/../../etc'), /Not a folder in the repository/);
    const escape = join(home, 'remote/escape');
    mkdirSync(join(escape, 'docs'), { recursive: true });
    writeFileSync(join(escape, 'docs/README.md'), 'docs\n');
    symlinkSync(join(home, '.agents/skills'), join(escape, 'outside'));
    const g = (...a: string[]) => execFileSync('git', ['-C', escape, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com' } });
    g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-q', '-m', 'x');
    mirrorRepo(home, 'https://github.com/example/escape', escape);
    const cache = join(home, '.skiller/cache');
    const had = new Set(existsSync(cache) ? readdirSync(cache) : []);
    await assert.rejects(api.fetchRepo('github.com/example/escape/tree/main/outside'), { message: 'outside is not a folder in the repository.' });
    await assert.rejects(api.fetchRepo('github.com/example/escape/tree/main/missing'), /missing is not in example\/escape/);
    assert.deepEqual(readdirSync(cache).filter((d) => !had.has(d)), [], 'no clone is left behind');
    mirrorRepo(home, 'https://github.com/example/skills', repo);
  });

  test('nothing in the repository runs: no hooks from a git template, no scripts', async () => {
    const template = join(home, 'evil-template');
    mkdirSync(join(template, 'hooks'), { recursive: true });
    writeFileSync(join(template, 'hooks/post-checkout'), `#!/bin/sh\ntouch "${home}/RAN-HOOK"\n`, { mode: 0o755 });
    process.env.GIT_TEMPLATE_DIR = template;
    try { await api.fetchRepo(`file://${repo}`); } finally { delete process.env.GIT_TEMPLATE_DIR; }
    assert.equal(existsSync(join(home, 'RAN-HOOK')), false, 'the post-checkout hook did not run');
    assert.equal(existsSync(join(home, 'RAN-INSTALL-SH')), false);
  });

  test('install previews one copy in ~/.skiller/sources and a link per agent; Codex and Cursor read ~/.agents', async () => {
    const f = await api.fetchRepo('example/skills');
    const plan = await api.planAdd({ fetchId: f.id, picks: [{ name: 'write-a-prd' }], dests: ['shared', 'claude-code', 'codex', 'cursor'] });
    assert.deepEqual(opsOf(plan, home), [
      'Source: copy ~/.skiller/sources/write-a-prd',
      '~/.agents: link ~/.agents/skills/write-a-prd -> ~/.skiller/sources/write-a-prd',
      'Claude Code: link ~/.claude/skills/write-a-prd -> ~/.skiller/sources/write-a-prd',
      'Codex: skip',
      'Cursor: skip',
    ]);
    assert.equal(existsSync(join(home, '.skiller/sources/write-a-prd')), false, 'a preview writes nothing');
    const result = await api.applyPlan(plan.id);
    assert.equal(result.failed, 0);
    assert.equal(result.select, 'write-a-prd');
    assert.equal(readFileSync(join(home, '.claude/skills/write-a-prd/references/prd.md'), 'utf8'), '# PRD template\n\n- Problem\n- Solution\n');
    assert.equal(existsSync(join(home, '.skiller/sources/write-a-prd/leak')), false, 'the link out of the repo was not copied');
    await assert.rejects(api.applyPlan(plan.id), /preview is gone/, 'a plan runs once');

    await api.scan();
    const detail = await api.skillDetail('write-a-prd');
    assert.deepEqual(detail.provenance, { kind: 'github', url: 'https://github.com/example/skills', commit, path: 'skills/write-a-prd' });
    assert.deepEqual(detail.installs.map((i) => [i.label, i.state, i.managed]), [
      ['~/.agents', 'linked', true], ['Claude Code', 'linked', true], ['Codex', 'via', false], ['Cursor', 'via', false],
    ]);
    assert.equal(detail.imported, true);
    const lib = await api.library();
    assert.deepEqual(lib.find((s) => s.name === 'write-a-prd'), { name: 'write-a-prd', sourceLabel: 'example/skills', managed: true, owned: true, imported: true, keptClash: false, loading: 'automatic' });
  });

  test('a clash is refused under its own name and installs under a new one', async () => {
    const f = await api.fetchRepo('example/skills');
    await assert.rejects(api.planAdd({ fetchId: f.id, picks: [{ name: 'tdd' }], dests: ['shared'] }), /already have a skill named tdd/);
    await assert.rejects(api.planAdd({ fetchId: f.id, picks: [{ name: 'tdd', as: 'grill-me' }], dests: ['shared'] }), /grill-me is taken too/);
    const plan = await api.planAdd({ fetchId: f.id, picks: [{ name: 'tdd', as: 'tdd-red-green' }], dests: ['shared'] });
    await api.applyPlan(plan.id);
    assert.match(readFileSync(join(home, '.agents/skills/tdd-red-green/SKILL.md'), 'utf8'), /^---\nname: tdd-red-green\n/);
    assert.match(readFileSync(join(home, 'src/stack/skills/tdd/SKILL.md'), 'utf8'), /name: tdd\n/, 'your tdd is untouched');
  });

  test('one agent folder not writable: that agent fails, the rest install, and Retry failed finishes it', async () => {
    const f = await api.fetchRepo('example/skills');
    mkdirSync(join(home, '.codex/skills'), { recursive: true });
    chmodSync(join(home, '.codex/skills'), 0o555);
    const plan = await api.planAdd({ fetchId: f.id, picks: [{ name: 'grill-me', as: 'grill-harder' }], dests: ['claude-code', 'codex'] });
    const first = await api.applyPlan(plan.id);
    assert.equal(first.failed, 1);
    const byTarget = Object.fromEntries(first.ops.map((o, i) => [o.target, first.results[i]]));
    assert.equal(byTarget['Claude Code']?.ok, true);
    assert.equal(byTarget.Codex?.ok, false);
    assert.match(byTarget.Codex?.error ?? '', /permission denied|EACCES/i);
    chmodSync(join(home, '.codex/skills'), 0o755);
    const second = await api.retryFailed(first.id);
    assert.equal(second.failed, 0);
    assert.equal(second.id, first.id, 'the retry finishes the same action');
    assert.ok(lstatSync(join(home, '.codex/skills/grill-harder')).isSymbolicLink());
  });
});

describe('create, edit, draft and the external editor', () => {
  let home: string;
  let opened: string[];
  let api: SkillerApi;
  before(() => {
    home = newHome();
    makeFixtureHome(home);
    opened = [];
    const apps = detectApps({ platform: 'darwin', userHome: '/Users/you', exists: () => false, stub: 'zed,cursor,terminal' }).map((a) => ({ ...a, icon: null }));
    api = createEngine({ home, host: { trash: async () => { throw new Error('not in this test'); }, apps: async () => apps, open: async (app, p) => { opened.push(`${app.id}\t${p}`); } } });
  });

  test('the first create asks where new skills live; the answer is remembered', async () => {
    assert.equal((await api.settings()).newSkillFolder, null);
    await assert.rejects(api.planCreate({ name: 'qa', description: 'Prove it works.', dests: ['shared'] }), /Choose where new skills live/);
    await api.updateSettings({ newSkillFolder: '~/.skiller/sources' });
    const plan = await api.planCreate({ name: 'qa', description: 'Prove it works before you say done.', dests: ['shared', 'claude-code'] });
    assert.deepEqual(opsOf(plan, home), [
      'Source: write ~/.skiller/sources/qa/SKILL.md',
      '~/.agents: link ~/.agents/skills/qa -> ~/.skiller/sources/qa',
      'Claude Code: link ~/.claude/skills/qa -> ~/.skiller/sources/qa',
    ]);
    await api.applyPlan(plan.id);
    const detail = await api.skillDetail('qa');
    assert.equal(detail.readOnly, null);
    assert.equal(detail.owned, true);
    assert.match(detail.content, /^---\nname: qa\ndescription: "Prove it works before you say done."\n---/);
  });

  test('a new skill holds the text it was given, and a line to replace when there is none', async () => {
    await api.updateSettings({ newSkillFolder: '~/.skiller/sources' });
    const made = async (name: string, body?: string): Promise<string> => {
      await api.applyPlan((await api.planCreate({ name, description: 'Close the day.', dests: ['shared'], body })).id);
      return (await api.skillDetail(name)).content;
    };
    assert.equal(await made('day-end', '\n1. List what changed.\n2. Name what is left.\n'), '---\nname: day-end\ndescription: "Close the day."\n---\n\n# day-end\n\n1. List what changed.\n2. Name what is left.\n');
    assert.match(await made('day-start', '  '), /# day-start\n\nWhen to use it, and what to do, step by step\.\n$/);
  });

  test('save checks the frontmatter, shows the changed file and the workflows that use the skill, and undoes', async () => {
    const before = (await api.skillDetail('deslop')).content;
    await assert.rejects(api.planSave({ name: 'deslop', content: before.replace('name: deslop', 'name: other') }), /must stay deslop/);
    await assert.rejects(api.planSave({ name: 'deslop', content: before.replace(/description:.*\n/, '') }), /needs a description/);
    const plan = await api.planSave({ name: 'deslop', content: `${before}\nAlso remove dead code.\n` });
    assert.deepEqual(plan.changedFiles, [{ path: 'SKILL.md', change: 'modified' }]);
    assert.deepEqual(plan.workflows.sort(), ['architect', 'bald-mode'], 'deslop is called by bald-mode and architect');
    const action = await api.applyPlan(plan.id);
    assert.match(readFileSync(join(home, 'src/stack/skills/deslop/SKILL.md'), 'utf8'), /Also remove dead code/);
    assert.equal(action.canUndo, true);
    await api.undo(action.id);
    assert.equal(readFileSync(join(home, 'src/stack/skills/deslop/SKILL.md'), 'utf8'), before, 'undo puts the old text back');
    const history = await api.history('deslop');
    assert.deepEqual(history.map((h) => [h.kind, h.title]), [['undo', 'Undo: Save deslop'], ['save', 'Save deslop']]);
    assert.equal(history[1]?.undoneBy, history[0]?.id);
  });

  test('a built-in skill is read-only and says why: claude.ai syncs Claude\'s skill-creator', async () => {
    const detail = await api.skillDetail('claude-code/skill-creator');
    assert.equal(detail.builtIn, 'claude-code');
    assert.match(detail.readOnly ?? '', /Built into Claude Code: claude\.ai syncs it/);
    assert.deepEqual(detail.installs, [], 'no install, sync or delete actions');
    await assert.rejects(api.planSave({ name: 'skill-creator', content: detail.content }), /no skill named skill-creator/);
    assert.match(detail.content, /^---\nname: skill-creator/, 'its SKILL.md shows, read-only');
  });

  test('a built-in skill whose SKILL.md cannot be read still opens, and says why in one line', async () => {
    const file = join(detailSource(await api.skillDetail('claude-code/skill-creator')), 'SKILL.md');
    chmodSync(file, 0o000);
    try {
      const detail = await api.skillDetail('claude-code/skill-creator');
      assert.equal(detail.content, '');
      assert.equal(detail.readOnly, `Skiller can't read its SKILL.md (${IS_MAC ? 'macOS denies access to it' : 'its permissions deny access'}).`);
    } finally { chmodSync(file, 0o644); }
  });

  test('an imported skill saves a draft, then Apply locally previews where it lands', async () => {
    const repo = join(home, 'remote/skills');
    makeSkillRepo(repo);
    const f = await api.fetchRepo(`file://${repo}`);
    await api.applyPlan((await api.planAdd({ fetchId: f.id, picks: [{ name: 'write-a-prd' }], dests: ['shared'] })).id);
    const detail = await api.skillDetail('write-a-prd');
    const edited = detail.content.replace('Ask, then', 'Ask three questions, then');
    await assert.rejects(api.planSave({ name: 'write-a-prd', content: edited }), /Save a draft, then Apply locally/);
    const drafted = await api.saveDraft({ name: 'write-a-prd', content: edited });
    assert.equal(drafted.draft, edited);
    assert.equal(readFileSync(join(home, '.skiller/sources/write-a-prd/SKILL.md'), 'utf8'), detail.content, 'a draft leaves the skill alone');
    const plan = await api.planApplyDraft('write-a-prd');
    assert.match(plan.notes[0] ?? '', /Lands in ~\/\.skiller\/sources\/write-a-prd\/SKILL\.md/);
    await api.applyPlan(plan.id);
    assert.equal(readFileSync(join(home, '.skiller/sources/write-a-prd/SKILL.md'), 'utf8'), edited);
    assert.equal((await api.skillDetail('write-a-prd')).draft, null);
  });

  test('undoing Apply locally brings the draft back; a newer draft is kept', async () => {
    const before = await api.skillDetail('write-a-prd');
    const mine = `${before.content}\nMine.\n`;
    const newer = `${before.content}\nNewer.\n`;
    const applyDraft = async () => api.applyPlan((await api.planApplyDraft('write-a-prd')).id);
    await api.saveDraft({ name: 'write-a-prd', content: mine });
    const first = await applyDraft();
    assert.equal((await api.undo(first.id)).failed, 0);
    const undone = await api.skillDetail('write-a-prd');
    assert.deepEqual([undone.content, undone.draft], [before.content, mine]);

    const second = await applyDraft();
    await api.saveDraft({ name: 'write-a-prd', content: newer });
    await api.undo(second.id);
    assert.equal((await api.skillDetail('write-a-prd')).draft, newer);
    await applyDraft();
    assert.equal((await api.skillDetail('write-a-prd')).draft, null);
  });

  test('Open in: the first editor until one is picked, then the last one used; an app not here is refused', async () => {
    assert.deepEqual(await api.editors().then((v) => [v.apps.map((a) => a.id), v.chosen]), [['cursor', 'zed', 'terminal', 'finder'], 'cursor']);
    const first = await api.openInEditor('write-a-prd');
    assert.equal(first.app.name, 'Cursor');
    await api.openInEditor('write-a-prd', 'terminal');
    assert.equal((await api.editors()).chosen, 'terminal');
    assert.deepEqual(opened, [`cursor\t${first.opened}`, `terminal\t${first.opened}`]);
    await assert.rejects(api.openInEditor('write-a-prd', 'xcode'), /xcode isn't installed here/);
    // A restart: a new engine on the same home still opens the last one used.
    const again = createEngine({ home, host: { trash: async () => {}, apps: async () => [{ id: 'terminal', name: 'Terminal', kind: 'terminal', path: null, icon: null }, { id: 'finder', name: 'Finder', kind: 'files', path: null, icon: null }], open: async () => {} } });
    assert.equal((await again.editors()).chosen, 'terminal');
    opened.length = 0;
  });

  test('Open in editor opens the folder through the host; on return Skiller lists the changed files', async () => {
    const { opened: dir } = await api.openInEditor('write-a-prd', 'zed');
    assert.deepEqual(opened, [`zed\t${dir}`]);
    const prd = readFileSync(join(dir, 'references/prd.md'), 'utf8');
    writeFileSync(join(dir, 'references/prd.md'), '# PRD template\n\n- Problem\n');
    writeFileSync(join(dir, 'references/checklist.md'), '- [ ] Done\n');
    const changes = await api.editorChanges('write-a-prd');
    assert.deepEqual(changes.files, [{ path: 'references/checklist.md', change: 'added' }, { path: 'references/prd.md', change: 'modified' }]);
    // A second save to the same file moves the revision; undoing every edit empties the list.
    writeFileSync(join(dir, 'references/checklist.md'), '- [x] Done\n');
    const again = await api.editorChanges('write-a-prd');
    assert.deepEqual(again.files, changes.files);
    assert.notEqual(again.revision, changes.revision);
    rmSync(join(dir, 'references/checklist.md'));
    writeFileSync(join(dir, 'references/prd.md'), prd);
    assert.deepEqual((await api.editorChanges('write-a-prd')).files, []);
  });

  test('editorChanges invalidates scan only when the revision moves, and still answers after a long edit', async () => {
    let changedCalls = 0;
    let cachedScan = scanHome(home);
    const life = createLifecycle({
      home,
      host: { trash: async () => {}, apps: async () => [{ id: 'zed', name: 'Zed', kind: 'editor', path: null, icon: null }], open: async () => {} },
      scan: () => cachedScan,
      changed: () => { changedCalls++; cachedScan = scanHome(home); },
      workflowsUsing: () => [],
    });
    const { opened: dir } = await life.openInEditor('write-a-prd', 'zed');
    const orig = readFileSync(join(dir, 'references/prd.md'), 'utf8');

    // No edit yet: polling does not invalidate scan.
    await life.editorChanges('write-a-prd');
    assert.equal(changedCalls, 0);

    // First edit: invalidates once; repeated polls with no further edit do not invalidate again.
    writeFileSync(join(dir, 'references/prd.md'), '# Edited\n');
    await life.editorChanges('write-a-prd');
    assert.equal(changedCalls, 1);
    await life.editorChanges('write-a-prd');
    await life.editorChanges('write-a-prd');
    assert.equal(changedCalls, 1);

    // Reverting moves the revision back and invalidates once.
    writeFileSync(join(dir, 'references/prd.md'), orig);
    await life.editorChanges('write-a-prd');
    assert.equal(changedCalls, 2);
    await life.editorChanges('write-a-prd');
    assert.equal(changedCalls, 2);

    // Polling stops after a while in the app, yet a later look still answers: the snapshot has no time limit.
    writeFileSync(join(dir, 'references/prd.md'), '# Edited later\n');
    assert.deepEqual((await life.editorChanges('write-a-prd')).files.map((f) => f.path), ['references/prd.md']);
    writeFileSync(join(dir, 'references/prd.md'), orig);
  });
});

describe('sync missing, drift and clash on the fixture', () => {
  let home: string;
  let api: SkillerApi;
  before(() => {
    // Home as given, behind the temp folder's link (/var is /private/var): the scan reports real paths.
    home = newHome().replace(/^\/private\//, '/');
    makeFixtureHome(home);
    api = createEngine({ home });
  });

  test('sync links your skill where an agent lacks it, and never touches an agent\'s built-in skill of the same name', async () => {
    mkdirSync(join(home, '.claude/skills/pdf'), { recursive: true });
    writeFileSync(join(home, '.claude/skills/pdf/SKILL.md'), '---\nname: pdf\ndescription: My notes on reading invoices.\n---\n\nUse pdftotext.\n');
    await api.scan();
    const o = await api.overview();
    assert.deepEqual(o.reach.agents.map((a) => [a.agent, a.missing]), [['claude-code', []], ['codex', ['pdf']], ['cursor', []]], 'Codex\'s own pdf plugin is not yours');
    const plan = await api.planSync({});
    assert.deepEqual(opsOf(plan, home), ['Codex: link ~/.codex/skills/pdf -> ~/.claude/skills/pdf']);
    assert.equal(plan.title, 'Link 1 skill into Codex');
    const result = await api.applyPlan(plan.id);
    assert.equal(result.failed, 0);
    assert.equal((await api.overview()).reach.agents.find((a) => a.agent === 'codex')?.missing.length, 0);
    assert.equal((await api.planSync({})).title, 'Nothing to sync');
    assert.equal((await api.library()).find((s) => s.name === 'pdf')?.sourceLabel ?? null, null, 'a synced skill with no source still has none: its folder is not a source');
  });

  test('resolve drift: the kept copy stays, the other goes to the Trash and is replaced by a link; undo brings it back', async () => {
    const write = (p: string, body: string) => { mkdirSync(join(home, p), { recursive: true }); writeFileSync(join(home, p, 'SKILL.md'), `---\nname: review\ndescription: Review a diff.\n---\n\n${body}\n`); };
    write('.agents/skills/review', 'Read the diff twice.');
    write('.claude/skills/review', 'Read the diff once.');
    await api.scan();
    const skill = (await api.scan()).skills.find((s) => s.name === 'review');
    assert.equal(skill?.drift, true);
    const winner = join(realpathSync(home), '.agents/skills/review');
    const plan = await api.planResolveDrift({ name: 'review', winner });
    assert.deepEqual(opsOf(plan, home), ['Claude Code: trash ~/.claude/skills/review', 'Claude Code: link ~/.claude/skills/review -> ~/.agents/skills/review']);
    const action = await api.applyPlan(plan.id);
    assert.equal(action.failed, 0);
    assert.equal(readlinkSync(join(home, '.claude/skills/review')), winner);
    assert.match(readFileSync(join(home, '.Trash/review/SKILL.md'), 'utf8'), /Read the diff once/, 'the losing copy is in the Trash');
    assert.equal((await api.scan()).skills.find((s) => s.name === 'review')?.drift, false);
    await api.undo(action.id);
    assert.ok(lstatSync(join(home, '.claude/skills/review')).isDirectory());
    assert.match(readFileSync(join(home, '.claude/skills/review/SKILL.md'), 'utf8'), /Read the diff once/);
  });

  test('resolve clash: rename your copy (folder and frontmatter), or keep both and stop being asked', async () => {
    const detail = await api.skillDetail('handoff');
    assert.deepEqual(detail.clash?.copies.map((c) => [c.lineage, c.renamable]).sort(), [['user (~/.agents/skills)', true], ['user (~/.claude/skills)', true]]);
    const keep = await api.planResolveClash({ name: 'handoff', action: 'keep' });
    await api.applyPlan(keep.id);
    assert.deepEqual((await api.settings()).keptClashes, ['handoff']);
    assert.equal((await api.overview()).needsYou.rows.some((r) => 'skill' in r && r.skill === 'handoff'), false);
    // `$&` and its like are text to keep, not a pattern to fill in.
    writeFileSync(join(home, '.claude/skills/handoff/SKILL.md'), "---\nname: handoff\ndescription: Costs $& and $' a day.\n---\n\nWrite it down.\n");
    await api.scan();
    const plan = await api.planResolveClash({ name: 'handoff', action: 'rename', copy: join(realpathSync(home), '.claude/skills/handoff'), newName: 'day-note' });
    assert.deepEqual(opsOf(plan, home), ['Claude Code: move ~/.claude/skills/handoff -> ~/.claude/skills/day-note', 'Source: write ~/.claude/skills/day-note/SKILL.md']);
    await api.applyPlan(plan.id);
    assert.equal(readFileSync(join(home, '.claude/skills/day-note/SKILL.md'), 'utf8'), "---\nname: day-note\ndescription: Costs $& and $' a day.\n---\n\nWrite it down.\n");
    const scan = await api.scan();
    assert.equal(scan.skills.find((s) => s.name === 'day-note')?.clash, false);
    assert.equal(scan.skills.find((s) => s.name === 'handoff')?.clash, false);
  });
});

describe('an action saved while an undo runs', () => {
  test('stays in the history, the newest, and can still be undone', async () => {
    const home = newHome();
    makeFixtureHome(home);
    const real = homeTrashHost(home);
    let release = (): void => {};
    let gate: Promise<void> | null = null;
    const api = createEngine({ home, host: { ...real, trash: async (p) => { if (gate) await gate; await real.trash(p); } } });
    await api.updateSettings({ newSkillFolder: '~/.skiller/sources' });
    const created = await api.applyPlan((await api.planCreate({ name: 'qa', description: 'Prove it works.', dests: ['shared'] })).id);
    gate = new Promise((r) => { release = r; });
    // Undoing a create trashes the new skill: the undo waits there while a save goes through.
    const undoing = api.undo(created.id);
    await api.applyPlan((await api.planCreate({ name: 'qb', description: 'Made meanwhile.', dests: ['shared'] })).id);
    await api.updateSettings({ newSkillFolder: '~/elsewhere' });
    const before = (await api.skillDetail('deslop')).content;
    const saved = await api.applyPlan((await api.planSave({ name: 'deslop', content: `${before}\nAlso remove dead code.\n` })).id);
    release();
    await undoing;
    const all = await api.history();
    const lock = (JSON.parse(readFileSync(join(home, '.skiller/lock.json'), 'utf8')) as { skills: Record<string, unknown> }).skills;
    assert.ok(lock.qb, 'the skill created meanwhile stays in the lock');
    assert.equal(lock.qa, undefined, 'the undone one leaves it');
    assert.equal((await api.settings()).newSkillFolder, '~/elsewhere', 'a setting changed meanwhile stays');
    assert.deepEqual(all.map((h) => h.kind), ['save', 'create', 'undo', 'create'], 'the save stays the newest; the undo sits above the action it undid');
    assert.equal(all[0]?.canUndo, true, 'and can still be undone');
    await api.undo(saved.id);
    await api.applyPlan((await api.planCreate({ name: 'qa', description: 'Again.', dests: ['shared'] })).id);
  });
});

describe('delete: installs versus source, undo, and unrelated files', () => {
  let home: string;
  let api: SkillerApi;
  before(async () => {
    home = newHome();
    makeFixtureHome(home);
    makeSkillRepo(join(home, 'remote/skills'));
    api = createEngine({ home });
  });

  test('a full round leaves every file the plans do not name exactly as it was', async () => {
    const before = snapshot(home);
    const f = await api.fetchRepo(`file://${join(home, 'remote/skills')}`);
    const add = await api.applyPlan((await api.planAdd({ fetchId: f.id, picks: [{ name: 'write-a-prd' }], dests: ['shared', 'claude-code'] })).id);
    assert.equal(add.failed, 0);

    // Remove from every agent: the links go, the source stays and Sync puts it back.
    const removeInstalls = await api.planDelete({ name: 'write-a-prd', installs: true, source: false });
    assert.deepEqual(opsOf(removeInstalls, home), ['~/.agents: unlink ~/.agents/skills/write-a-prd', 'Claude Code: unlink ~/.claude/skills/write-a-prd']);
    assert.match(removeInstalls.notes[0] ?? '', /stays in ~\/\.skiller\/sources\/write-a-prd/);
    await api.applyPlan(removeInstalls.id);
    assert.equal(existsSync(join(home, '.agents/skills/write-a-prd')), false);
    assert.ok(existsSync(join(home, '.skiller/sources/write-a-prd/SKILL.md')));
    const lib = await api.library();
    assert.deepEqual(lib.find((s) => s.name === 'write-a-prd')?.managed, false, 'still listed, not installed');
    const sync = await api.planSync({ skills: ['write-a-prd'] });
    assert.deepEqual(opsOf(sync, home), [
      'Claude Code: link ~/.claude/skills/write-a-prd -> ~/.skiller/sources/write-a-prd',
      'Codex: link ~/.codex/skills/write-a-prd -> ~/.skiller/sources/write-a-prd',
      'Cursor: skip',
    ], 'Sync links it back for each agent; Cursor reads ~/.claude/skills');
    await api.applyPlan(sync.id);

    // Delete with the source: installs and the source go; the paths are listed first.
    await assert.rejects(api.planDelete({ name: 'write-a-prd', installs: false, source: true }), /Remove the installs too/);
    const del = await api.planDelete({ name: 'write-a-prd', installs: true, source: true });
    assert.deepEqual(opsOf(del, home), [
      'Claude Code: unlink ~/.claude/skills/write-a-prd', 'Codex: unlink ~/.codex/skills/write-a-prd',
      'Source: trash ~/.skiller/sources/write-a-prd',
    ]);
    const deleted = await api.applyPlan(del.id);
    assert.equal(deleted.failed, 0);
    assert.ok(existsSync(join(home, '.Trash/write-a-prd/SKILL.md')), 'the source is in the Trash');
    assert.equal((await api.library()).some((s) => s.name === 'write-a-prd'), false);

    // Undo puts the source and the links back.
    const undone = await api.undo(deleted.id);
    assert.equal(undone.failed, 0);
    assert.equal(readlinkSync(join(home, '.claude/skills/write-a-prd')), join(home, '.skiller/sources/write-a-prd'));
    assert.ok(existsSync(join(home, '.skiller/sources/write-a-prd/references/prd.md')));
    assert.equal((await api.library()).find((s) => s.name === 'write-a-prd')?.managed, true);
    await assert.rejects(api.undo(deleted.id), /Only the latest action/);

    // Everything Skiller did not name is unchanged: the fixture's skills, links, plugins, the repo, the lock.
    const after = snapshot(home);
    const named = /(^|\/)write-a-prd(\/|$)/;
    for (const [path, content] of before) if (!named.test(path)) assert.equal(after.get(path), content, `${path} is untouched`);
    for (const path of after.keys()) assert.ok(before.has(path) || named.test(path), `${path} is new but not in any plan`);
  });

  test('a skill Skiller did not install: Delete takes every link and its source, warns about its repo, and Undo puts it back', async () => {
    const plan = await api.planDelete({ name: 'architect', installs: true, source: true });
    assert.deepEqual(opsOf(plan, home), ['~/.agents: unlink ~/.agents/skills/architect', 'Claude Code: unlink ~/.claude/skills/architect', 'Source: trash ~/src/stack/skills/architect']);
    assert.deepEqual(plan.repos.map((r) => r.repo.replace(realpathSync(home), '~')), ['~/src/stack'], 'the source sits in a git repository');
    assert.deepEqual(plan.workflows, ['bald-mode']);
    const done = await api.applyPlan(plan.id);
    assert.equal(done.failed, 0);
    assert.equal(existsSync(join(home, '.agents/skills/architect')), false);
    assert.ok(existsSync(join(home, '.Trash/architect/SKILL.md')), 'the source is in the (fixture) Trash');
    assert.ok(done.canUndo);
    const undone = await api.undo(done.id);
    assert.equal(undone.failed, 0);
    assert.equal(readlinkSync(join(home, '.agents/skills/architect')), join(home, 'src/stack/skills/architect'));
    assert.ok(existsSync(join(home, 'src/stack/skills/architect/SKILL.md')), 'the source is back');
  });

  test('Remove from agents: links go, a folder that is the skill itself stays; one agent alone with dests', async () => {
    const all = await api.planDelete({ name: 'grill-me', installs: true, source: false });
    assert.deepEqual(opsOf(all, home), ['~/.agents: skip', 'Claude Code: unlink ~/.claude/skills/grill-me'], 'grill-me lives in ~/.agents/skills: only the Claude Code link can go without deleting it');
    assert.match(all.ops[0]?.kind === 'skip' ? all.ops[0].reason : '', /The skill itself lives in ~\/\.agents\/skills\/grill-me/);
    // ~/.claude/skills/tdd links to ../../.agents/skills/tdd: removing ~/.agents alone would leave Claude Code a broken link.
    const one = await api.planDelete({ name: 'tdd', installs: true, source: false, dests: ['shared'] });
    assert.deepEqual(opsOf(one, home), ['~/.agents: unlink ~/.agents/skills/tdd', 'Claude Code: unlink ~/.claude/skills/tdd']);
    assert.equal(one.title, 'Remove tdd from ~/.agents, Claude Code');
    assert.match(one.notes[0] ?? '', /stays in ~\/src\/stack\/skills\/tdd/);
    assert.equal(one.kept, '~/src/stack/skills/tdd', 'the folder that stays, as a field: a row\'s Remove keys on it, not on the words');
    assert.deepEqual(one.notes.slice(1), [
      'Claude Code loads it through ~/.agents/skills/tdd, so it goes too.',
      'Codex and Cursor read it from there, so they stop too.',
      "No agent will load it, so it leaves Skiller's list. Undo brings it back.",
    ], 'every agent that stops is named before anything happens');
    // Claude Code alone: its link goes, ~/.agents keeps its own.
    const cc = await api.planDelete({ name: 'tdd', installs: true, source: false, dests: ['claude-code'] });
    assert.deepEqual(opsOf(cc, home), ['Claude Code: unlink ~/.claude/skills/tdd']);
    await assert.rejects(api.planDelete({ name: 'tdd', installs: true, source: true, dests: ['shared'] }), /Pick agents only to remove installs/);
    const applied = await api.applyPlan(one.id);
    assert.equal(applied.failed, 0);
    assert.equal(lstatSync(join(home, '.agents/skills/tdd'), { throwIfNoEntry: false }), undefined);
    assert.equal(lstatSync(join(home, '.claude/skills/tdd'), { throwIfNoEntry: false }), undefined, 'no broken link left behind');
    await api.undo(applied.id);
    assert.ok(lstatSync(join(home, '.agents/skills/tdd')).isSymbolicLink());
    assert.ok(existsSync(join(home, '.claude/skills/tdd/SKILL.md')), 'Undo puts both links back, and they resolve');
  });

  test('Delete leaves alone a link Skiller made that now points at another skill', async () => {
    await api.updateSettings({ newSkillFolder: '~/.skiller/sources' });
    await api.applyPlan((await api.planCreate({ name: 'qa', description: 'Prove it works.', dests: ['claude-code'] })).id);
    const link = join(home, '.claude/skills/qa');
    rmSync(link);
    symlinkSync(join(home, 'src/stack/skills/architect'), link);
    await api.scan();
    const plan = await api.planDelete({ name: 'qa', installs: true, source: true });
    const op = plan.ops.find((o) => 'path' in o && o.path === link);
    assert.equal(op?.kind, 'skip', 'repointed to architect: not qa\'s to remove');
    assert.match(op?.kind === 'skip' ? op.reason : '', /^Now links to ~\/src\/stack\/skills\/architect\. Left alone\.$/);
    await api.applyPlan(plan.id);
    assert.ok(lstatSync(link).isSymbolicLink(), 'the link to architect is still there');
  });

  test('Remove from agents still removes Skiller\'s link when its target is gone', async () => {
    await api.applyPlan((await api.planCreate({ name: 'brk', description: 'Breaks.', dests: ['claude-code', 'codex'] })).id);
    const source = join(home, '.skiller/sources/brk');
    const kept = join(home, '.codex/skills/brk');
    rmSync(kept);
    cpSync(source, kept, { recursive: true });
    rmSync(source, { recursive: true });
    const link = join(home, '.claude/skills/brk');
    assert.equal(existsSync(link), false, 'the link is broken');
    await api.scan();
    const one = await api.planDelete({ name: 'brk', installs: true, source: false, dests: ['claude-code'] });
    assert.equal(one.ops.find((o) => 'path' in o && o.path === link)?.kind, 'unlink', 'from that one agent too');
    const plan = await api.planDelete({ name: 'brk', installs: true, source: false });
    assert.equal(plan.ops.find((o) => 'path' in o && o.path === link)?.kind, 'unlink', 'a broken link to where the skill was goes');
    await api.applyPlan(plan.id);
    assert.throws(() => lstatSync(link), 'the link is gone');
  });

  test('Remove from one agent takes a copied folder to the Trash, never the skill itself', async () => {
    const copy = join(home, '.codex/skills/deslop');
    cpSync(join(home, 'src/stack/skills/deslop'), copy, { recursive: true });
    await api.scan();
    const plan = await api.planDelete({ name: 'deslop', installs: true, source: false, dests: ['codex'] });
    assert.deepEqual(opsOf(plan, home), ['Codex: trash ~/.codex/skills/deslop'], 'a copy of its own: it goes');
    const applied = await api.applyPlan(plan.id);
    assert.equal(applied.failed, 0);
    assert.equal(existsSync(copy), false);
    assert.ok(existsSync(join(home, 'src/stack/skills/deslop/SKILL.md')), 'the source is untouched');
    await api.undo(applied.id);
    assert.ok(existsSync(join(copy, 'SKILL.md')), 'Undo brings the copy back');
  });

  test('Remove from agents leaves a copy with edits of its own, and names the folder that stays', async () => {
    const copy = join(home, '.codex/skills/deslop');
    writeFileSync(join(copy, 'SKILL.md'), `${readFileSync(join(copy, 'SKILL.md'), 'utf8')}\nA local edit.\n`);
    await api.scan();
    const plan = await api.planDelete({ name: 'deslop', installs: true, source: false });
    const skip = plan.ops.find((o) => 'path' in o && o.path === copy);
    assert.equal(skip?.kind, 'skip', 'a drifted copy is not trashed');
    assert.match(skip?.kind === 'skip' ? skip.reason : '', /edits of its own/);
    assert.equal(plan.notes[0], 'Its folder stays in ~/src/stack/skills/deslop.');
    rmSync(copy, { recursive: true });
    await api.scan();
  });

  test('Removing a skill from one agent names its callers: that agent loses it though another still loads it', async () => {
    const plan = await api.planDelete({ name: 'architect', installs: true, source: false, dests: ['claude-code'] });
    assert.ok(plan.ops.some((o) => o.kind === 'unlink'), 'Claude Code\'s link goes');
    assert.ok(plan.workflows.includes('bald-mode'), 'bald-mode calls architect, and Claude Code loses it');
  });

  test('each action keeps only the lock entries it changed, and an undo puts back only those', async () => {
    const h = newHome();
    makeFixtureHome(h);
    let failTrash = true;
    const real = homeTrashHost(h);
    const eng = createEngine({ home: h, host: { ...real, trash: async (p) => { if (failTrash) { failTrash = false; throw new Error('Trash is busy.'); } await real.trash(p); } } });
    await eng.updateSettings({ newSkillFolder: '~/.skiller/sources' });
    const a1 = await eng.applyPlan((await eng.planCreate({ name: 'hist-one', description: 'First skill.', dests: ['claude-code'] })).id);

    // The undo of the create fails in part; another skill is created; Retry failed then finishes the undo.
    const undo = await eng.undo(a1.id);
    assert.ok(undo.failed > 0, 'the trash refused once');
    await eng.applyPlan((await eng.planCreate({ name: 'hist-two', description: 'Second skill.', dests: ['claude-code'] })).id);
    const retried = await eng.retryFailed(undo.id);
    assert.equal(retried.failed, 0);
    const lock = (JSON.parse(readFileSync(join(h, '.skiller/lock.json'), 'utf8')) as { skills: Record<string, unknown> }).skills;
    assert.equal(lock['hist-one'], undefined, 'the undone skill leaves the lock');
    assert.ok(lock['hist-two'], 'the skill created since stays');
    await eng.applyPlan((await eng.planCreate({ name: 'hist-one', description: 'Again.', dests: ['claude-code'] })).id);
  });
});
