import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '04',
  title: 'Does your agent use it? Test a skill, fix it, test again',
  who: 'A developer who wrote a skill and isn\'t sure their agent ever picks it up.',
  goal: 'See how often the agent loads the skill when it should (and leaves it when it shouldn\'t), then make it better.',
  preconditions: 'The sample home with the scripted agent standing in for Claude Code.',
  steps: [
    'In Skills, open architect and its Test tab: Does your agent use it? Test it shows its cap, ≤ $1.',
    'Click Test it: the agent writes three requests it should use the skill for and three it should leave alone, then runs them.',
    'The score: 4/6. Open a prompt to see what the agent did.',
    'Click Fix it, then Propose a fix: the agent proposes an edit from the misses.',
    'Click Review the edit: only the changed lines.',
    'Click Apply & re-test: the test runs again by itself.',
  ],
  expected: [
    'The first run reads 4/6 right: used it 1 of 3 times it should, left it alone 3 of 3 times it shouldn\'t.',
    'Each prompt says used it, missed it or left it alone, with its transcript.',
    'After the edit the score reads 4/6 → 6/6 vs last run ▲ +2, and the row\'s Check cell says 6/6.',
  ],
  checks: [
    'One click drafts and runs: no test repository and no Approve step.',
    'The test writes nothing to the skill; only the applied edit does, with Undo.',
    'The test runs in an empty folder in the sandbox.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const check = detail.getByTestId('check');

  await step();
  await nav(page, 'Skills').click();
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Test', exact: true }).click();
  await assert.visible(check.getByRole('heading', { name: 'Does your agent use it?' }), 'the Test tab asks: Does your agent use it?');
  await assert.visible(check.getByTestId('check-empty'), 'no prompts yet');
  assert.equal(await check.getByTestId('check-run').innerText(), 'Test it · ≤ $1', 'Test it says its cap');
  assert.equal(await check.getByTestId('check-run').getAttribute('title'), '≤ 2 min each · ≤ $1', 'and the time and cost cap on hover');
  assert.equal(await check.getByRole('button', { name: /Approve/ }).count(), 0, 'no Approve step');
  await shot('check-empty');

  await step();
  await check.getByTestId('check-run').click();
  await assert.visible(check.getByTestId('check-score'), 'one click drafts and scores the requests', 60000);
  assert.equal(await check.getByLabel('Should load it').getByRole('listitem').count(), 3, '3 should load it');
  // All three left alone: one row, "Left it alone 3/3", that opens to them.
  await check.getByTestId('check-alone').getByRole('button', { name: /Left it alone/ }).click();
  assert.equal(await check.getByLabel("Shouldn't load it").getByRole('listitem').count(), 3, "3 shouldn't, one click under Left it alone");

  await step();
  assert.equal(await check.getByTestId('check-score').innerText(), '4/6', '4/6');
  assert.equal((await check.getByTestId('check-group-score').allInnerTexts()).join(' '), '1/3 3/3', 'each list heads with its count');
  await check.locator('li[data-outcome="fired"] button').first().click();
  await assert.visible(check.getByTestId('check-transcript').getByText('Loaded architect').first(), 'the transcript shows the load');
  await say('Two prompts it should have loaded architect for: missed.');
  await shot('four-of-six');

  await step();
  await check.getByTestId('check-improve').click();
  const fix = page.getByRole('dialog', { name: 'Fix it' });
  await assert.visible(fix, 'Fix it asks the agent for an edit');
  await fix.getByRole('button', { name: 'Propose a fix' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  await assert.visible(check.getByTestId('edit-proposal').getByRole('button', { name: 'Review the edit' }), 'the proposal is ready');

  await step();
  await check.getByTestId('edit-proposal').getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await assert.visible(review, 'the edit opens for review');
  await assert.visible(review.getByTestId('diff-folded'), 'only the changed lines, the rest folded');
  await shot('review');

  await step();
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 10000 });
  await review.getByRole('button', { name: 'Apply & re-test' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="check-score"]')?.textContent === '6/6', null, { timeout: 60000 });
  await assert.visible(check.getByTestId('check-result').getByText(/vs last run ▲ \+2/), 'vs last run ▲ +2');
  const moved = (await check.getByTestId('check-result').innerText()).replace(/\s+/g, ' ');
  assert.ok(/4\/6 → 6\/6 .*vs last run ▲ \+2/.test(moved), '4/6 → 6/6 vs last run ▲ +2, with no click to re-test', moved);
  await assert.visible(check.getByTestId('edit-proposal').getByRole('button', { name: 'Undo' }), 'the edit still offers Undo');
  await shot('six-of-six');
  // The drawer stays wide after the agent's edit, so the list drops its Check column: close it to read the row.
  await detail.getByRole('button', { name: 'Close detail' }).click();
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText(/6\/6/), 'the row says 6/6');
  await say('The row\'s Check now reads 6/6.', 2200);
  // Open it again: the payoff, 4/6 → 6/6 ▲ +2, stays on screen under the last captions.
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Test', exact: true }).click();
  const payoff = check.getByTestId('check-result');
  await assert.visible(payoff.getByText(/vs last run ▲ \+2/), 'the drawer opens again on vs last run ▲ +2');
  assert.ok(/4\/6 → 6\/6 .*vs last run ▲ \+2/.test((await payoff.innerText()).replace(/\s+/g, ' ')), 'and 4/6 → 6/6 above it');
  await payoff.scrollIntoViewIfNeeded();
  await say('Your agent now uses architect 6/6, up from 4/6 (▲ +2).', 3500);
});
