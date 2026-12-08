import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '07',
  title: 'Resolve two skills that share a name',
  who: 'A developer who has two different skills both called handoff, one in ~/.agents and one in ~/.claude.',
  goal: 'Understand the clash and rename one copy so each agent loads the skill they expect.',
  preconditions: 'The sample home: ~/.agents/skills/handoff hands a task to another agent; ~/.claude/skills/handoff writes an end-of-day note.',
  steps: [
    'On the Overview, Needs you says 2 different skills share the name handoff. Click Show.',
    'Read the two copies in the detail.',
    'Click Resolve clash… and choose Rename your copy.',
    'Pick ~/.claude/skills/handoff and name it end-of-day-note.',
    'Click Preview and read the exact rename.',
    'Click Rename, then Done.',
    'Back on the Overview, Needs you is clear.',
  ],
  expected: [
    'The rename changes the folder and the name in its frontmatter.',
    'Skills lists handoff and end-of-day-note; the "same name ×2" flag is gone.',
    'Needs you says All clear.',
  ],
  checks: [
    'Keep both is offered as the other choice (for when the clash is on purpose).',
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
  const row = page.getByRole('region', { name: 'Needs you' }).getByTestId('need-row').filter({ hasText: 'handoff' });
  await assert.visible(row.getByText('2 different skills share this name'), 'Needs you: handoff, 2 different skills', 30000);
  await row.getByRole('button', { name: 'Show' }).click();

  await step();
  await assert.visible(detail.getByText(/look like different skills/), 'the detail explains the clash');
  await assert.visible(detail.getByText('~/.agents/skills/handoff').first(), 'one copy in ~/.agents');
  await assert.visible(detail.getByText('~/.claude/skills/handoff').first(), 'one in ~/.claude');
  await shot('clash');

  await step();
  await detail.getByRole('button', { name: 'Resolve clash…' }).click();
  const clash = page.getByRole('dialog', { name: 'Resolve clash' });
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
  await dialog.getByRole('button', { name: 'Done' }).click();
  await nav(page, 'Skills').click();
  await assert.visible(table.getByRole('row', { name: 'end-of-day-note' }), 'end-of-day-note is listed');
  assert.equal(await table.getByText('same name ×2').count(), 0, 'no more same name ×2');

  await step();
  await nav(page, 'Overview').click();
  await assert.visible(page.getByTestId('answer-needs-big').getByText('All clear'), 'Needs you: All clear');
  await say('The Undo on the toast, or in History, would put the old name back.');
  await shot('all-clear');
});
