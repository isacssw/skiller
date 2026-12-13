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
    'Pick Scripted agent again and set the model field.',
    'Click Save.',
    'Open the Sandbox section and read what it covers.',
  ],
  expected: [
    'The card names the agent in use and lists each agent with installed or what is missing.',
    'An agent that is not installed is marked "not installed" on its row, with no hover.',
    'Save keeps the choice.',
    'The Sandbox section says trials run in macOS sandbox-exec, with no network beyond the trial\'s own ports.',
  ],
  checks: [
    'Nothing runs when you only change the setting.',
    'The model field shows the agent\'s default as a placeholder when empty.',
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
  await card.getByLabel('Model').fill('scripted');

  await step();
  await card.getByRole('button', { name: 'Save' }).click();
  await assert.visible(card.getByRole('status').getByText('Saved.', { exact: true }), 'Saved');

  await step();
  await card.getByRole('group', { name: 'Sandbox' }).locator('summary').click();
  await assert.visible(card.getByRole('group', { name: 'Sandbox' }).getByText(/sandbox-exec/).first(), 'the sandbox section names sandbox-exec');
  await say('Trials run on a copy of your skills, in a sandbox, on a small test repository.');
  await shot('sandbox');
});
