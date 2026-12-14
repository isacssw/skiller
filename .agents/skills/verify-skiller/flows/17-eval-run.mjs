import { fixture, reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';
import { openDeepChecks } from '../journeys/nav.mjs';

export const useCase = {
  id: '17',
  title: 'Run a deep check and read a trial\'s transcript',
  who: 'A developer with an approved deep check for their tdd skill.',
  goal: 'Run it, watch the trials, read what the agent did in one trial, and stop a run early without losing what finished.',
  preconditions: 'The sample home with deep check history: an approved suite for tdd (1 task × 3 trials). The scripted demo agent runs the trials inside Skiller\'s sandbox.',
  steps: [
    'From tdd\'s Check tab, open its suite, then All deep checks in the bar at the top: the deep checks and the runs so far.',
    'Open the tdd suite and click Run one trial.',
    'Watch the run: the verdict, the counts and the task × trial grid.',
    'Click the trial\'s ✓ to open its transcript.',
    'Read the timeline: setup, skills loaded, the PR, code checks and grades.',
    'Back on the suite, click Run all 3 trials, then Cancel (keep finished trials) once a trial finishes.',
  ],
  expected: [
    'A run opens at once and fills its grid: ✓ pass, ✗ fail, … running, ○ queued.',
    'The transcript shows each step the agent took, the code checks with details, and each grade with its reason.',
    'Cancel leaves an interrupted, partial run that keeps its finished trials and never counts as a pass.',
  ],
  checks: [
    'The run names the suite version, the agent and the sandbox it ran in (What ran).',
    'The list of deep checks shows the new runs.',
    'Nothing outside the sandbox is touched by a trial.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); fixture.makeScoreHistory(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const status = page.getByTestId('run-status');

  await step();
  await openDeepChecks(page, 'tdd');
  const suites = page.getByRole('region', { name: 'Your deep checks' });
  await assert.visible(suites.locator('[data-suite="skill-tdd"]'), 'the tdd suite is listed', 30000);
  await assert.visible(page.getByRole('region', { name: 'Runs' }), 'and the runs so far');
  await shot('evals');

  await step();
  await suites.locator('[data-suite="skill-tdd"]').getByRole('button').first().click();
  await assert.visible(page.getByTestId('studio-summary').getByText(/approved/), 'the approved suite opens');
  await page.getByRole('button', { name: 'Run one trial' }).click();

  await step();
  await assert.visible(page.getByRole('heading', { name: /^Run #10 · tdd v1$/ }), 'run #10 opens', 20000);
  await assert.visible(status.getByText(/^(Pass|Fail|Smoke test|No verdict)$/), 'the trial finishes with a verdict', 120000);
  await shot('run-done');

  await step();
  await page.locator('[data-cell="red-first--1"]').click();
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  await assert.visible(transcript.getByTestId('trial-summary'), 'the transcript opens');

  await step();
  const timeline = transcript.getByRole('list', { name: 'Timeline' });
  await assert.visible(timeline.locator('[data-event="skill"]').first(), 'the skills it loaded');
  await assert.visible(timeline.locator('[data-event="check"]').first(), 'the code checks');
  await assert.visible(timeline.locator('[data-event="grade"]').first(), 'and the grades');
  await shot('transcript');
  await say('Each grade has its reason.');

  await step();
  await page.getByRole('button', { name: 'Open suite' }).click();
  await page.getByRole('button', { name: /^Run all 3 trials$/ }).click();
  await assert.visible(page.getByRole('heading', { name: /^Run #11 · tdd v1$/ }), 'run #11 opens', 20000);
  await page.waitForFunction(() => document.querySelectorAll('[data-outcome="pass"], [data-outcome="fail"]').length >= 1, null, { timeout: 120000 });
  await shot('run-going');
  await page.getByRole('button', { name: 'Cancel (keep finished trials)' }).click();
  await assert.visible(status.getByText('Interrupted · partial'), 'cancelled: interrupted, partial', 60000);
  await assert.visible(page.getByTestId('run-note').getByText(/Kept as a partial run, which never counts as a pass\./), 'it says the partial run never counts as a pass');
  await say('Cancelled. Finished trials are kept; a partial run never counts as a pass.');
  await shot('cancelled');
});
