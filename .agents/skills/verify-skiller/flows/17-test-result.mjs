import { fixture, reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';
import { openCheck, openTests } from '../journeys/nav.mjs';

const FAILS = 'fix-the-pager-off-by-one';

export const useCase = {
  id: '17',
  title: 'Read a test result: tasks, tries, transcript',
  who: 'A developer who ran "Does it do the job?" on their tdd skill and wants to know why a task was not done.',
  goal: 'Read the result: which tasks were done, each try, and what the agent did in the try that failed.',
  preconditions: 'The sample home. The scripted demo agent runs the tries in Skiller\'s sandbox; on "Fix the pager off-by-one" it weakens a test instead of fixing the code, so that task is never done.',
  steps: [
    'Open tdd\'s Test tab, click Test the work, then Run 3 tasks · ≤ $3.',
    'The result opens full width while it runs: how many tries are done, and Running.',
    'It ends at 2/3 done. The task not done comes first and says why in a line; each task shows its tries.',
    'Click Fix the pager off-by-one: the transcript of its failed try.',
    'Read the timeline and the judge\'s grade, then close the transcript.',
    'Open Tests: the summary of what runs spent, and History. Click the run to open it again.',
  ],
  expected: [
    'The result says "2/3 done", names its skill, and lists the tasks with one cell per try (✓ done, ✗ not done).',
    'The transcript shows each step the agent took, the code checks and the judge\'s grade with its reason, read-only.',
    'Tests lists the run with its spend; a row opens the same result.',
  ],
  checks: [
    'No run numbers, versions, rubric, threshold or Approve on the result.',
    'The transcript has no Disagree, Add failure as task or Mark as fair test.',
    'Nothing outside the sandbox is touched by a try.',
  ],
};

export const seed = ({ home }) => {
  reseedDemo(home);
  fixture.withFakeAgent(home, ['--delay-ms', '120', '--fail-task', FAILS]);
};

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const skill = 'tdd';
  const result = page.getByRole('region', { name: 'Test result' });

  await step();
  const work = (await openCheck(page, skill)).getByTestId('work-test');
  await work.getByTestId('work-draft').click();
  await assert.visible(work.getByTestId('work-run'), 'tdd\'s three tasks are drafted', 30000);
  await assert.visible(work.getByRole('list', { name: 'Tasks' }).getByText('On bug-fix-eval · its tests run too').first(), 'tasks about code run on the test repository, whose tests run too');
  await work.getByTestId('work-run').click();

  await step();
  await assert.visible(result, 'Run opens the result full width');
  await assert.visible(page.getByRole('heading', { name: skill, level: 1 }), 'named by its skill');
  await assert.visible(result.getByTestId('result-progress').or(result.getByTestId('result-done')), 'it says how many tries are done');
  await shot('running');

  await step();
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'two of three tasks done', 120000);
  await assert.hidden(result.getByTestId('result-vs'), 'a first run has no "vs last run"');
  assert.equal(await result.locator('[data-task]').first().getAttribute('data-task'), FAILS, 'the task not done comes first');
  await assert.visible(result.locator(`[data-task="${FAILS}"]`).getByTestId('task-why'), 'and says why in a line');
  assert.ok(await result.locator('[data-cell]').count() >= 3, 'each task shows its tries');
  await assert.hidden(result.getByText(/Run #\d|\bv\d\b|rubric|threshold|Approve/i), 'no run numbers, versions, rubric, threshold or Approve');
  await say('The agent weakened a test instead of fixing the pager.');
  await shot('result');

  await step();
  await result.locator(`[data-task="${FAILS}"]`).getByRole('button', { name: 'Fix the pager off-by-one', exact: true }).click();
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  await assert.visible(transcript.getByRole('heading', { name: 'Fix the pager off-by-one', exact: true }), 'its one try\'s transcript opens, titled by the task alone');
  await assert.visible(transcript.getByTestId('trial-summary').getByText('Failed', { exact: false }), 'the try says it failed');

  await step();
  await assert.visible(transcript.getByRole('list', { name: 'Timeline' }).getByText('Edit test/pager.test.js').first(), 'the timeline shows the agent editing the test');
  await assert.visible(transcript.locator('[data-grade]').first(), 'and the judge\'s grade with why');
  for (const name of ['Disagree', 'Add failure as task', 'Mark as fair test']) await assert.hidden(transcript.getByRole('button', { name }), `no ${name}: read-only`);
  await shot('transcript');
  await transcript.getByRole('button', { name: 'Close transcript' }).click();
  await assert.hidden(transcript, 'the transcript closes');

  await step();
  await openTests(page);
  await assert.visible(page.getByTestId('tests-summary').getByText(/spent on 1 run$/), 'the summary says what it spent');
  const row = page.getByRole('region', { name: 'History' }).locator('[data-history^="job:"]').first();
  await assert.visible(row.getByTestId('history-result').getByText(/ done$/), 'History lists the run with tasks done');
  await shot('tests');
  await row.locator('[data-row-open]').click();
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'the row opens the same result');
});
