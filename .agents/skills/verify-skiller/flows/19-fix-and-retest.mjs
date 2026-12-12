import { fixture, reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';
import { openCheck } from '../journeys/nav.mjs';

const FAILS = 'fix-the-pager-off-by-one';

export const useCase = {
  id: '19',
  title: 'Fix it from a failed task, apply, and test again',
  who: 'A developer whose tdd skill left a task not done, who wants the agent to fix the skill and see if that helped.',
  goal: 'Go from a failed task to an applied edit, then test again: the quick test re-runs by itself, the work test asks first.',
  preconditions: 'The sample home. The scripted demo agent weakens a test on "Fix the pager off-by-one", so that task fails; it also proposes the edit.',
  steps: [
    'On tdd\'s Test tab, Test the work and Run 3 tasks: the result opens at 2/3 done.',
    'Click Fix it on the result: tdd opens on its Test tab with Fix it, which reads the run\'s failed tries.',
    'Click Propose a fix and wait for the proposal; it links back to the result.',
    'Click Review the edit: only the changed lines.',
    'Click Apply & re-test: the edit lands and "Does your agent use it?" runs again by itself.',
    'Does it do the job? does not re-run by itself: it says Edited since. Run again, and waits for Run 3 tasks.',
    'Click Run 3 tasks: the new result says what changed since the last run, and vs last run.',
  ],
  expected: [
    'Fix it works from the failed tries: the agent proposes an edit; nothing changes until Apply.',
    'Apply writes the edit (with Undo) and re-tests the quick test at once, at no extra click.',
    'The work test, which costs more, runs again only when you click Run; its result names tdd as changed since last run.',
  ],
  checks: [
    'Fix it shows only on a result with failed tries.',
    'The proposal\'s link leads back to the run it came from.',
    'The new result reads "vs last run", with no run numbers.',
  ],
};

export const seed = ({ home }) => {
  reseedDemo(home);
  fixture.withFakeAgent(home, ['--delay-ms', '120', '--fail-task', FAILS]);
};

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const skill = 'tdd';
  const result = page.getByRole('region', { name: 'Test result' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });

  await step();
  let work = (await openCheck(page, skill)).getByTestId('work-test');
  await work.getByTestId('work-draft').click();
  await assert.visible(work.getByTestId('work-run'), 'three tasks drafted', 30000);
  await assert.hidden(work.getByTestId('work-fix'), 'no Fix it before a result with failed tries');
  await work.getByTestId('work-run').click();
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), '2/3 done: one task failed', 120000);
  await shot('failed-task');

  await step();
  await page.getByRole('button', { name: 'Fix it', exact: true }).click();
  await assert.visible(detail.getByRole('heading', { name: skill, exact: true }), 'Fix it opens tdd');
  assert.equal(await detail.getByRole('tab', { name: 'Test', exact: true }).getAttribute('aria-selected'), 'true', 'on its Test tab');
  const fix = page.getByRole('dialog', { name: 'Fix it' });
  await assert.visible(fix.getByText(/the run's failed trials/), 'Fix it reads the run\'s failed tries');
  await shot('fix-it');

  await step();
  await fix.getByRole('button', { name: 'Propose a fix' }).click();
  const proposal = detail.getByTestId('edit-proposal');
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  await assert.visible(proposal.getByTestId('proposal-run'), 'the proposal links back to the result');

  await step();
  await proposal.getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await assert.visible(review.getByTestId('diff-folded'), 'only the changed lines');
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 30000 });
  await shot('review');

  await step();
  await review.getByRole('button', { name: 'Apply & re-test' }).click();
  await assert.hidden(review, 'applied: the review closes');
  await assert.visible(proposal.getByRole('button', { name: 'Undo' }), 'the edit offers Undo');
  const check = detail.getByTestId('check');
  await assert.visible(check.getByTestId('check-score'), 'Does your agent use it? re-tests by itself: a score', 90000);
  await say(`Quick test re-ran by itself: ${(await check.getByTestId('check-score').innerText()).trim()}.`);
  await shot('quick-retested');

  await step();
  work = detail.getByTestId('work-test');
  await work.scrollIntoViewIfNeeded();
  await assert.visible(work.getByTestId('work-edited').getByText(/Edited since\. Run again/), 'the work test says the skill changed: run again');
  await assert.visible(work.getByTestId('work-run').getByText('Run 3 tasks · ≤ $3'), 'and waits for Run, with its cap');
  await shot('asks-first');

  await step();
  await work.getByTestId('work-run').click();
  await assert.visible(result.getByTestId('result-done'), 'the new run ends', 120000);
  await assert.visible(result.getByTestId('run-changed').getByText(`Changed since last run: ${skill}`), 'it names tdd as changed since the last run');
  await assert.visible(result.getByTestId('result-vs').getByText(/vs last run/), 'and reads vs last run');
  await assert.hidden(result.getByText(/Run #\d/), 'no run numbers');
  await say(`After the fix: ${(await result.getByTestId('result-done').innerText()).trim()}.`);
  await shot('after');
});
