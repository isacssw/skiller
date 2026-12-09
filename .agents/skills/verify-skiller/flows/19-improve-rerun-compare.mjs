import { fixture, reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';
import { openMap } from '../journeys/nav.mjs';

export const useCase = {
  id: '19',
  title: 'Let the agent improve a skill, re-run, and compare before / after',
  who: 'A developer whose bug-fix deep check has a failing task, who wants to know if a skill edit helps.',
  goal: 'Ask the built-in agent for an edit to a skill, review and apply it, run the deep check again, and see whether it got better.',
  preconditions: 'The sample home with deep check history: bug-fix v2 last ran as run #6 (7/9). The scripted demo agent proposes the edit and runs the trials.',
  steps: [
    'In Skills, open architect, go to Content and click Ask the agent to improve….',
    'Write the goal "Say to name the boundary before changing it." and click Ask the agent.',
    'Watch the proposal: a clock, what the agent is doing, then "ready".',
    'Click Review the edit: only the changed lines, with the goal on top.',
    'Click Approve and apply.',
    'Click Run the deep check again and wait for the run to finish.',
    'Open bald-mode\'s map, pick bug-fix, and click Show metrics.',
    'Read the verdict and the metrics table.',
  ],
  expected: [
    'Nothing changes in the skill until Approve and apply; then it says "In your skills" with an Undo.',
    'Run again starts a new run of the same suite on the edited skill.',
    'Before / after compares the two runs: a headline (Better, Worse, Mixed or Same) and a row per metric with its threshold.',
  ],
  checks: [
    'The review dialog takes most of the window and wraps long lines.',
    'The proposal can be rejected instead, and Undo after applying restores the skill.',
    'Only "Dropped" lines are red.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); fixture.makeScoreHistory(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const panel = detail.getByTestId('edit-proposal');

  await step();
  await nav(page, 'Skills').click();
  await page.getByRole('table', { name: 'Skills' }).getByRole('row', { name: /^architect\b/ }).click();
  await detail.getByRole('tab', { name: 'Content' }).click();
  await detail.getByRole('button', { name: 'Ask the agent to improve…' }).click();

  await step();
  const ask = page.getByRole('dialog', { name: 'Ask the agent' });
  await ask.getByLabel('Goal').fill('Say to name the boundary before changing it.');
  await shot('ask');
  await ask.getByRole('button', { name: 'Ask the agent' }).click();

  await step();
  await assert.visible(panel, 'the proposal panel opens');
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  await assert.visible(panel.getByLabel('Files it changes').getByText('SKILL.md'), 'ready: it changes SKILL.md');
  await shot('ready');

  await step();
  await panel.getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await assert.visible(review.getByRole('heading', { name: "The agent's edit to architect" }), 'the review names the skill');
  await assert.visible(review.getByTestId('diff-folded'), 'only the changed lines, the rest folded');
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 5000 });
  await page.waitForTimeout(400);
  await shot('review');

  await step();
  await review.getByRole('button', { name: 'Approve and apply' }).click();
  await assert.visible(panel.getByTestId('state-mark').getByText('In your skills'), 'applied: In your skills', 15000);
  await assert.visible(detail.getByLabel('SKILL.md').getByText(/Say to name the boundary before changing it/).first(), 'the skill has the edit');
  await shot('applied');

  await step();
  await panel.getByTestId('proposal-applied').getByTestId('proposal-rerun').click();
  await assert.visible(page.getByRole('heading', { name: /^Run #10 · bug-fix v2$/ }), 'run #10 starts', 20000);
  await say('9 trials run in the sandbox.', 1000);
  await assert.visible(page.getByTestId('run-status').getByText(/^(Pass|Fail|Smoke test|No verdict)$/), 'run #10 finishes', 400000);
  await shot('run-done');

  await step();
  await openMap(page, 'bald-mode/playbooks/bug-fix.md');
  const toggle = page.getByRole('button', { name: /^Show metrics · #\d+ → #10$/ });
  await assert.visible(toggle, 'Before / after compares with run #10', 20000);
  await toggle.click();

  await step();
  await assert.visible(page.getByTestId('compare-verdict-head'), 'a verdict headline');
  await assert.visible(page.getByRole('table', { name: 'Before / after metrics' }), 'and the metrics');
  const headline = await page.getByTestId('compare-verdict-head').innerText();
  await say(`Verdict: ${headline.split('\n')[0]}`);
  await shot('compare');
});
