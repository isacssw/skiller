import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '04',
  title: 'Does your agent use it? Test a skill, improve it, test again',
  who: 'A developer who wrote a skill and isn\'t sure their agent ever picks it up.',
  goal: 'See how often the agent loads the skill when it should (and leaves it when it shouldn\'t), then make it better.',
  preconditions: 'The sample home with the scripted agent standing in for Claude Code.',
  steps: [
    'Open architect and its Check tab: Does your agent use it? Click Draft 6 prompts.',
    'Three requests it should use it for, three it should leave alone. Run the test shows its limits on hover. Click it.',
    'The score: 4/6. Open a prompt to see what the agent did.',
    'Click Improve…: the agent proposes an edit from the misses. Review the edit.',
    'Approve and apply. The score is now out of date.',
    'Click Re-check.',
  ],
  expected: [
    'The first run reads 4/6 right: used it 1 of 3 times it should, left it alone 3 of 3 times it shouldn\'t.',
    'Each prompt says used it, missed it or left it alone, with its transcript.',
    'After the edit, Re-check reads 4/6 → 6/6 ▲ +2, and the row\'s Check cell says 6/6.',
  ],
  checks: [
    'No test repository and no Approve step before a run.',
    'The check writes nothing to the skill; only the approved edit does, with Undo.',
    'The check runs in an empty folder in the sandbox.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const check = detail.getByTestId('check');

  await step();
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Check' }).click();
  await assert.visible(check.getByTestId('check-empty'), 'no prompts yet');
  await shot('check-empty');
  await check.getByRole('button', { name: 'Draft 6 prompts' }).click();

  await step();
  await assert.visible(check.getByLabel('Should load it'), 'the agent drafts the prompts', 30000);
  assert.equal(await check.getByLabel('Should load it').getByRole('listitem').count(), 3, '3 should load it');
  assert.equal(await check.getByLabel("Shouldn't load it").getByRole('listitem').count(), 3, "3 shouldn't");
  await assert.visible(check.getByText('Should use it', { exact: true }), 'the lists: Should use it');
  await assert.visible(check.getByText('Should leave it alone', { exact: true }), 'and Should leave it alone');
  assert.equal(await check.getByTestId('check-run').getAttribute('title'), '≤ 2 min each · ≤ $1', 'Run the test shows its limits on hover');
  await shot('prompts');
  await check.getByTestId('check-run').click();

  await step();
  await assert.visible(check.getByTestId('check-score'), 'a score', 60000);
  assert.equal(await check.getByTestId('check-score').innerText(), '4/6', '4/6');
  assert.equal(await check.getByTestId('check-split').innerText(), "Used it 1 of 3 times it should · left it alone 3 of 3 times it shouldn't.", 'the split, in a sentence');
  await check.locator('li[data-outcome="fired"] button').first().click();
  await assert.visible(check.getByTestId('check-transcript').getByText('Loaded architect').first(), 'the transcript shows the load');
  await say('Two prompts it should have loaded architect for: missed.');
  await shot('four-of-six');

  await step();
  await check.getByTestId('check-improve').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  await check.getByTestId('edit-proposal').getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await assert.visible(review, 'the edit opens for review');
  await shot('review');

  await step();
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 10000 });
  await review.getByRole('button', { name: 'Approve and apply' }).click();
  await assert.visible(check.getByTestId('check-edited'), 'the score is out of date: Re-check');

  await step();
  await check.getByTestId('edit-proposal').getByTestId('proposal-rerun').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="check-score"]')?.textContent === '6/6', null, { timeout: 60000 });
  assert.ok(/4\/6 →\s*6\/6\s*▲ \+2/.test(await check.getByTestId('check-result').innerText()), '4/6 → 6/6 ▲ +2');
  // The drawer stays wide after the agent's edit, so the list drops its Check column: close it to read the row.
  await detail.getByRole('button', { name: 'Close detail' }).click();
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText(/6\/6/), 'the row says 6/6');
  await say('Your agent now uses architect 6/6, up from 4/6.', 3500);
  await shot('six-of-six');
});
