// Tests (the sidebar place) and the full-width result, driven live on the fixture home with the scripted agent:
// tdd's work test (two tasks on the bug-fix repository, one in an empty folder), where the agent weakens a test on
// "Fix the pager off-by-one" (`--fail-task`), so one task is never done. Tests starts empty; a run opens full width and
// can be cancelled while it goes, and keeps what finished; Tests lists it with its spend; the next runs say "vs last
// run", with what moved in its tip; the score over time moves between runs; a try's transcript is read-only;
// an edit to tdd between runs is named on the next result; Fix it hands the run to tdd's Test tab, whose proposal
// leads back to the run. The seeded history (makeScoreHistory) is scores.mjs. No real agent, no network beyond loopback.
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openCheck, openTests } from './nav.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const FAILS = 'fix-the-pager-off-by-one';

export const seed = async ({ home }) => {
  const { withFakeAgent } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
  // Slow enough to cancel a run while it goes; the weakened test makes one task fail every run.
  withFakeAgent(home, ['--delay-ms', '800', '--fail-task', FAILS]);
};

export default async ({ page, assert, shot, eventually, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes runs to the scratch home');
  const skill = 'tdd';
  const result = page.getByRole('region', { name: 'Test result' });
  const history = page.getByRole('region', { name: 'History' });
  const jobRows = history.locator('[data-history^="job:"]');

  // --- Tests before anything ran: says where to start, nothing else.
  await openTests(page);
  await assert.visible(page.getByRole('region', { name: 'No tests yet' }).getByText('Open a skill and pick Test: first, does your agent use it? Then, does it do the job?'), 'Tests with nothing run says where to start');
  await assert.hidden(page.getByRole('region', { name: 'History' }), 'and has no History yet');
  await shot('tests-empty');

  // --- Draft tdd's tasks in the drawer, then Run: the result opens full width while it goes; Cancel stops it.
  let work = (await openCheck(page, skill)).getByTestId('work-test');
  await work.getByTestId('work-draft').click();
  await assert.visible(work.getByTestId('work-run'), 'tdd\'s three tasks are drafted', 30000);
  await assert.visible(work.getByRole('list', { name: 'Tasks' }).getByText('On bug-fix-eval · its tests run too').first(), 'a skill about code gets tasks on the test repository, whose tests run too');
  await work.getByTestId('work-run').click();
  await assert.visible(result, 'Run opens the result full width');
  await assert.visible(result.getByTestId('result-progress'), 'while it goes, the result says how many tries are done');
  await assert.visible(result.getByTestId('result-status').getByText('Running'), 'and that it is running');
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  await assert.visible(cancel, 'Cancel is on the result while it runs');
  await shot('result-running');
  // Cancel once one try has finished, so the stopped run has something to keep.
  // The result says how far it got once, as tasks done; the tries behind it are on data-tries.
  const progress = await eventually(async () => {
    const t = await result.getByTestId('result-progress').getAttribute('data-tries').catch(() => null);
    return t === '1' || t === '2' ? `${t} of 3 tries done` : null;
  }, { timeout: 60000, every: 200 });
  if (!progress) return assert.inconclusive('the run never showed a finished try while it was still going, so Cancel could not be driven mid-run');
  await cancel.click();
  await assert.visible(result.getByTestId('result-status').getByText(/^Interrupted/), `Cancel stops the run at "${progress}": it says Interrupted, never a pass`, 30000);
  await assert.hidden(cancel, 'Cancel goes once it stopped');
  assert.equal(await result.locator('[data-task]').count(), 3, 'the stopped result still lists all three tasks');
  const kept = await result.locator('[data-cell][data-outcome="pass"], [data-cell][data-outcome="fail"]').count();
  assert.ok(kept >= 1, 'and keeps the tries that finished before Cancel', `${kept} kept`);
  await assert.visible(result.getByTestId('run-note').getByText(/^Cancelled: [12] of 3 tries finished\. Kept as a partial run, which never counts as a pass\.$/), 'a note says how much finished, kept as a partial run that never counts as a pass');
  await assert.hidden(result.getByTestId('result-vs'), 'a stopped run is not compared with the last');
  await shot('result-cancelled');

  // --- Tests lists the stopped run with its spend.
  await openTests(page);
  await assert.visible(jobRows.first().getByTestId('history-result').getByText(/^Stopped · [12] of 3 tries ran$/), 'Tests lists the cancelled run as stopped, with how much ran');
  await assert.visible(jobRows.first().getByText('Does the job'), 'as a "does the job" test');
  await assert.visible(page.getByTestId('tests-summary').getByText(/spent on 1 run$/), 'the summary says what it spent');

  // --- Run to the end, twice: the second says "vs last run", the task that moved is in its tip.
  const runToEnd = async (n) => {
    work = (await openCheck(page, skill)).getByTestId('work-test');
    await assert.visible(work.getByTestId('work-run'), `Run is on for run ${n}`);
    await work.getByTestId('work-run').click();
    await assert.visible(result.getByTestId('result-done'), `run ${n} ends with tasks done`, 120000);
  };
  await runToEnd(2);
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'two of three tasks done: the agent weakened a test on the third');
  await assert.visible(result.getByTestId('result-vs').getByText('last run stopped early: new baseline'), 'after a stopped run, this one is the new baseline');
  assert.equal(await result.locator('[data-task]').first().getAttribute('data-task'), FAILS, 'the task not done comes first');
  await assert.visible(result.locator(`[data-task="${FAILS}"]`).getByTestId('task-why'), 'and says why in a line');
  await shot('result-baseline');
  // tdd changes between runs (an edit outside Skiller): the drawer says to run again, and the next result names it.
  appendFileSync(path.join(run.dir, 'home/.agents/skills/tdd/SKILL.md'), '\nWrite the failing test before the fix.\n');
  await page.getByRole('button', { name: 'Rescan' }).click();
  work = (await openCheck(page, skill)).getByTestId('work-test');
  await assert.visible(work.getByTestId('work-edited').getByText(/^Edited since\. Run again\.?$/), 'after tdd changed, its last result says to run again');
  await runToEnd(3);
  await assert.visible(result.getByTestId('run-changed').getByText('Changed since last run: tdd'), 'the new result names the skill that changed since the last run');
  const vs = result.getByTestId('result-vs');
  await assert.visible(vs.getByText('vs last run = same'), 'the third run against the second: same');
  await vs.getByRole('button', { name: 'Against the last run' }).focus();
  await assert.visible(page.getByTestId('result-vs-tip').getByText('The same tasks were done as last run.'), 'its tip says so in words');
  await page.keyboard.press('Escape');
  await assert.hidden(result.getByText(/Run #\d|\bv\d\b|rubric|threshold|Approve/i), 'no run numbers, versions, rubric, threshold or Approve');
  await shot('result-vs-last-run');

  // --- Score over time: the three runs, the stopped one hollow, the one on screen marked; a chip opens its run.
  const score = page.getByRole('region', { name: 'Score over time' });
  await assert.visible(score, 'the result shows the score over time');
  const points = score.locator('[data-point]');
  assert.equal(await points.count(), 3, 'three runs over time');
  assert.equal(await points.first().getAttribute('data-hollow'), 'true', 'the cancelled run is hollow');
  assert.equal(await points.last().getAttribute('aria-current'), 'true', 'the result on screen is the last one, marked');
  await points.nth(1).click();
  await assert.visible(result.getByTestId('result-vs').getByText('last run stopped early: new baseline'), 'a chip opens that run: the second, the baseline');
  assert.equal(await score.locator('[data-point]').nth(1).getAttribute('aria-current'), 'true', 'and marks it');
  await score.locator('[data-point]').last().click();
  await assert.visible(result.getByTestId('result-vs').getByText('vs last run = same'), 'and back to the last');

  // --- A try's transcript: read-only, with the judge's grade and why.
  await result.locator(`[data-task="${FAILS}"]`).getByRole('button', { name: 'Fix the pager off-by-one', exact: true }).click();
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  await assert.visible(transcript.getByRole('heading', { name: 'Fix the pager off-by-one', exact: true }), 'the task opens its one try\'s transcript, titled by the task alone');
  await assert.visible(transcript.getByTestId('trial-summary').getByText('Failed', { exact: false }), 'the try says it failed');
  await assert.visible(transcript.getByRole('list', { name: 'Timeline' }).getByText('Edit test/pager.test.js').first(), 'the timeline shows the agent editing the test');
  await assert.visible(transcript.locator('[data-grade="done-when"]').getByText(/^Done when \d\/4$/), 'and the judge\'s grade with why, named "Done when" once, never its id');
  await assert.hidden(transcript.getByText('done-when:'), 'no raw "done-when:" label');
  // Beside the result at this size: the tasks keep their room, the tries never run into a title, nothing scrolls sideways.
  const crowd = await page.evaluate(() => {
    const out = [];
    for (const row of document.querySelectorAll('[aria-label="Test result"] [data-task]')) {
      const title = row.querySelector('button')?.getBoundingClientRect();
      const tries = row.querySelector('[aria-label^="Tries of"]')?.getBoundingClientRect();
      if (title && tries && title.right > tries.left + 0.5) out.push(row.getAttribute('data-task'));
    }
    return { out, wide: document.documentElement.scrollWidth > innerWidth };
  });
  assert.equal(crowd.out.join(', '), '', 'with the transcript open, no task title runs into its tries');
  assert.equal(crowd.wide, false, 'and the page never scrolls sideways');
  for (const name of ['Disagree', 'Add failure as task', 'Mark as fair test']) await assert.hidden(transcript.getByRole('button', { name }), `no ${name}: the transcript is read-only`);
  await shot('transcript');
  await transcript.getByRole('button', { name: 'Close transcript' }).click();
  await assert.hidden(transcript, 'the transcript closes');

  // --- Tests lists every run, newest first, with spend.
  await openTests(page);
  await jobRows.first().waitFor();
  assert.equal(await jobRows.count(), 3, 'Tests lists the three runs');
  await assert.visible(jobRows.first().getByTestId('history-result').getByText(/^\d\/3 done$/), 'the newest first, with tasks done, as its result says it');
  await assert.visible(page.getByTestId('tests-summary').getByText(/spent on 3 runs$/), 'the summary adds up what they spent');
  await shot('tests-history');
  await jobRows.first().locator('[data-row-open]').click();
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'a row opens its result full width');

  // --- Fix it: tdd's Test tab with the run's fix; the proposal leads back to the run.
  await page.getByRole('button', { name: 'Fix it', exact: true }).click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.visible(detail.getByRole('heading', { name: skill, exact: true }), 'Fix it opens tdd\'s drawer');
  assert.equal(await detail.getByRole('tab', { name: 'Test', exact: true }).getAttribute('aria-selected'), 'true', 'on the Test tab');
  const fix = page.getByRole('dialog', { name: 'Fix it' });
  await assert.visible(fix.getByText('It reads a copy of the skill and the run\'s failed tries and proposes a new version. You see the diff first.'), 'Fix it asks the agent with the run\'s failed tries');
  await shot('fix-it');
  await fix.getByRole('button', { name: 'Propose a fix' }).click();
  const proposal = detail.getByTestId('edit-proposal');
  await assert.visible(proposal, 'the agent\'s proposal shows in the drawer', 30000);
  const back = proposal.getByTestId('proposal-run');
  await assert.visible(back, 'the proposal says which run it came from');
  const backText = (await back.innerText()).trim();
  assert.ok(!/#\d/.test(backText), `the way back to the run names no run number: "${backText}"`);
  await back.click();
  await assert.visible(result.getByTestId('result-done').getByText('2/3 done'), 'it opens that run again');
  await shot('back-to-run');
};
