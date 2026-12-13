import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '14',
  title: 'Choose the agent that runs your tests',
  who: 'A developer about to test a skill for the first time.',
  goal: 'See which agent Skiller uses for drafting, running and judging tests, which agents are installed, and what the sandbox covers.',
  preconditions: 'The sample home. Skiller is set to the scripted demo agent ("Scripted agent"), so nothing real runs; no other agent is installed in the sandbox.',
  steps: [
    'Open Settings › Agent.',
    'Read the Built-in agent card: the agent in use, the backend, and the agents on this Mac.',
    'Pick Codex in the Agent list: it is marked not installed.',
    'Pick Scripted agent again: it takes no model, so no model field shows.',
    'Pick T3 Code and set its model field.',
    'Click Save.',
    'Read where tests run.',
  ],
  expected: [
    'The card names the agent in use and lists each agent with installed or what is missing.',
    'An agent that is not installed is marked "not installed" on its row, with no hover.',
    'Save shows only once something changed, and keeps the choice.',
    'One plain line under the picker says tests run in a sandbox.',
  ],
  checks: [
    'Nothing runs when you only change the setting.',
    'The model field, where the agent takes one, carries a visible Model label and shows the default as a placeholder when empty.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const card = page.getByRole('region', { name: 'Built-in agent' });

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Agent' }).click();

  await step();
  // One picker, named for what it does: the saved agent drafts and runs tests, and the picker shows it.
  await assert.visible(card.getByRole('region', { name: 'Drafts and runs tests' }).getByLabel('Agent', { exact: true }), 'one picker: the agent that drafts and runs tests', 20000);
  assert.equal(await card.getByLabel('Agent', { exact: true }).evaluate((s) => s.selectedOptions[0]?.textContent ?? ''), 'Scripted agent', 'the card names the Scripted agent');
  await assert.visible(card.getByTestId('agent-chosen'), 'under the one picker, what matters about the agent picked');
  await shot('agent-card');

  await step();
  await card.getByLabel('Agent', { exact: true }).selectOption('codex');
  await assert.visible(card.getByTestId('agent-chosen').getByText(/not installed|Needs/i).first(), 'Codex: not installed on this Mac');
  await say('Under the picker: Codex is not installed');
  await shot('missing');

  await step();
  await card.getByLabel('Agent', { exact: true }).selectOption('fake');
  // The scripted agent takes no model: no unlabelled box beside the picker. Save shows only once something differs.
  assert.equal(await card.getByRole('button', { name: 'Save' }).count(), 0, 'nothing changed: no Save to press');
  assert.equal(await card.getByLabel('Model').count(), 0, 'the scripted agent takes no model: no model field');

  await step();
  await card.getByLabel('Agent', { exact: true }).selectOption({ value: ' t3' });
  // T3 Code takes a model: a quiet field with its visible label.
  await assert.visible(card.locator('label').getByText('Model', { exact: true }), 'the model field is labelled Model');
  assert.equal(await card.getByLabel('Model').getAttribute('placeholder'), 'Default', 'empty: the default model');
  await card.getByLabel('Model').fill('gpt-x');

  await step();
  await card.getByRole('button', { name: 'Save' }).click();
  await assert.visible(card.getByRole('status').getByText('Saved.', { exact: true }), 'Saved');

  await step();
  await assert.visible(card.getByTestId('agent-sandbox').getByText(/^Tests run in a sandbox\.$/), 'where tests run, in one plain line');
  assert.equal(await card.getByText(/sandbox-exec/).count(), 0, 'no engine words');
  await say('Trials run on a copy of your skills, in a sandbox, on a small test repository.');
  await shot('sandbox');
});
