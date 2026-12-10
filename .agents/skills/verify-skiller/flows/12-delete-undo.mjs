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
    'In Skills, open standup-notes, then Installs, and click Delete….',
    'Choose Move the source to the Trash, and click Preview.',
    'Read every path that will change, and the workflows that use it.',
    'Click Delete, then Done: standup-notes leaves the list.',
    'Click Undo on the toast: it comes back.',
    'Open its History tab.',
    'Open architect (a skill Skiller did not make) and click Delete….',
  ],
  expected: [
    'Delete offers "Remove installs" (keep the source) or "Move the source to the Trash" (only for a source Skiller made).',
    'The preview lists the exact links and folders; the source goes to the Trash, never erased.',
    'Undo restores the links and the source; History shows the delete marked undone.',
    'For architect, its source stays read-only: Skiller only removes its own installs.',
  ],
  checks: [
    'Nothing changes before Delete is clicked in the plan.',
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
  await detail.getByRole('tab', { name: 'Installs' }).click();
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await assert.visible(del, 'the Delete dialog opens');

  await step();
  await del.getByLabel('Move the source to the Trash').check();
  await shot('delete-choice');
  await del.getByRole('button', { name: 'Preview' }).click();

  await step();
  await assert.visible(dialog.getByText('Remove the link ~/.agents/skills/standup-notes'), 'the ~/.agents link');
  await assert.visible(dialog.getByText('Move ~/.skiller/sources/standup-notes to the Trash'), 'and the source to the Trash');
  await shot('delete-preview');

  await step();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await assert.hidden(row('standup-notes'), 'standup-notes leaves the list');

  await step();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(row('standup-notes'), 'Undo brings it back');
  await shot('undone');

  await step();
  if (await toast.isVisible().catch(() => false)) await toast.getByRole('button', { name: 'Dismiss' }).click();
  await row('standup-notes').click();
  await detail.getByRole('tab', { name: 'History' }).click();
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: 'Undo: Delete standup-notes' }), 'History has the undo');
  await assert.visible(detail.getByTestId('history-entry').filter({ hasText: /^Delete standup-notes/ }).getByText(/undone/), 'and the delete, marked undone');
  await shot('history');

  await step();
  await row('architect').click();
  await detail.getByRole('tab', { name: 'Installs' }).click();
  await detail.getByRole('button', { name: 'Delete…' }).click();
  await assert.visible(del.getByTestId('delete-source-note').getByText(/Skiller didn't make .*: it stays, read-only/), 'architect\'s source stays read-only');
  await say('Skiller only ever trashes a source it made itself.');
  await shot('foreign-delete');
  await del.getByRole('button', { name: 'Cancel' }).click();
});
