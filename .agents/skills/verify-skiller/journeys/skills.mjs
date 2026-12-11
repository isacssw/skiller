// The skills lifecycle on the fixture home (slice 3): sync missing, add from a local git repository by its GitHub
// URL (a mirror in the scratch home, no network), a clash installed under a new name, a partial failure and Retry
// failed, create, edit in the app and in an external editor (stubbed), an imported skill's draft, resolve drift and
// clash, delete (installs versus source) with Undo, History, and every file the journey didn't name left alone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeSkillRepo, mirrorRepo } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);

/** Every file and link under `home` but Skiller's data, the Trash and the mirror repo. */
function snapshot(home) {
  const out = new Map();
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(home, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (['.skiller', '.Trash', 'remote', '.config', '.local', '.cache', 'Library'].includes(child)) continue;
      const full = path.join(home, child);
      if (e.isSymbolicLink()) out.set(child, `-> ${fs.readlinkSync(full)}`);
      else if (e.isDirectory()) walk(child);
      else out.set(child, fs.readFileSync(full, 'utf8'));
    }
  };
  walk('');
  return out;
}

export default async ({ page, assert, shot, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes to the scratch home');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to touch ${home}`);
  const at = (p) => path.join(home, p);
  const isLink = (p) => { try { return fs.lstatSync(at(p)).isSymbolicLink(); } catch { return false; } };
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name });
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const dialog = page.getByRole('dialog');
  const target = (name) => dialog.locator(`[data-testid="plan-target"][data-target="${name}"]`);
  const toast = page.getByRole('status', { name: 'Toast' });
  const installRow = (dest) => detail.locator(`[data-testid="install-row"][data-dest="${dest}"]`);
  const tab = (name) => detail.getByRole('tab', { name });
  const rescan = async () => { await page.getByRole('button', { name: 'Rescan' }).click(); await page.getByRole('button', { name: 'Rescan' }).waitFor(); };
  /** The toast sits over the bottom of the list: dismiss it before clicking a row. */
  const dismiss = async () => { if (await toast.isVisible()) await toast.getByRole('button', { name: 'Dismiss' }).click(); };
  const openSkill = async (name) => { await dismiss(); await nav('Skills').click(); await row(name).first().click(); await detail.getByRole('heading', { name }).waitFor(); };

  // A repository standing in for github.com/example/skills, reached through a mirror in the scratch home.
  const repo = at('remote/skills');
  const commit = makeSkillRepo(repo);
  mirrorRepo(home, 'https://github.com/example/skills', repo);
  const before = snapshot(home);

  // --- Every agent (Cursor too: ~/.cursor/skills is supported) loads all 8 of yours, so there is nothing to sync.
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is open');
  assert.equal(await page.getByRole('button', { name: /^Sync \d+ missing/ }).count(), 0, 'every agent loads all 8: no Sync button');

  // --- Sync missing from Skills: a skill only Claude Code loads is a gap in Codex. Preview, then the result.
  fs.mkdirSync(at('.claude/skills/notes'), { recursive: true });
  fs.writeFileSync(at('.claude/skills/notes/SKILL.md'), '---\nname: notes\ndescription: Keep notes as you go.\n---\n\nWrite it down.\n');
  await rescan();
  await assert.visible(page.getByRole('button', { name: 'Sync 1 missing link' }), 'a skill in ~/.claude/skills alone: one link missing (Codex); Cursor reads ~/.claude/skills');
  await page.getByRole('button', { name: 'Sync 1 missing link' }).click();
  await assert.visible(target('Codex').getByText(/Link ~\/\.(codex|agents)\/skills\/notes → ~\/\.claude\/skills\/notes/), 'Sync previews the Codex link');
  assert.ok(!isLink('.codex/skills/notes') && !isLink('.agents/skills/notes'), 'the preview wrote nothing');
  await shot('sync-preview');
  await dialog.getByRole('button', { name: 'Sync' }).click();
  await assert.visible(dialog.locator('[data-target="Codex"][data-status="done"]'), 'result: Codex done');
  assert.ok(isLink('.codex/skills/notes') || isLink('.agents/skills/notes'), 'the link is on disk');
  await shot('sync-result');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await assert.hidden(page.getByRole('button', { name: /^Sync \d+ missing/ }), 'Codex now loads it: no gap left, the Sync button goes');

  // --- Add from GitHub (the mirror): fetch at a pinned commit, preview, install, result per agent.
  await page.getByRole('button', { name: 'Add skill' }).click();
  const add = page.getByRole('dialog', { name: 'Add skill' });
  await add.getByLabel('Repository URL').fill('github.com/example/skills');
  await add.getByRole('button', { name: 'Fetch' }).click();
  await assert.visible(add.getByTestId('fetched-at').getByText(`Fetched example/skills at ${commit.slice(0, 7)}. Nothing in the repo was run.`), 'fetched at the pinned commit; nothing ran');
  const found = (name) => add.locator(`[data-testid="found-skill"][data-name="${name}"]`);
  assert.equal(await add.getByTestId('found-skill').count(), 3, 'three skills found');
  assert.ok(!(await found('write-a-prd').getByRole('checkbox').isChecked()), 'a repository of many: nothing starts ticked, write-a-prd included');
  await assert.visible(add.getByRole('button', { name: 'Pick a skill' }), 'the button asks you to pick one');
  await found('write-a-prd').getByRole('checkbox').check();
  assert.ok(!(await found('tdd').getByRole('checkbox').isChecked()), 'tdd (a clash) starts unticked');
  await assert.visible(found('tdd').getByText('same name ×2'), 'tdd is marked same name ×2');
  await assert.visible(found('grill-me').getByText(/You already have grill-me from mattpocock\/skills/), 'the clash says where yours came from');
  await found('tdd').getByRole('button', { name: 'Compare' }).click();
  await assert.visible(found('tdd').getByText('+ Write the failing test first.'), 'Compare shows the content difference');
  await found('write-a-prd').getByRole('button', { name: 'Preview SKILL.md' }).click();
  await assert.visible(found('write-a-prd').getByLabel('SKILL.md of write-a-prd').getByTestId('frontmatter').getByText('Turn an idea into a PRD.'), 'a read-only SKILL.md preview, rendered: its description in the frontmatter card');
  await assert.visible(add.getByText(/Link ~\/\.claude\/skills\/write-a-prd → ~\/\.skiller\/sources\/write-a-prd/), 'the preview names each destination');
  await assert.visible(add.getByText('Codex loads it from ~/.agents/skills: no link of its own needed.'), 'and says Codex needs no link of its own');
  await shot('add-preview');
  await add.getByRole('button', { name: 'Install 1 skill' }).click();
  await assert.visible(add.locator('[data-target="Claude Code"][data-status="done"]'), 'result per agent: Claude Code done');
  await assert.visible(add.locator('[data-target="~/.agents"][data-status="done"]'), 'result per agent: ~/.agents done');
  assert.equal(fs.readlinkSync(at('.agents/skills/write-a-prd')), at('.skiller/sources/write-a-prd'), 'one copy in ~/.skiller/sources, linked into ~/.agents');
  assert.ok(!fs.existsSync(at('.skiller/sources/write-a-prd/leak')), 'the link pointing out of the repo was not copied');
  assert.ok(!fs.existsSync(at('RAN-INSTALL-SH')), "the repo's install.sh never ran");
  await shot('add-result');
  await add.getByRole('button', { name: 'Done' }).click();
  await assert.visible(detail.getByRole('heading', { name: 'write-a-prd' }), 'then the new skill is selected');
  await tab('Installs').click();
  await assert.visible(installRow('claude-code').getByTestId('install-state').getByText('linked'), 'Installs: Claude Code linked');
  await assert.visible(installRow('codex').getByTestId('install-state').getByText('loads it'), 'Installs: Codex loads it, from ~/.agents');
  const sourceLine = detail.getByTestId('drawer-source').locator('p').first();
  await assert.visible(sourceLine, 'the source shows');
  assert.ok(/^[\w.-]+\/[\w.-]+$/.test(await sourceLine.innerText()), 'as one quiet line: owner/repo, no label', await sourceLine.innerText());
  assert.ok((await sourceLine.getAttribute('title'))?.includes(`at ${commit.slice(0, 10)}`), 'the pinned commit is one hover away, on the source line');
  await shot('added-selected');

  // --- A clash, installed under a new name, into a folder that isn't writable: partial failure, Retry failed.
  fs.chmodSync(at('.codex/skills'), 0o555);
  await page.getByRole('button', { name: 'Add skill' }).click();
  await add.getByLabel('Repository URL').fill('https://github.com/example/skills');
  await add.getByRole('button', { name: 'Fetch' }).click();
  await found('write-a-prd').getByRole('checkbox').uncheck();
  await found('grill-me').getByRole('checkbox').check();
  await add.getByLabel('New name for grill-me').fill('grill-harder');
  await add.getByRole('group', { name: 'Install for' }).getByLabel('~/.agents').uncheck();
  await add.getByRole('group', { name: 'Install for' }).getByLabel('Cursor').uncheck();
  await assert.visible(add.getByText(/Link ~\/\.codex\/skills\/grill-harder/), 'the preview links Codex directly');
  await add.getByRole('button', { name: 'Install 1 skill' }).click();
  await assert.visible(add.locator('[data-target="Codex"][data-status="failed"]'), 'Codex fails: its folder is not writable');
  await assert.visible(add.locator('[data-target="Claude Code"][data-status="done"]'), 'Claude Code still installs');
  await assert.visible(add.getByTestId('op-error').getByText(/permission denied|EACCES/i), 'the error says why');
  await shot('partial-failure');
  fs.chmodSync(at('.codex/skills'), 0o755);
  await add.getByRole('button', { name: 'Retry failed' }).click();
  await assert.visible(add.locator('[data-target="Codex"][data-status="done"]'), 'Retry failed: Codex done');
  assert.ok(isLink('.codex/skills/grill-harder'), 'the Codex link is on disk');
  assert.ok(/^---\nname: grill-harder\n/.test(fs.readFileSync(at('.skiller/sources/grill-harder/SKILL.md'), 'utf8')), 'installed under its new name');
  await add.getByRole('button', { name: 'Done' }).click();

  // --- New skill: where it lives is asked once, then the in-app editor opens.
  await nav('Skills').click();
  await page.getByRole('button', { name: 'Add skill' }).click();
  await add.getByRole('radio', { name: 'New skill' }).click();
  await add.getByLabel('Skill name').fill('qa');
  await add.getByLabel('One line').fill('Prove it works before you say done.');
  await assert.visible(add.getByText(/Skiller's folder, ~\/\.skiller\/sources/), 'the first create asks where new skills live');
  await assert.visible(add.getByText(/Write ~\/\.skiller\/sources\/qa\/SKILL\.md/), 'and previews the file it writes');
  await shot('new-skill');
  await add.getByRole('button', { name: 'Create and edit' }).click();
  const editor = detail.getByLabel('SKILL.md editor');
  await assert.visible(editor, 'the new skill opens in the in-app editor');
  const original = await editor.inputValue();
  await editor.fill(original.replace('name: qa', 'name: QA'));
  await assert.visible(detail.locator('[data-testid="fm-check"][data-ok="false"]').getByText('name is qa'), 'a live frontmatter check fails on a bad name');
  assert.ok(await detail.getByRole('button', { name: 'Save…' }).isDisabled(), 'and Save waits');
  await editor.fill(`${original}\n1. Run the tests.\n2. Click through it.\n`);
  assert.equal(await detail.locator('[data-testid="fm-check"][data-ok="false"]').count(), 0, 'every check passes again');
  await shot('editor');
  await detail.getByRole('button', { name: 'Save…' }).click();
  await assert.visible(dialog.getByTestId('plan-files').getByText(/SKILL\.md \(modified\)/), 'Save shows the changed file');
  await assert.visible(dialog.getByTestId('plan-workflows'), 'and the workflows that use the skill');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(fs.readFileSync(at('.skiller/sources/qa/SKILL.md'), 'utf8').includes('2. Click through it.'), 'saved to the one copy');
  await page.getByRole('button', { name: 'Settings' }).click();
  await assert.visible(page.getByTestId('new-skill-setting').getByText('New skills live in ~/.skiller/sources.'), 'the answer is remembered as a Settings value');

  // --- Edit a skill used by workflows, then Undo from the toast.
  const deslopFile = at('src/stack/skills/deslop/SKILL.md');
  const deslopBefore = fs.readFileSync(deslopFile, 'utf8');
  await openSkill('deslop');
  await tab('Content').click();
  await detail.getByRole('button', { name: 'Edit SKILL.md' }).click();
  await detail.getByLabel('SKILL.md editor').fill(`${deslopBefore}\nAlso remove dead code.\n`);
  await detail.getByRole('button', { name: 'Save…' }).click();
  await assert.visible(dialog.getByTestId('plan-workflows').getByText(/architect, bald-mode|bald-mode, architect/), 'Save lists the workflows that use deslop');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(fs.readFileSync(deslopFile, 'utf8').includes('Also remove dead code.'), 'deslop saved');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(toast.getByText('Undid “Save deslop”.'), 'Undo from the toast');
  assert.equal(fs.readFileSync(deslopFile, 'utf8'), deslopBefore, 'deslop is back as it was');

  // --- An imported skill: Save draft, then Apply locally.
  await openSkill('write-a-prd');
  await tab('Content').click();
  await detail.getByRole('button', { name: 'Edit SKILL.md' }).click();
  const prd = await detail.getByLabel('SKILL.md editor').inputValue();
  await detail.getByLabel('SKILL.md editor').fill(prd.replace('Ask, then', 'Ask three questions, then'));
  await detail.getByRole('button', { name: 'Save draft' }).click();
  await assert.visible(detail.getByTestId('draft-saved'), 'the edit is a draft');
  assert.ok(!fs.readFileSync(at('.skiller/sources/write-a-prd/SKILL.md'), 'utf8').includes('three questions'), 'the skill is unchanged by a draft');
  await detail.getByRole('button', { name: 'Apply locally' }).click();
  await assert.visible(dialog.getByTestId('plan-note').getByText(/Lands in ~\/\.skiller\/sources\/write-a-prd\/SKILL\.md/), 'Apply locally previews where it lands');
  await shot('apply-draft');
  await dialog.getByRole('button', { name: 'Apply locally' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(fs.readFileSync(at('.skiller/sources/write-a-prd/SKILL.md'), 'utf8').includes('three questions'), 'applied to the local copy');

  // --- Open in (stubbed apps, SKILLER_EDITORS): the first editor until one is picked; nothing shows until a file changes.
  await openSkill('write-a-prd');
  await tab('Content').click();
  await detail.getByRole('button', { name: 'More apps' }).click();
  const apps = detail.getByRole('menu', { name: 'Open in' }).getByRole('menuitem');
  assert.equal((await apps.evaluateAll((els) => els.map((e) => e.getAttribute('data-app')))).join(','), 'cursor,vscode,zed,terminal,ghostty,finder', 'the picker lists the stubbed apps, Finder last');
  assert.equal(await detail.getByRole('menu', { name: 'Open in' }).getByRole('menuitem', { name: 'Cursor' }).count(), 1, 'each app is named by its name, the first editor ticked');
  await shot('open-in-menu');
  await apps.filter({ hasText: 'Zed' }).click();
  await assert.visible(detail.getByTestId('opened-in').getByText('Opened in Zed.'), 'a quiet note says where it opened');
  await assert.visible(detail.getByRole('button', { name: 'Open in Zed' }), 'the picked app is the one shown next');
  await page.waitForTimeout(3500);
  assert.equal(await detail.getByTestId('editor-changes').count(), 0, 'no changes panel while nothing has changed');
  const opened = fs.readFileSync(path.join(run.dir, 'opened.log'), 'utf8').trim().split('\n');
  assert.equal(opened.at(-1)?.split('\t')[0], 'zed', 'the host was asked to open Zed', opened.at(-1));
  assert.ok(opened.at(-1)?.endsWith('/.skiller/sources/write-a-prd'), 'and the source folder', opened.at(-1));
  fs.writeFileSync(at('.skiller/sources/write-a-prd/references/checklist.md'), '- [ ] Done\n');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await assert.visible(detail.getByTestId('editor-changes').getByText(/references\/checklist\.md/), 'the changed files show once one changes');
  assert.equal(await detail.getByTestId('opened-in').count(), 0, 'the changes replace the note');
  await shot('editor-changes');

  // --- Drift: two versions of review; keep one, the other goes to the Trash.
  for (const [dir, line] of [['.agents/skills/review', 'Read the diff twice.'], ['.claude/skills/review', 'Read the diff once.']]) {
    fs.mkdirSync(at(dir), { recursive: true });
    fs.writeFileSync(at(`${dir}/SKILL.md`), `---\nname: review\ndescription: Review a diff.\n---\n\n${line}\n`);
  }
  await rescan();
  await openSkill('review');
  await assert.visible(row('review').getByText('DRIFT'), 'review shows DRIFT');
  await assert.visible(tab('Installs').and(page.locator('[aria-selected="true"]')), 'a drifted skill opens on Installs, where its fix is');
  await assert.visible(page.getByLabel('Drift diff').getByText(/^[-+] Read the diff twice\.$/), 'the drift diff shows one version');
  await assert.visible(page.getByLabel('Drift diff').getByText(/^[-+] Read the diff once\.$/), 'and the other');
  await assert.visible(installRow('claude-code').getByTestId('install-state').getByText('drifted'), 'Installs: Claude Code drifted');
  await installRow('claude-code').getByRole('button', { name: 'Resolve' }).click();
  const drift = page.getByRole('dialog', { name: 'Resolve drift' });
  await drift.getByRole('radio', { name: /Keep ~\/\.agents\/skills\/review/ }).check();
  await drift.getByRole('button', { name: 'Preview' }).click();
  await assert.visible(dialog.getByText('Move ~/.claude/skills/review to the Trash'), 'the loser goes to the Trash');
  await dialog.getByRole('button', { name: 'Resolve' }).click();
  await assert.visible(dialog.locator('[data-target="Claude Code"][data-status="done"]'), 'drift resolved');
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(isLink('.claude/skills/review') && fs.existsSync(at('.Trash/review/SKILL.md')), 'Claude Code links to the kept copy; the other is in the Trash');
  await assert.hidden(row('review').getByText('DRIFT'), 'no more DRIFT');

  // --- Clash: rename your Codex access, and keep both for handoff.
  fs.mkdirSync(at('.codex/skills/access'), { recursive: true });
  fs.writeFileSync(at('.codex/skills/access/SKILL.md'), '---\nname: access\ndescription: My checklist for granting repo access.\n---\n\nCheck the team first.\n');
  // A plugin's access is that agent's own built-in and never clashes; a second access of yours does.
  fs.mkdirSync(at('.claude/skills/access'), { recursive: true });
  fs.writeFileSync(at('.claude/skills/access/SKILL.md'), '---\nname: access\ndescription: Grant access to the staging box.\n---\n\nAsk ops.\n');
  await rescan();
  await openSkill('access');
  await assert.visible(detail.getByRole('region', { name: 'Same name' }).getByText('Same name ×2'), 'one name: same name, as on the badge');
  await detail.getByRole('button', { name: 'Resolve…', exact: true }).click();
  const clash = page.getByRole('dialog', { name: 'Same name' });
  await clash.getByRole('radio', { name: 'Rename your copy' }).check();
  await clash.getByLabel('Copy to rename').selectOption({ label: '~/.codex/skills/access' });
  await clash.getByLabel('New name').fill('repo-access');
  await shot('clash');
  await clash.getByRole('button', { name: 'Preview' }).click();
  await assert.visible(dialog.getByText('Rename ~/.codex/skills/access → ~/.codex/skills/repo-access'), 'rename preview');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(/name: repo-access/.test(fs.readFileSync(at('.codex/skills/repo-access/SKILL.md'), 'utf8')), 'your copy is repo-access, folder and frontmatter');
  await openSkill('handoff');
  await detail.getByRole('button', { name: 'Resolve…', exact: true }).click();
  await clash.getByRole('radio', { name: 'Keep both' }).check();
  await clash.getByRole('button', { name: 'Preview' }).click();
  await dialog.getByRole('button', { name: 'Keep both' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await nav('Skills').click();
  await assert.visible(row('handoff').getByText('same name ×2 · kept'), 'a kept clash says it was kept');

  // --- Delete: installs versus source, then Undo; History keeps it.
  await openSkill('write-a-prd');
  await tab('Installs').click();
  await detail.getByRole('button', { name: 'Delete…' }).click();
  const del = page.getByRole('dialog', { name: 'Delete' });
  await del.getByLabel('Move the source to the Trash').check();
  await del.getByRole('button', { name: 'Preview' }).click();
  await assert.visible(dialog.getByText('Remove the link ~/.agents/skills/write-a-prd'), 'the exact paths: the ~/.agents link');
  await assert.visible(dialog.getByText('Move ~/.skiller/sources/write-a-prd to the Trash'), 'and the source');
  await assert.visible(dialog.getByTestId('plan-workflows'), 'and the workflows that reference it');
  await shot('delete-preview');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  assert.ok(!fs.existsSync(at('.agents/skills/write-a-prd')) && fs.existsSync(at('.Trash/write-a-prd/SKILL.md')), 'links gone, source in the Trash');
  await assert.hidden(row('write-a-prd'), 'write-a-prd leaves the list');
  await shot('deleted-toast');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(row('write-a-prd'), 'Undo brings it back');
  assert.ok(isLink('.agents/skills/write-a-prd') && fs.existsSync(at('.skiller/sources/write-a-prd/references/checklist.md')), 'links and source restored');
  await openSkill('write-a-prd');
  await tab('History').click();
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: 'Undo: Delete write-a-prd' }), 'History keeps the undo');
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: /^Delete write-a-prd/ }).getByText(/undone/), 'and the delete, marked undone');
  await shot('history');

  // Remove installs only: the source stays and the skill is listed as not installed.
  await openSkill('grill-harder');
  await tab('Installs').click();
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await del.getByRole('button', { name: 'Preview' }).click();
  await dialog.getByRole('button', { name: 'Remove installs' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await assert.visible(row('grill-harder').getByText('NOT INSTALLED'), 'installs removed, source kept: NOT INSTALLED');
  assert.ok(fs.existsSync(at('.skiller/sources/grill-harder/SKILL.md')) && !isLink('.claude/skills/grill-harder'), 'the source stays, the links go');

  // A foreign skill: read-only installs, no way to trash its source.
  await openSkill('architect');
  await tab('Installs').click();
  await assert.visible(installRow('claude-code').getByTestId('install-readonly'), 'architect’s installs are marked read-only');
  const foreign = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.hidden(foreign.getByTestId('foreign-note'), 'the read-only note is not an inline paragraph');
  await foreign.getByRole('button', { name: 'About read-only installs' }).focus();
  await assert.visible(foreign.getByTestId('foreign-note'), 'with instructions, one ⓘ away');
  await page.keyboard.press('Escape');
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await assert.visible(del.getByTestId('delete-source-note').getByText(/Skiller didn't make .*: it stays, read-only/), 'its source stays read-only');
  await del.getByRole('button', { name: 'Cancel' }).click();

  // --- Every file the journey didn't name is exactly as it was.
  const after = snapshot(home);
  const named = /(^|\/)(write-a-prd|grill-harder|qa|review|access|repo-access|handoff|notes)(\/|$)/;
  const changed = [...before].filter(([p, c]) => !named.test(p) && after.get(p) !== c).map(([p]) => p);
  const added = [...after.keys()].filter((p) => !before.has(p) && !named.test(p));
  assert.equal(changed.length + added.length, 0, 'unrelated files untouched');
  if (changed.length + added.length > 0) console.log('changed:', changed, 'added:', added);
};
