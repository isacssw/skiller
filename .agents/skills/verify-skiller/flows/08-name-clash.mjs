import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '08',
  title: 'Resolve two skills that share a name',
  who: 'A developer who has two different skills both called handoff, one in ~/.agents and one in ~/.claude.',
  goal: 'See the two skills named handoff and rename one so each agent loads the skill they expect.',
  preconditions: 'The sample home: ~/.agents/skills/handoff hands a task to another agent; ~/.claude/skills/handoff writes an end-of-day note.',
  steps: [
    'On Skills, handoff is marked "duplicate name". Open it.',
    'On the Agents tab, read Duplicate name and the two copies.',
    'Click Resolve… and choose Rename your copy.',
    'Pick ~/.claude/skills/handoff and name it end-of-day-note.',
    'Click Preview and read the exact rename.',
    'Click Rename: the dialog closes into a toast with Undo.',
    'Skills lists handoff and end-of-day-note, no longer marked.',
  ],
  expected: [
    'The rename changes the folder and the name in its frontmatter.',
    'Skills lists handoff and end-of-day-note; the "duplicate name" flag is gone.',
  ],
  checks: [
    'Keep both is offered as the other choice (for when the same name is on purpose).',
    'The preview shows the exact paths before anything changes.',
    'Undo is offered after the rename.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const dialog = page.getByRole('dialog');
  const table = page.getByRole('table', { name: 'Skills' });

  await step();
  await nav(page, 'Skills').click();
  const row = table.locator('tr[data-skill="handoff"]');
  await assert.visible(row.getByText('duplicate name'), 'handoff: duplicate name', 30000);
  await shot('flagged');
  await row.click();

  await step();
  await detail.getByRole('tab', { name: 'Agents' }).click();
  await assert.visible(detail.getByText(/^Two different skills named handoff\. An agent that loads both sees two\.$/), 'the detail says what same name means');
  await assert.visible(detail.getByText('~/.agents/skills/handoff').first(), 'one copy in ~/.agents');
  await assert.visible(detail.getByText('~/.claude/skills/handoff').first(), 'one in ~/.claude');
  await shot('clash');

  await step();
  await detail.getByRole('button', { name: 'Resolve…', exact: true }).click();
  const clash = page.getByRole('dialog', { name: 'Same name' });
  await assert.visible(clash.getByRole('radio', { name: 'Keep both' }), 'Keep both is the other choice');
  await clash.getByRole('radio', { name: 'Rename your copy' }).check();

  await step();
  await clash.getByLabel('Copy to rename').selectOption({ label: '~/.claude/skills/handoff' });
  await clash.getByLabel('New name').fill('end-of-day-note');
  await shot('rename');

  await step();
  await clash.getByRole('button', { name: 'Preview' }).click();
  await assert.visible(dialog.getByText('Rename ~/.claude/skills/handoff → ~/.claude/skills/end-of-day-note'), 'the preview shows the exact rename');
  await shot('preview');

  await step();
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await assert.hidden(dialog, 'renamed: the dialog closes at once');
  await assert.visible(page.getByRole('status', { name: 'Toast' }).getByRole('button', { name: 'Undo' }), 'into the toast, with Undo');

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(table.locator('tr[data-skill="end-of-day-note"]'), 'end-of-day-note is listed');
  await assert.visible(table.locator('tr[data-skill="handoff"]'), 'handoff is still listed');
  assert.equal(await table.getByText('duplicate name').count(), 0, 'no more duplicate name');
  await say('Two names now: handoff and end-of-day-note. Undo puts it back.');
  await shot('renamed');
});
