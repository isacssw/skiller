import { fixture, reseedDemo } from './demo-home.mjs';
import { exactly, flow, nav } from './lib.mjs';

export const useCase = {
  id: '18',
  title: 'Read a workflow\'s score over time',
  who: 'A developer who has run the bug-fix eval several times over a week.',
  goal: 'See whether the workflow is getting better, inspect one run, disagree with a grade, and turn a failure into a new task.',
  preconditions: 'The sample home with nine past runs: six of bug-fix (suite v1 then v2, one partial, one with a missing grade), two of grill-me (one failed, one errored) and one of tdd.',
  steps: [
    'Open the Overview: the evals answers, Needs you and the Workflows strip.',
    'Click bug-fix in the Workflows strip: the score over time.',
    'Click Expand, then switch to Table.',
    'Back on Chart, click run #2\'s point: the run inspector.',
    'Click run #6\'s point, then open the transcript of a failed trial.',
    'Disagree with the root-cause grade, add a note and Save.',
    'Click Add failure as task.',
    'Open Skills: the Eval column and its filter.',
  ],
  expected: [
    'Two plots on one date axis: Trials passed and Rubric; a gap where the suite changed to v2, a tick where tdd changed, and a hollow point for the partial run.',
    'The table gives exact counts per run with a verdict (pass, fail, incomplete, partial).',
    'The inspector compares a run with the previous one of the same kind, names the tasks that flipped, and marks changed skills on the map.',
    'Your disagreement is kept beside the grade (the grade itself is not changed). A failure becomes a task in a new draft version.',
    'Skills shows each skill\'s eval evidence: pass, fail, stale or a muted dash for untested.',
  ],
  checks: [
    'An errored run says "errored · not a failure" and is never counted as a fail.',
    'A partial run never counts as a pass.',
    'Back to current leaves the run view.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); fixture.makeScoreHistory(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const completion = page.getByRole('region', { name: 'Trials passed' });
  const inspector = page.getByRole('complementary', { name: 'Run inspector' });

  await step();
  const needs = page.getByRole('region', { name: 'Needs you' }).getByTestId('need-row');
  await assert.visible(needs.getByTestId('need-text').getByText('run #8 errored · not a failure'), 'Needs you: the errored run is not a failure', 30000);
  const strip = page.getByTestId('workflow-row');
  await assert.visible(strip.getByTestId('workflow-completion').getByText(exactly('passed 7/9')), 'the strip: bug-fix passed 7/9');
  await shot('overview');

  await step();
  await strip.getByRole('button', { name: 'bug-fix', exact: true }).click();
  await assert.visible(completion.getByTestId('score-completion').getByText(exactly('7/9')), 'Trials passed: 7/9');
  await assert.visible(completion.locator('[data-gap="suite v2"]'), 'a gap where the suite changed');
  await assert.visible(completion.locator('[data-tick="tdd"]'), 'a tick where tdd changed');
  await shot('score-strip');

  await step();
  await page.getByRole('button', { name: 'Expand' }).click();
  await assert.visible(completion.getByText('#3'), 'Expand labels each run');
  await shot('expanded');
  await page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Table' }).click();
  const table = page.getByRole('table', { name: 'Score table' });
  assert.equal(await table.locator('tbody tr').count(), 6, 'six runs in the table');
  await assert.visible(table.locator('[data-row-run="4"] td').last().getByText(/^incomplete$/i), 'run #4: incomplete (a grade missing)');
  await assert.visible(table.locator('[data-row-run="5"] td').last().getByText(/^partial$/i), 'run #5: partial');
  await shot('table');
  await page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Chart' }).click();

  await step();
  await page.locator('[data-point="completion-2"]').click();
  await assert.visible(inspector.getByTestId('inspector-headline').getByText(exactly('7/9 passed · rubric 78')), 'run #2: 7/9 passed · rubric 78');
  await assert.visible(inspector.getByText('vs run #1 (same cohort)'), 'compared with run #1');
  await assert.visible(page.getByTestId('viewing-run').getByText('Viewing run #2'), 'the map shows run #2\'s revisions');
  await shot('inspector');

  await step();
  await page.locator('[data-point="completion-6"]').click();
  await inspector.getByRole('button', { name: 'Open transcript of review-edge-case trial 1: fail' }).click();
  await assert.visible(page.getByRole('heading', { name: /^Run #6 · bug-fix v2$/ }), 'run #6 opens on that trial');

  await step();
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  const grade = transcript.locator('[data-grade="root-cause"]');
  await grade.getByRole('button', { name: 'Disagree' }).click();
  await grade.getByLabel('Note on Root cause and a minimal diff').fill('The diff names the root cause; 1 is too low.');
  await grade.getByRole('button', { name: 'Save' }).click();
  await assert.visible(grade.getByTestId('grade-review').getByText('YOU DISAGREE'), 'your disagreement is kept');
  await assert.visible(grade.getByText('Root cause and a minimal diff: 1 / 4'), 'beside the unchanged grade');
  await shot('disagree');

  await step();
  await transcript.getByRole('button', { name: 'Add failure as task' }).click();
  await assert.visible(page.getByTestId('suite-grown').getByText(/^Added review-edge-case-run-6-1 to v3, a draft/), 'the failure becomes a task in a v3 draft');
  await shot('suite-grown');

  await step();
  await nav(page, 'Skills').click();
  const skills = page.getByRole('table', { name: 'Skills' });
  const evidence = (name) => skills.getByRole('row', { name: new RegExp(`^${name}\\b`) }).getByTestId('evidence-cell');
  await assert.visible(evidence('grill-me').getByText(exactly('fail')), 'grill-me: fail');
  await assert.visible(evidence('tdd').getByText('Multiple suites (2)'), 'tdd: covered by two suites');
  await page.getByLabel('Eval', { exact: true }).selectOption('fail');
  assert.equal(await skills.locator('tbody tr').count(), 1, 'the Eval filter shows the failing skill');
  await shot('skills-evidence');
  await say('Saving a change to a tested skill marks its evidence stale, with a Re-run button.');
});
