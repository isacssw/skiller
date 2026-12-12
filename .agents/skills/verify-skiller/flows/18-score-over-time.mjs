import { fixture, reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '18',
  title: 'Score over time and vs last run',
  who: 'A developer who has tested bald-mode\'s work several times over a week.',
  goal: 'See whether it is getting better: the latest result against the last run, and the score over time.',
  preconditions: 'The sample home with nine past runs: six of bald-mode (one stopped early, a change of tasks before the fourth), two of grill-me (one errored) and one of tdd.',
  steps: [
    'Open Tests: the summary of what the runs spent, and History, newest first.',
    'Click bald-mode\'s latest run: 2/3 done · vs last run ▼ −1.',
    'Hover the ▼: the tip names the task that is no longer done.',
    'Read the score over time: one point per run, the stopped run hollow, a new baseline where the tasks changed.',
    'Click the fourth run\'s point: 3/3 done, and "tasks changed: new baseline" instead of a fall.',
    'Click the second run\'s point: vs last run ▲ +1.',
  ],
  expected: [
    'Tests reads "$2.70 spent on 9 runs"; each row names its skill and how many tries passed.',
    '"vs last run" compares with the last comparable run: ▲ for more tasks done, ▼ for fewer.',
    'A change of tasks starts a new baseline instead of counting as a fall; a stopped run never counts as a pass.',
  ],
  checks: [
    'An errored run says Errored and is left off the score over time.',
    'No run numbers or versions name anything.',
    'The point on screen is marked.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); fixture.makeScoreHistory(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const history = page.getByRole('region', { name: 'History' });
  const result = page.getByRole('region', { name: 'Test result' });
  const score = page.getByRole('region', { name: 'Score over time' });
  const vs = result.getByTestId('result-vs');

  await step();
  await nav(page, 'Tests').click();
  await assert.visible(page.getByRole('heading', { name: 'Tests', level: 1 }), 'Tests opens', 30000);
  await assert.visible(page.getByTestId('tests-summary').getByText('$2.70 spent on 9 runs'), 'the summary: $2.70 spent on 9 runs');
  const rows = history.locator('[data-history^="job:"]');
  assert.equal(await rows.count(), 9, 'nine runs in History');
  // Newest first: run n is row 9 − n.
  const ids = (await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-history').slice(4)))).reverse();
  const row = (n) => history.locator(`[data-history="job:${ids[n - 1]}"]`);
  await assert.visible(row(6).getByTestId('history-result').getByText('7/9 tries passed'), 'bald-mode\'s latest: 7/9 tries passed');
  await assert.visible(row(5).getByTestId('history-result').getByText(/^Stopped · 4 of 9 tries ran$/), 'a stopped run says how much ran');
  await assert.visible(row(8).getByTestId('history-result').getByText('Errored'), 'an errored run says so');
  await assert.hidden(history.getByText(/Run #\d|\bv\d\b/), 'no run numbers or versions');
  await shot('tests');

  await step();
  await row(6).getByRole('button', { name: 'bald-mode' }).click();
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'bald-mode: 2/3 done');
  await assert.visible(vs.getByText('vs last run ▼ −1'), 'vs last run ▼ −1');

  await step();
  await vs.getByRole('button', { name: 'Against the last run' }).hover();
  await assert.visible(page.getByTestId('result-vs-tip').getByText('review-edge-case: no longer done'), 'the tip names the task that changed');
  await shot('vs-last-run');
  await page.mouse.move(0, 0);

  await step();
  await score.scrollIntoViewIfNeeded();
  assert.equal(await score.locator('[data-point]').count(), 6, 'six runs over time; the errored one is left out');
  assert.equal(await score.locator(`[data-point="${ids[5]}"]`).getAttribute('aria-current'), 'true', 'the result on screen is marked');
  assert.equal(await score.locator(`[data-point="${ids[4]}"]`).getAttribute('data-hollow'), 'true', 'the run that stopped early is hollow');
  await assert.visible(score.getByTestId('score-baseline'), 'a new baseline where the tasks changed');
  await shot('score-over-time');

  await step();
  await score.locator(`[data-point="${ids[3]}"]`).click();
  await assert.visible(result.getByTestId('result-done').getByText('3/3 done'), 'the fourth run: 3/3 done');
  await assert.visible(vs.getByText('tasks changed: new baseline'), 'tasks changed: a new baseline, not a fall');
  await shot('new-baseline');

  await step();
  await score.locator(`[data-point="${ids[1]}"]`).click();
  await assert.visible(vs.getByText('vs last run ▲ +1'), 'the second run did one task more than the first: ▲ +1');
  await say('bald-mode fell by one task in its latest run: review-edge-case.');
  await shot('up-one');
});
