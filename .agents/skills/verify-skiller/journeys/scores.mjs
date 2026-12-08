// Runs and the score over time (slice 6) on the fixture home seeded with nine runs whose outcomes are known
// (makeScoreHistory in tests/fixture-home.ts): the Overview's evidence, Needs you and workflows strip; the bug-fix
// score strip (two plots on one date axis, the suite v2 gap, the tdd tick, a hollow partial run, Expand, the table);
// the run inspector with compare and the map showing that run's revisions; the transcript viewer with Agree /
// Disagree kept across a restart; Add failure as task and Validate; Skills' Evidence column, the drawer's evidence,
// and a save making the evidence stale with Re-run. The scripted agent only; nothing leaves loopback.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);

export default async ({ page, assert, shot, run, relaunch }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes runs to the scratch home');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir)) throw new Error(`refusing to seed ${home}`);
  const history = makeScoreHistory(home);
  const runId = (n) => history.runs[n - 1].id;

  const exact = (s) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: 'Rescan' }).click();

  // --- Overview: evidence, what needs you, the workflows strip.
  await assert.visible(page.getByTestId('tile-evidence-number').getByText(exact('5')), 'Evidence tile: 5 tested');
  await assert.visible(page.getByTestId('tile-evidence-line').getByText(exact('4 pass · 1 fail')), 'Evidence tile: 4 pass · 1 fail');
  await assert.visible(page.getByRole('region', { name: 'Evals' }).getByText('3 suites · Scripted agent · scripted'), 'it names the suites and the agent it sums up');
  const needs = page.getByRole('region', { name: 'Needs you' }).getByTestId('need-row');
  await assert.visible(needs.nth(0).getByTestId('need-text').getByText(/^failed · 1\/3 trials passed · \d+[hd] ago$/), 'Needs you: grill-me failed its eval, 1/3');
  await assert.visible(needs.nth(1).getByTestId('need-text').getByText('run #8 errored · not a failure'), 'Needs you: the errored run, never shown as a failure');
  await assert.visible(page.getByTestId('answer-needs-big').getByText(/^3$/), 'Needs you counts the failing and errored rows');
  await assert.visible(page.getByTestId('answer-needs-line').getByText(/^1 failed run · 1 errored run/), 'and says what they are');
  const strip = page.getByTestId('workflow-row');
  await assert.visible(strip.getByTestId('workflow-completion').getByText(exact('passed 7/9')), 'Workflows strip: bug-fix passed 7/9');
  await assert.visible(strip.getByTestId('workflow-rubric').getByText(exact('rubric 78')), 'and rubric 78');
  // Only workflows that ran are listed: one with no run has nothing to show yet (its draft waits in Needs you).
  assert.equal(await strip.getByText('no runs yet').count(), 0, 'every row is a workflow that ran');
  assert.equal(await strip.getByText('STALE').count(), 0, 'not stale: no skill changed since run #6');
  await shot('overview-evidence');

  // --- Workflows: the score strip.
  await strip.getByRole('button', { name: 'bug-fix', exact: true }).click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'the workflow\'s name opens the bug-fix workflow');
  await assert.visible(page.getByRole('button', { name: 'Run eval' }), 'an approved suite: the primary action is Run eval');
  const completion = page.getByRole('region', { name: 'Trials passed' });
  const rubric = page.getByRole('region', { name: 'Rubric' });
  await assert.visible(completion.getByTestId('score-completion').getByText(exact('7/9')), 'Trials passed plot: latest 7/9 trials');
  await assert.visible(completion.getByText('Trials passed', { exact: true }), 'the plot names the number, with no parenthesis');
  assert.equal(await page.getByTestId('score-caption').count(), 0, 'no caption restating the runs on the plot');
  await assert.hidden(page.getByTestId('score-policy'), 'the pass policy is not an inline sentence');
  const policy = completion.getByRole('button', { name: 'Pass policy' });
  await policy.focus();
  await assert.visible(page.getByTestId('score-policy').getByText(/^A run passes when at least 70% of trials pass every check\.$/), 'it is one ⓘ away beside Trials passed, by keyboard too');
  assert.ok(await policy.getAttribute('aria-describedby'), 'and read to a screen reader');
  await page.keyboard.press('Escape');
  await assert.visible(rubric.getByTestId('score-rubric').getByText(exact('78/100')), 'Rubric plot: latest 78/100');
  await assert.visible(rubric.getByText('Rubric', { exact: true }), 'every trial fully scored: no count to explain');
  assert.equal(await completion.locator('[data-point]').count(), 6, 'six runs on the completion plot');
  assert.equal(await rubric.locator('[data-point]').count(), 6, 'and on the rubric plot, on the same axis');
  assert.equal(await completion.locator('[data-point="completion-5"]').getAttribute('data-hollow'), 'true', 'the partial run #5 is hollow');
  assert.equal(await completion.locator('[data-point="completion-6"]').getAttribute('data-hollow'), 'false', 'a complete run is filled');
  await assert.visible(completion.locator('[data-gap="suite v2"]'), 'a gap where the cohort changes: suite v2');
  await assert.visible(completion.locator('[data-tick="tdd"]'), 'a tick where tdd changed revision');
  assert.equal(await page.locator('[data-point="completion-6"]').getAttribute('aria-label'), 'Run #6: trials passed 7/9, pass', 'a point reads in words');
  assert.equal(await page.locator('[data-point="rubric-4"]').getAttribute('aria-label'), 'Run #4: rubric 88 · a grade missing, 8 fully scored · 1 not fully scored · 0 not graded', 'an incomplete rubric says a grade is missing');
  await shot('score-strip-compact');
  await page.getByRole('button', { name: 'Expand' }).click();
  await assert.visible(completion.getByText('#3'), 'Expand labels each run');
  await shot('score-strip-expanded');

  await page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Table' }).click();
  const table = page.getByRole('table', { name: 'Score table' });
  const row = (n) => table.locator(`[data-row-run="${n}"]`);
  assert.equal(await table.locator('tbody tr').count(), 6, 'the table lists the same six runs');
  const cells = async (n) => (await row(n).locator('td').allTextContents()).slice(2).join(' | ');
  assert.equal(await cells(1), 'v1 | complete | 5/9 | 66 | 9 fully scored · 0 not fully scored · 0 not graded | 100% | 33% | FAIL', 'run #1: 5/9, rubric 66, pass@3 100%, pass^3 33%, FAIL');
  assert.equal(await cells(2), 'v1 | complete | 7/9 | 78 | 9 fully scored · 0 not fully scored · 0 not graded | 100% | 67% | PASS', 'run #2: 7/9, rubric 78, PASS');
  assert.equal(await cells(3), 'v1 | complete | 7/8 · 1 errored | 84 | 7 fully scored · 1 not fully scored · 0 not graded | 100% | 50% | PASS', 'run #3: 7/8 with 1 errored apart, rubric 84');
  assert.equal(await cells(4), 'v2 | complete | 8/9 | 88 · a grade missing | 8 fully scored · 1 not fully scored · 0 not graded | 100% | 67% | INCOMPLETE', 'run #4: 8/9 but incomplete, never a pass');
  assert.equal(await cells(5), 'v2 | partial | 4/4 | 90 | 4 fully scored · 0 not fully scored · 0 not graded | 100% | 100% | PARTIAL', 'run #5: partial, 4/4, never a pass');
  assert.equal(await cells(6), 'v2 | complete | 7/9 | 78 | 9 fully scored · 0 not fully scored · 0 not graded | 100% | 67% | PASS', 'run #6: 7/9, rubric 78, PASS');
  await shot('score-table');
  await page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name: 'Chart' }).click();

  // --- The run inspector, compare, and the map at that run's revisions.
  const inspector = page.getByRole('complementary', { name: 'Run inspector' });
  await page.locator('[data-point="completion-2"]').click();
  await assert.visible(inspector.getByTestId('inspector-headline').getByText(exact('7/9 passed · rubric 78')), 'run #2 in the inspector: 7/9 passed · rubric 78');
  await assert.visible(inspector.getByTestId('inspector-all-checks').getByText(exact('Trials passed: 7/9')), 'the inspector names the number');
  await assert.visible(inspector.getByTestId('inspector-counts').getByText(exact('9 scheduled · 9 finished · 2 failed · 0 errored')), 'scheduled, finished, failed, errored');
  await assert.visible(inspector.getByText('vs run #1 (same cohort)'), 'compared with run #1, same cohort');
  await assert.visible(inspector.locator('[data-flipped="ci-lint-recover"]').getByText(exact('3/3 (was 1/3)')), 'ci-lint-recover flipped to pass: 3/3 (was 1/3)');
  await assert.visible(page.getByTestId('viewing-run').getByText('Viewing run #2'), 'the map shows run #2: Viewing run #2');
  await assert.visible(page.getByTestId('viewing-run').getByText(/Changed since: tdd [0-9a-f]{7} → [0-9a-f]{7}/), 'and says tdd changed since');
  assert.equal(await page.locator('[data-node="skill:tdd"]').getAttribute('data-changed'), 'true', 'the map marks tdd CHANGED');
  assert.equal(await page.locator('[data-node="skill:deslop"]').getAttribute('data-changed'), null, 'and only tdd');
  await shot('inspector-run-2');

  await page.locator('[data-point="completion-3"]').click();
  await assert.visible(inspector.getByTestId('inspector-counts').getByText(exact('9 scheduled · 8 finished · 1 failed · 1 errored')), 'run #3: 1 errored, apart from the 1 failed');
  await assert.visible(inspector.getByTestId('compare-changed').getByRole('button', { name: 'tdd · View change' }), 'run #3 vs #2: tdd changed, a link to what changed');
  await assert.visible(inspector.getByTestId('compare-numbers').getByText(/^Trials passed \d+\/\d+ → \d+\/\d+/), 'the inspector compare names the number');
  await assert.visible(inspector.locator('[data-flipped="review-edge-case"]').getByText(exact('2/3 (was 1/3)')), 'review-edge-case flipped to pass');
  await page.locator('[data-point="completion-4"]').click();
  await assert.visible(inspector.getByTestId('compare-none').getByText('Not directly comparable: run #3 is a different cohort (suite v2).'), 'run #4: not directly comparable across the cohort gap');
  await assert.visible(inspector.getByTestId('inspector-why').getByText(/^Rubric incomplete/), 'and why it has no verdict');
  await page.locator('[data-point="completion-6"]').click();
  await assert.visible(inspector.getByText('vs run #4 (same cohort)'), 'run #6 compares with #4, skipping the partial #5');
  await assert.visible(inspector.locator('[data-flipped="review-edge-case"]').getByText(exact('1/3 (was 2/3)')), 'review-edge-case flipped to fail');
  await assert.visible(inspector.locator('[data-task-row="review-edge-case"]').getByText(/^Task failed; stage unknown/), 'a failed task says the stage is unknown');
  await assert.visible(page.getByTestId('viewing-run').getByText(/the same as today/), 'run #6 ran today\'s revisions');
  await shot('inspector-run-6');
  await page.getByRole('button', { name: 'Back to current' }).click();
  await assert.hidden(page.getByTestId('viewing-run'), 'Back to current leaves the run');
  await assert.hidden(inspector, 'and closes the inspector');

  // --- The transcript viewer: Agree / Disagree beside the grade.
  await page.locator('[data-point="completion-6"]').click();
  await inspector.getByRole('button', { name: 'Open transcript of review-edge-case trial 1: fail' }).click();
  await assert.visible(page.getByRole('heading', { name: /^Run #6 · bug-fix v2$/ }), 'the transcript link opens run #6');
  const results = page.getByRole('region', { name: 'Results' });
  const line = page.getByTestId('run-summary');
  await assert.visible(line.getByTestId('result-completion').getByText(/^\d of 9 trials passed$/), 'the verdict line: how many of the trials passed');
  await assert.hidden(line.getByText(/errored/), 'no errored count when none errored');
  assert.ok(/trials: 9 fully scored/.test((await line.getByTestId('rubric-counts').textContent()) ?? ''), 'the rubric\'s ⓘ gives its counts, in words');
  await assert.visible(line.getByTestId('result-passk'), 'pass@3 shows: each task ran 3 trials');
  await assert.visible(page.locator('[data-grid-row="review-edge-case"]').getByTestId('task-why').getByText('Hidden tests fail: 1 pass, 1 fail'), 'a failed task says why in a line');
  const editMenu = page.getByTestId('edit-menu');
  await editMenu.getByText('Edit a skill').click();
  const editSkills = page.getByRole('group', { name: 'Edit a skill of the workflow' }).getByRole('button');
  assert.ok(await editSkills.count() > 1, 'beside Ask the agent, Edit offers every skill of the workflow', String(await editSkills.count()));
  assert.equal(await editSkills.first().getAttribute('data-skill'), 'bald-mode', 'the entry skill first');
  await assert.visible(editSkills.first().getByText(/^Starts the workflow: it holds the bug-fix playbook$/), 'with its role');
  await assert.visible(page.locator('[data-skill="tdd"]').getByText(/^Called in bug-fix: /), 'and each other skill with the playbook line that calls it');
  await shot('edit-menu');
  await page.keyboard.press('Escape');
  const criterionScores = results.getByTestId('criterion-scores');
  const rootCause = criterionScores.locator('[data-criterion-score="root-cause"]');
  await assert.visible(rootCause.getByTestId('criterion-met').getByText(/^\d\/9$/), 'Results score each criterion over the 9 trials');
  await assert.visible(rootCause.getByTestId('criterion-average').getByText(/^[\d.]+$/), 'with its average');
  await assert.visible(page.getByTestId('run-status').getByText('Pass', { exact: true }), 'the verdict line leads with Pass');
  await assert.visible(line.getByTestId('result-completion').getByText('7 of 9 trials passed'), 'and what it counts');
  const hidden = results.getByTestId('result-checks').locator('[data-check="hidden-tests"]');
  await assert.visible(hidden.getByText(/hidden tests [0-8]\/9/), 'Results: each code check over the 9 trials');
  assert.equal(await hidden.getAttribute('data-failed'), 'true', 'a check some trial failed is marked');
  assert.equal(await page.locator('[data-grid-row]').first().getAttribute('data-grid-row'), 'review-edge-case', 'failures first');
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  await assert.visible(transcript.getByRole('heading', { name: 'review-edge-case · trial 1' }), 'on that trial');
  const grade = transcript.locator('[data-grade="root-cause"]');
  await assert.visible(grade.getByText('Root cause and a minimal diff: 1 / 4'), 'the model grade and its score');
  await grade.getByRole('button', { name: 'Disagree' }).click();
  await grade.getByLabel('Note on Root cause and a minimal diff').fill('The diff names the root cause; 1 is too low.');
  await grade.getByRole('button', { name: 'Save' }).click();
  await assert.visible(grade.getByTestId('grade-review').getByText('YOU DISAGREE'), 'Disagree is kept beside the grade');
  await assert.visible(grade.getByText('“The diff names the root cause; 1 is too low.”'), 'with the note');
  await assert.visible(grade.getByText('Root cause and a minimal diff: 1 / 4'), 'and the original grade unchanged');
  await shot('transcript-disagree');
  await transcript.getByRole('button', { name: 'Add failure as task' }).click();
  await assert.visible(page.getByTestId('suite-grown').getByText(/^Added review-edge-case-run-6-1 to v3, a draft/), 'Add failure as task grows the suite as a v3 draft');
  assert.equal(await page.locator('[data-grid-row]').getByRole('button', { name: 'Mark as fair test' }).count(), 0, 'Mark as fair test is not on the task rows');
  await page.locator('[data-grid-row="off-by-one"]').getByRole('button', { name: /^View trial/ }).click();
  await assert.visible(transcript.getByRole('heading', { name: /^off-by-one · trial \d$/ }), 'View trial opens that task\'s trial');
  await assert.visible(transcript.getByTestId('fair-test').getByText(/agree it tests the right thing/), 'Mark as fair test sits in the trial, with a line of help');
  await transcript.getByTestId('fair-test').getByRole('button', { name: 'Mark as fair test' }).click();
  await assert.visible(page.getByTestId('suite-grown').getByText(/^Marked off-by-one as a fair test in v3, a draft/), 'Mark as fair test marks the task in the draft');
  await assert.visible(page.locator('[data-grid-row="off-by-one"]').getByText('FAIR TEST'), 'and the task says FAIR TEST');
  await shot('suite-grown');

  // --- Restart: the review is on disk, beside the grade.
  page = await relaunch();
  const nav2 = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true });
  await assert.visible(page.getByTestId('overview-summary'), 'Skiller starts again');
  await nav2('Evals').click();
  await page.getByRole('region', { name: 'Runs' }).locator(`[data-run="${runId(6)}"]`).getByRole('button', { name: 'Run #6' }).click();
  await page.locator('[data-cell="review-edge-case--1"]').click();
  const grade2 = page.getByRole('complementary', { name: 'Transcript' }).locator('[data-grade="root-cause"]');
  await assert.visible(grade2.getByTestId('grade-review').getByText('YOU DISAGREE'), 'after a restart, the Disagree is still there');
  await assert.visible(grade2.getByText('“The diff names the root cause; 1 is too low.”'), 'with its note');
  await assert.visible(grade2.getByText('Root cause and a minimal diff: 1 / 4'), 'beside the original grade');
  await shot('after-restart');

  // --- Skills: the Eval column, the drawer's eval results, and a save making them stale.
  await nav2('Skills').click();
  const skills = page.getByRole('table', { name: 'Skills' });
  const evidence = (name) => skills.getByRole('row', { name: new RegExp(`^${name}\\b`) }).getByTestId('evidence-cell');
  await assert.visible(evidence('tdd').getByText('Multiple suites (2)'), 'tdd: Multiple suites (2)');
  await assert.visible(evidence('deslop').getByText('7/9 · bug-fix'), 'deslop: pass, 7/9 · bug-fix');
  await assert.visible(evidence('grill-me').getByText(exact('fail')), 'grill-me: fail');
  assert.equal(await evidence('grill-me').locator('.text-blood-hot').count(), 1, 'a fail stays in blood');
  assert.equal((await evidence('orphan').innerText()).trim(), '—', 'orphan: untested is a muted dash, not a word on every row');
  assert.equal(await evidence('orphan').getAttribute('aria-label'), 'No eval yet', 'a screen reader hears No eval yet');
  await assert.visible(skills.getByRole('columnheader', { name: 'Eval', exact: true }), 'the column is called Eval');
  await page.getByLabel('Eval', { exact: true }).selectOption('fail');
  assert.equal(await skills.locator('tbody tr').count(), 1, 'the Eval filter narrows to the failing skill');
  await page.getByLabel('Eval', { exact: true }).selectOption('all');
  assert.equal(await page.getByLabel('Eval', { exact: true }).locator('option').first().innerText(), 'Any eval', 'its first choice is Any eval');
  await skills.getByRole('row', { name: /^tdd\b/ }).click();
  const drawer = page.getByRole('complementary', { name: 'Skill detail' });
  await drawer.getByRole('tab', { name: 'Evals' }).click();
  await assert.visible(drawer.getByRole('region', { name: 'Eval results' }).getByText('Eval · Multiple suites (2)'), 'the drawer breaks down Multiple suites');
  await assert.visible(drawer.locator('[data-evidence="skill-tdd"]').getByText(/^tdd suite v1 · pass · 3\/3 trials/), 'tdd\'s own suite: pass 3/3');
  await shot('skills-evidence');

  await skills.getByRole('row', { name: /^deslop\b/ }).click();
  await drawer.getByRole('tab', { name: 'Content' }).click();
  await drawer.getByRole('button', { name: 'Edit SKILL.md' }).click();
  await assert.visible(drawer.getByTestId('save-makes-stale'), 'before saving: saving makes its evidence stale');
  await drawer.getByLabel('SKILL.md editor').fill('---\nname: deslop\ndescription: "Remove slop, stricter."\n---\n\n# deslop\n\nStricter now.\n');
  await drawer.getByRole('button', { name: 'Save…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await assert.visible(evidence('deslop').getByText(exact('stale')), 'after the save, deslop\'s evidence is stale');
  await skills.getByRole('row', { name: /^deslop\b/ }).click();
  await drawer.getByRole('tab', { name: 'Content' }).click();
  await assert.visible(drawer.getByTestId('evidence-stale').getByRole('button', { name: 'Re-run bug-fix' }), 'and it offers Re-run');
  await shot('stale-rerun');
  await nav2('Overview').click();
  await assert.visible(page.getByTestId('tile-evidence-line').getByText(exact('3 pass · 1 fail · 1 stale')), 'the Overview counts it stale');
  await assert.visible(page.getByTestId('workflow-row').getByText('STALE'), 'and the workflows strip flags bug-fix stale');
  await shot('overview-stale');

  // Re-run starts a run of the approved suite; cancel it to keep the drive short.
  await nav2('Skills').click();
  await skills.getByRole('row', { name: /^deslop\b/ }).click();
  await drawer.getByRole('tab', { name: 'Content' }).click();
  await drawer.getByTestId('evidence-stale').getByRole('button', { name: 'Re-run bug-fix' }).click();
  await assert.visible(page.getByRole('heading', { name: /^Run #10 · bug-fix v2$/ }), 'Re-run starts run #10 of bug-fix v2');
  await page.getByRole('button', { name: 'Cancel (keep finished trials)' }).click();
  await assert.visible(page.getByTestId('run-status').getByText(/^Interrupted/), 'and it cancels', 60000);
  await shot('rerun-cancelled');
};
