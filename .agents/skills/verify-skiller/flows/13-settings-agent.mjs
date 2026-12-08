import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '13',
  title: 'Choose the agent that drafts evals and runs trials',
  who: 'A developer setting up evals for the first time.',
  goal: 'See which agent Skiller uses for drafting, trials and grading, which agents are installed, and what the sandbox covers.',
  preconditions: 'The sample home. Skiller is set to the scripted demo agent ("Scripted agent"), so nothing real runs; no other agent is installed in the sandbox.',
  steps: [
    'Open Settings › Agent.',
    'Read the Built-in agent card: who drafts evals and runs trials, the backend, and the agents on this Mac.',
    'Pick Codex in the Agent list: it is marked not installed, with what is missing beside it.',
    'Pick Scripted agent again and set the model field.',
    'Click Save.',
    'Open the Sandbox section and read what it covers.',
  ],
  expected: [
    'The card names the agent in use and lists each agent with installed or what is missing.',
    'An agent that is not installed is marked "not installed", and its row says which command it needs, with no hover.',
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
  await assert.visible(card.getByTestId('agent-setting').getByText(/Scripted agent/).first(), 'the card names the Scripted agent', 20000);
  await assert.visible(card.getByRole('list', { name: 'Agents on this Mac' }), 'it lists the agents on this Mac');
  await shot('agent-card');

  await step();
  await card.getByLabel('Agent', { exact: true }).selectOption('codex');
  const codex = card.getByRole('list', { name: 'Agents on this Mac' }).getByRole('listitem').filter({ hasText: 'Codex' });
  await assert.visible(codex.getByText('not installed'), 'Codex: not installed on this Mac');
  const reason = codex.getByTestId('agent-missing');
  await assert.visible(reason, 'and its row says what is missing, with no hover');
  const why = (await reason.innerText().catch(() => '')).trim();
  assert.ok(/Install|needs|can't find/i.test(why), `the reason is in words: "${why}"`);
  await say(`Codex's row says: ${why}`);
  await shot('missing');

  await step();
  await card.getByLabel('Agent', { exact: true }).selectOption('fake');
  await card.getByLabel('Model').fill('scripted');

  await step();
  await card.getByRole('button', { name: 'Save' }).click();
  await assert.visible(card.getByRole('status').getByText('Saved. The next session uses it.'), 'Saved; the next session uses it');

  await step();
  await card.getByRole('group', { name: 'Sandbox' }).locator('summary').click();
  await assert.visible(card.getByRole('group', { name: 'Sandbox' }).getByText(/sandbox-exec/).first(), 'the sandbox section names sandbox-exec');
  await say('Trials run on a copy of your skills, in a sandbox, on a small test repository.');
  await shot('sandbox');
});
