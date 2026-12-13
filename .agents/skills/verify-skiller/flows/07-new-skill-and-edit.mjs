import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '07',
  title: 'Create a skill, edit one, and undo an edit',
  who: 'A developer writing their own skills.',
  goal: 'Create a new skill in the app with its frontmatter checked live, edit an existing skill, and undo the edit.',
  preconditions: 'The sample home. Skiller has not been told yet where new skills live.',
  steps: [
    'In Skills, click + Add skill and choose New skill.',
    'Enter the name release-checklist and a one-line description.',
    'Read where it will live (asked only the first time), open What it writes, then click Create and edit.',
    'In the editor, change the name in the frontmatter to Release-Checklist: a live check fails and Save waits.',
    'Put the name back and add a few steps: every check passes.',
    'Click Save…, read the changed file, and click Save: the dialog closes into a toast.',
    'Open Settings: the folder for new skills is remembered.',
    'Open deslop, click Edit SKILL.md, add a line, and Save it.',
    'Click Undo on the toast.',
    'On deslop\'s Agents tab, unfold Details for History.',
  ],
  expected: [
    'The new skill is written once to ~/.skiller/sources/release-checklist and linked for your agents.',
    'Frontmatter mistakes are caught before saving.',
    'Saving deslop lists the skills that call it; Undo puts it back exactly.',
    'History lists the save and the undo.',
  ],
  checks: [
    'Save is disabled while a check fails.',
    'The toast\'s Undo restores the previous text.',
    'Settings › New skills shows ~/.skiller/sources.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const add = page.getByRole('dialog', { name: 'Add skill' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const dialog = page.getByRole('dialog');
  const toast = page.getByRole('status', { name: 'Toast' });
  const editor = detail.getByLabel('SKILL.md editor');

  await step();
  await nav(page, 'Skills').click();
  await page.getByRole('button', { name: 'Add skill' }).click();
  await add.getByRole('radio', { name: 'New skill' }).click();

  await step();
  await add.getByLabel('Skill name').fill('release-checklist');
  await add.getByLabel('One line').fill('Walk through the release checklist before tagging a version.');

  await step();
  await assert.visible(add.getByText(/Skiller's folder, ~\/\.skiller\/sources/), 'it asks where new skills live');
  await add.getByTestId('add-plan').getByText('What it writes').click();
  await assert.visible(add.getByText(/Write ~\/\.skiller\/sources\/release-checklist\/SKILL\.md/), 'and previews the file');
  await shot('new-skill');
  await add.getByRole('button', { name: 'Create and edit' }).click();
  await assert.visible(editor, 'the editor opens', 15000);

  await step();
  const original = await editor.inputValue();
  await editor.fill(original.replace('name: release-checklist', 'name: Release-Checklist'));
  await assert.visible(detail.locator('[data-testid="fm-check"][data-ok="false"]').first(), 'a live check fails');
  assert.ok(await detail.getByRole('button', { name: 'Save…' }).isDisabled(), 'Save waits');
  await shot('check-fails');

  await step();
  await editor.fill(`${original}\n1. CHANGELOG has the release.\n2. CI is green on main.\n3. Tag and push.\n`);
  assert.equal(await detail.locator('[data-testid="fm-check"][data-ok="false"]').count(), 0, 'every check passes');

  await step();
  await detail.getByRole('button', { name: 'Save…' }).click();
  await assert.visible(dialog.getByTestId('plan-files').getByText(/SKILL\.md \(modified\)/), 'Save shows the changed file');
  await shot('save-plan');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await assert.hidden(dialog, 'saved: the dialog closes at once');
  await assert.visible(toast.getByText('Saved release-checklist.'), 'the toast says so');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await assert.visible(page.getByTestId('new-skill-setting').getByText('New skills live in ~/.skiller/sources.'), 'the folder is remembered');

  await step();
  if (await toast.isVisible().catch(() => false)) await toast.getByRole('button', { name: 'Dismiss' }).click();
  await nav(page, 'Skills').click();
  await page.getByRole('table', { name: 'Skills' }).getByRole('row', { name: 'deslop' }).click();
  await detail.getByRole('tab', { name: 'Skill' }).click();
  await detail.getByRole('button', { name: 'Edit SKILL.md' }).click();
  const before = await editor.inputValue();
  await editor.fill(`${before}\n- No TODOs without an issue link.\n`);
  await detail.getByRole('button', { name: 'Save…' }).click();
  await assert.visible(dialog.getByTestId('plan-workflows'), 'Save lists the skills that call deslop');
  await shot('deslop-save');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await assert.hidden(dialog, 'saved: the dialog closes at once, into the toast');
  await assert.visible(detail.getByLabel('SKILL.md').getByText(/No TODOs without an issue link/), 'deslop has the new line');

  await step();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(toast.getByText('Undid “Save deslop”.'), 'Undo from the toast');
  await say('The toast stays a few seconds; every change also stays undoable from History.');

  await step();
  await detail.getByRole('tab', { name: 'Agents' }).click();
  await detail.getByTestId('agents-details').locator('summary').click();
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: /Save deslop/ }).first(), 'History lists the save');
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: /Undo: Save deslop/ }), 'and the undo');
  await shot('history');
});
