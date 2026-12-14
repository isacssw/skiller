// Tests and a result (the eval rework) on the fixture home seeded with nine runs whose outcomes are known
// (makeScoreHistory in tests/fixture-home.ts): the Tests place lists every run across skills with spend, no run numbers
// or versions as names; a result opens full width as tasks done and "vs last run"; a change of tasks is a new baseline;
// the score over time sits on the result and moves between runs; a transcript is read-only; Fix it opens the skill.
// The scripted agent only; nothing leaves loopback.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);

export default async ({ page, assert, shot, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes runs to the scratch home');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir)) throw new Error(`refusing to seed ${home}`);
  const history = makeScoreHistory(home);
  const runId = (n) => history.runs[n - 1].id;
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: 'Rescan' }).click();

  // --- Tests: every run across skills, newest first, with spend.
  await nav('Tests').click();
  await assert.visible(page.getByRole('heading', { name: 'Tests', level: 1 }), 'Tests is a place in the sidebar');
  await assert.visible(page.getByTestId('tests-summary').getByText('$2.70 spent on 9 runs'), 'the summary sums what the runs spent');
  const historyTable = page.getByRole('region', { name: 'History' });
  assert.equal(await historyTable.locator('tbody tr').count(), 9, 'nine runs in the history');
  const row = (n) => historyTable.locator(`[data-history="job:${runId(n)}"]`);
  await assert.visible(row(6).getByText('bald-mode', { exact: true }), 'run 6 is named by its skill');
  await assert.visible(row(6).getByTestId('history-result').getByText('2/3 done', { exact: true }), 'with tasks done, the phrase its result uses');
  await assert.visible(row(5).getByTestId('history-result').getByText(/^Stopped · 4 of 9 tries ran$/), 'a stopped run says how much ran, never a pass');
  await assert.visible(row(8).getByTestId('history-result').getByText('Errored'), 'an errored run says so');
  await assert.hidden(historyTable.getByText(/Run #\d|\bv\d\b/), 'no run number or version names anything');
  await shot('tests-place');

  // --- One result, full width: tasks done, vs last run, each task and its tries.
  await row(6).getByRole('button', { name: 'bald-mode' }).click();
  const result = page.getByRole('region', { name: 'Test result' });
  await assert.visible(page.getByRole('heading', { name: 'bald-mode', level: 1 }), 'the result is named by its skill');
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'two of three tasks done');
  const vs = result.getByTestId('result-vs');
  await assert.visible(vs.getByText('vs last run ▼ −1'), 'one task fewer than the last comparable run');
  assert.equal(await vs.getAttribute('data-move'), '▼', 'a fall is marked ▼');
  await vs.getByRole('button', { name: 'Against the last run' }).focus();
  await assert.visible(page.getByTestId('result-vs-tip').getByText('review-edge-case: no longer done'), 'the tip names the task that changed');
  await page.keyboard.press('Escape');
  assert.equal(await result.locator('[data-task]').first().getAttribute('data-task'), 'review-edge-case', 'tasks not done come first');
  await assert.visible(result.locator('[data-task="review-edge-case"]').getByTestId('task-why').getByText(/^Hidden tests fail: 1 pass, 1 fail$/), 'a task not done says why in a line');
  assert.equal(await result.locator('[data-task="off-by-one"]').getAttribute('data-done'), 'true', 'a task whose tries passed is done');
  await assert.hidden(result.getByText(/Run #\d|\bv\d\b|rubric|Approve|threshold/i), 'no run numbers, versions, rubric or threshold controls');
  await shot('result-run-6');

  // --- Score over time on the result: six scored runs, run 5 stopped early, a new baseline where the tasks changed.
  const score = page.getByRole('region', { name: 'Score over time' });
  assert.equal(await score.locator('[data-point]').count(), 6, 'six runs over time; the errored one is left out');
  assert.equal(await score.locator(`[data-point="${runId(6)}"]`).getAttribute('aria-current'), 'true', 'the result on screen is marked');
  assert.equal(await score.locator(`[data-point="${runId(5)}"]`).getAttribute('data-hollow'), 'true', 'the run that stopped early is hollow');
  await assert.visible(score.getByTestId('score-baseline'), 'a new baseline where the tasks changed');
  await score.locator(`[data-point="${runId(4)}"]`).click();
  await assert.visible(result.getByTestId('result-done').getByText('3/3 done'), 'run 4 opens: three of three done');
  await assert.visible(result.getByTestId('result-vs').getByText('tasks changed: new baseline'), 'before / after across a change of tasks: a new baseline, not a fall');
  await shot('result-run-4-baseline');
  await page.getByRole('region', { name: 'Score over time' }).locator(`[data-point="${runId(2)}"]`).click();
  await assert.visible(result.getByTestId('result-vs').getByText('vs last run ▲ +1'), 'run 2 did one task more than run 1');

  // --- A transcript, read-only: no grade review, no growing the suite.
  await page.getByRole('region', { name: 'Score over time' }).locator(`[data-point="${runId(6)}"]`).click();
  await result.locator('[data-task="review-edge-case"]').getByRole('button', { name: 'Answer the reviewer\'s edge-case comment', exact: true }).click();
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  await assert.visible(transcript.getByRole('heading', { name: "Answer the reviewer's edge-case comment · Try 1", exact: true }), 'a task opens its first failed try');
  await assert.visible(transcript.locator('[data-grade="root-cause"]').getByText('Root cause and a minimal diff 1/4', { exact: true }), 'the judge\'s grade and why');
  for (const name of ['Disagree', 'Add failure as task', 'Mark as fair test']) await assert.hidden(transcript.getByRole('button', { name }), `no ${name}`);
  await shot('transcript');
  await transcript.getByRole('button', { name: 'Close transcript' }).click();

  // --- Fix it hands the run to the skill's Test tab.
  await page.getByRole('button', { name: 'Fix it' }).click();
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }), 'Fix it opens bald-mode on its Test tab');
  await shot('fix-it');
};
