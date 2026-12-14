import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

const REPO_ENGINE = new URL('../../../../src/engine/index.ts', import.meta.url);

export const useCase = {
  id: '12',
  title: 'Delete a skill, undo it, and read its history',
  who: 'A developer cleaning up skills they no longer use.',
  goal: 'Delete a skill knowing exactly what goes where, then change their mind and undo.',
  preconditions: 'The sample home plus standup-notes, a skill created earlier with Skiller (its source in ~/.skiller/sources, linked for ~/.agents and Claude Code).',
  steps: [
    'In Skills, open standup-notes, then its ⋯ menu, and click Delete….',
    'Keep Delete everywhere (the other choice is Remove from agents, which leaves its files).',
    'Read every path that will change, in the dialog.',
    'Click Delete: the dialog closes and standup-notes leaves the list.',
    'Click Undo on the toast: it comes back.',
    'On its Agents tab, unfold Details for History.',
    'Open architect (a skill Skiller did not make), ⋯ › Delete…, and compare Delete everywhere with Remove from agents.',
  ],
  expected: [
    'Delete offers "Delete everywhere" (every agent stops loading it; its files go to the Trash) or "Remove from agents" (its files stay).',
    'The dialog lists the exact links and folders; the source goes to the Trash, never erased.',
    'Undo restores the links and the source; History shows the delete marked undone.',
    'Any skill\'s source can go to the Trash, architect\'s too; Remove from agents leaves it where it is.',
  ],
  checks: [
    'Nothing changes before Delete is clicked in the dialog.',
    'The toast\'s Undo works; so does History.',
  ],
};

export const seed = async ({ home }) => {
  reseedDemo(home);
  const { createEngine } = await import(REPO_ENGINE.href);
  const api = createEngine({ home });
  await api.updateSettings({ newSkillFolder: '~/.skiller/sources' });
  const plan = await api.planCreate({ name: 'standup-notes', description: 'Turn yesterday\'s commits into three standup bullets.', dests: ['shared', 'claude-code'] });
  await api.applyPlan(plan.id);
};

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const dialog = page.getByRole('dialog');
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  const toast = page.getByRole('status', { name: 'Toast' });
  const del = page.getByRole('dialog', { name: 'Delete' });

  await step();
  await nav(page, 'Skills').click();
  await row('standup-notes').click();
  await detail.locator('summary').filter({ hasText: /Skill actions/ }).click();
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await assert.visible(del, 'the Delete dialog opens');

  await step();
  const what = del.getByRole('radiogroup', { name: 'What to delete' });
  await assert.visible(what.getByRole('radio', { name: 'Delete everywhere', checked: true }), 'Delete everywhere is the choice');
  await assert.visible(what.getByRole('radio', { name: 'Remove from agents' }), 'Remove from agents is the other');
  await assert.visible(del.getByTestId('delete-what').getByText('Every agent stops loading it, and its files go to the Trash.'), 'it says what Delete everywhere does');
  await shot('delete-choice');

  await step();
  await assert.visible(del.getByText('Remove the link ~/.agents/skills/standup-notes'), 'the ~/.agents link');
  await assert.visible(del.getByText('Move ~/.skiller/sources/standup-notes to the Trash'), 'and the source to the Trash');
  await shot('delete-preview');

  await step();
  await del.getByTestId('delete-confirm').click();
  await assert.hidden(dialog, 'deleted: the dialog closes at once');
  await assert.hidden(row('standup-notes'), 'standup-notes leaves the list');

  await step();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(row('standup-notes'), 'Undo brings it back');
  await shot('undone');

  await step();
  if (await toast.isVisible().catch(() => false)) await toast.getByRole('button', { name: 'Dismiss' }).click();
  await row('standup-notes').click();
  await detail.getByRole('tab', { name: 'Agents' }).click();
  await detail.getByTestId('agents-details').locator('summary').click();
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: 'Undo: Delete standup-notes' }), 'History has the undo');
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: /^Delete standup-notes/ }).getByText(/undone/), 'and the delete, marked undone');
  await shot('history');

  await step();
  await row('architect').click();
  await detail.locator('summary').filter({ hasText: /Skill actions/ }).click();
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await assert.visible(del.getByText(/^Move ~\/.+\/architect to the Trash$/), 'architect\'s source can go to the Trash too: the dialog names it');
  await what.getByRole('radio', { name: 'Remove from agents' }).click();
  await assert.visible(del.getByTestId('delete-what').getByText("Links and copies in agents' folders go. The skill's own folder stays."), 'Remove from agents leaves its own folder');
  await assert.hidden(del.getByText(/to the Trash$/), 'and sends nothing to the Trash');
  await say('Delete sends files to the Trash, never erases them. Remove from agents leaves them where they are.');
  await shot('foreign-delete');
  await del.getByRole('button', { name: 'Cancel' }).click();
});
