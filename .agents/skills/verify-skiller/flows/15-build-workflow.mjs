import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '15',
  title: 'Build a workflow from your own skills',
  who: 'A developer whose skills don\'t reference each other in files, but who runs them in a fixed order.',
  goal: 'Describe that order as a workflow, see it as a map, change it, and delete it with Undo.',
  preconditions: 'The sample home.',
  steps: [
    'Open Workflows and click New workflow.',
    'Click Create workflow on the empty form: it says what is missing.',
    'Title it "Ship a feature", start it with architect, and add tdd and deslop as steps, each with when and how it runs.',
    'Click Create workflow: its map opens.',
    'Click tdd on the map: step 1, with its when and how.',
    'Open More › Edit workflow, remove step 2 and Save.',
    'Open More › Delete workflow, then click Undo on the toast.',
  ],
  expected: [
    'The builder checks the title, the entry and each step before saving (no duplicate steps, only your own skills).',
    'The map shows the entry, then the steps left to right, each arrow saying when and how.',
    'Edit keeps the workflow; Delete says its evals stay, and Undo brings it back.',
  ],
  checks: [
    'Skill fields search your skills only.',
    'The new workflow is listed first in the picker, under Yours.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const builder = page.getByRole('dialog', { name: 'New workflow' });
  const node = (id) => page.locator(`[data-node="${id}"]`);
  const more = () => page.getByRole('toolbar', { name: 'Workflow controls' }).locator('summary', { hasText: 'More' }).click();

  await step();
  await nav(page, 'Workflows').click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'Workflows opens', 30000);
  await page.getByRole('button', { name: 'New workflow' }).click();
  await assert.visible(builder, 'the builder opens');

  await step();
  await builder.getByRole('button', { name: 'Create workflow' }).click();
  await assert.visible(builder.getByText('Give it a title.'), 'it asks for a title');
  await assert.visible(builder.getByText('Pick the skill that starts it.'), 'and the entry');
  await shot('checks');

  await step();
  await builder.getByPlaceholder('Ship a feature').fill('Ship a feature');
  await page.keyboard.press('Tab');
  await page.keyboard.type('architect', { delay: 40 });
  await builder.getByLabel('Step 1 skill', { exact: true }).fill('tdd');
  await builder.getByLabel('Step 1: when the entry calls it', { exact: true }).fill('once the change is shaped');
  await builder.getByLabel('Step 1: how it is called', { exact: true }).fill('with the acceptance criteria');
  await builder.getByRole('button', { name: 'Add step' }).click();
  await builder.getByLabel('Step 2 skill', { exact: true }).fill('deslop');
  await builder.getByLabel('Step 2: when the entry calls it', { exact: true }).fill('before the PR');
  await builder.getByLabel('Step 2: how it is called', { exact: true }).fill('on the diff');
  await shot('filled');

  await step();
  await builder.getByRole('button', { name: 'Create workflow' }).click();
  await assert.visible(page.getByRole('heading', { name: 'Ship a feature', level: 1 }), 'the new workflow opens');
  for (const arrow of ['skill:architect>skill:tdd', 'skill:tdd>skill:deslop']) await assert.visible(page.locator(`[data-step-arrow="${arrow}"]`), `steps in order: ${arrow}`);

  await step();
  await node('skill:tdd').click();
  const panel = page.getByRole('complementary', { name: 'Node detail' });
  await assert.visible(panel.getByText('Step 1 · skill'), 'tdd is step 1');
  await assert.visible(panel.getByText(/When: once the change is shaped/), 'when');
  await assert.visible(panel.getByText(/How: with the acceptance criteria/), 'and how');
  await shot('map');
  await page.keyboard.press('Escape');

  await step();
  await more();
  await page.getByRole('button', { name: 'Edit workflow', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Ship a feature' });
  await editor.getByRole('button', { name: 'Remove step 2' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await assert.hidden(editor, 'Save closes the builder');
  assert.equal(await node('skill:deslop').count(), 0, 'deslop left the map');

  await step();
  await more();
  await page.getByRole('button', { name: 'Delete workflow', exact: true }).click();
  const toast = page.getByRole('status', { name: 'Toast' });
  await assert.visible(toast.getByText('Deleted Ship a feature. Its evals stay.'), 'Delete says its evals stay');
  await shot('deleted');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(page.getByRole('heading', { name: 'Ship a feature', level: 1 }), 'Undo brings it back');
  await say('Next: Draft eval on this workflow (flow 16 shows drafting an eval).');
});
