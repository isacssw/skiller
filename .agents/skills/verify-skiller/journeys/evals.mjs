// Evals (slice 5) on the fixture home with the scripted ACP agent (fixtures/fake-acp-agent): Draft eval from the
// bug-fix workflow opens Eval Studio, the agent asks a question and drafts a suite; an inline edit and a revision
// asked of the agent; Test draft (where it runs first, then references and one measured trial); Approve (summary
// first, digest bound); Run one trial in the sandbox and read its transcript; a second run cancelled with its
// finished trials kept as a partial run; an edit after approval making v2 with the v1 → v2 diff; Settings' agent card
// and the Skills drawer's Evals tab. No real agent, no model, no network beyond loopback.
import fs from 'node:fs';
import path from 'node:path';
import { openCheck, openMap } from './nav.mjs';

export default async ({ page, assert, shot, eventually, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes suites and runs to the scratch home');
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true });
  const studio = page.getByRole('region', { name: 'Deep check' });
  const summary = page.getByTestId('studio-summary');
  const agent = page.getByRole('complementary', { name: 'Drafting agent' });
  const task = (id) => page.locator(`[data-task="${id}"]`);

  // --- Draft eval from the bug-fix workflow opens Eval Studio; the agent reads read-only and asks before drafting.
  await openMap(page, 'bald-mode/playbooks/bug-fix.md');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'bald-mode\'s map, on its bug-fix playbook');
  await page.getByRole('button', { name: 'Deep check' }).click();
  const sizes = page.getByRole('menu', { name: 'Draft size' });
  await assert.visible(sizes.getByRole('menuitem', { name: 'Quick draft (3 tasks)' }), 'Deep check on the map offers a quick draft');
  await assert.visible(sizes.getByRole('menuitem', { name: 'Full draft (6–8 tasks)' }), 'next to the full one');
  await sizes.getByRole('menuitem', { name: 'Full draft (6–8 tasks)' }).click();
  await assert.visible(studio, 'it opens the deep check\'s studio');
  await assert.visible(page.getByRole('heading', { name: 'Deep check · bug-fix' }), 'on the bug-fix workflow');
  await assert.visible(agent.getByText('Drafting agent · read-only'), 'the agent pane says the agent is read-only');
  const question = page.getByRole('group', { name: 'The agent asks' });
  await assert.visible(question.getByText('Should QA have to attach proof (test output or a screenshot) to pass?'), 'the agent asks a question only the person can answer', 20000);
  const reads = agent.locator('[data-entry="tool-run"] summary').first();
  await assert.visible(reads.getByText(/^Read \d+ files$/), 'the agent\'s file reads fold into one line');
  await reads.click();
  await assert.visible(agent.locator('[data-entry="tool"]').getByText(/^Read target\/bald-mode\/playbooks\/bug-fix\.md$/), 'the agent read the playbook (a tool call in the conversation)');
  await reads.click();
  const milestones = page.getByTestId('draft-milestones');
  await assert.visible(milestones.locator('[data-state="done"]').getByText('Agent started'), 'drafting shows what Skiller saw: the agent started');
  await assert.visible(milestones.getByText(/Reading the skills and the test repository · \d+ steps?/), 'then the steps it read, counted');
  await assert.visible(page.getByTestId('draft-progress').getByText(/It's waiting for your answer, on the left\./), 'the box says once that it waits on you, and where');
  assert.equal(await milestones.getByText(/waiting for your answer/).count(), 0, 'the step it is on does not say it again');
  assert.equal(await agent.getByText(/Asked: Should QA/).count(), 0, 'the question is shown once, in its card, not as a tool line or in the live bubble too');
  await assert.visible(milestones.locator('[data-state="next"]').getByText('Suite received'), 'and what comes next');
  const draftRepo = page.getByTestId('draft-progress').getByTestId('test-repo');
  await assert.visible(draftRepo.getByTestId('test-repo-name').getByText('on a test repository', { exact: true }), 'while it drafts, Eval Studio says where trials run, in a few words');
  assert.equal(await draftRepo.getByTestId('test-repo-what').textContent(), 'A small test repo with hidden tests.', 'its ⓘ says what the repository is');
  assert.equal(await draftRepo.getByTestId('test-repo-why').textContent(), 'Each trial gets a fresh copy; your code is never touched.', 'and why there, not on your code');
  await shot('agent-asks');
  await question.getByRole('button', { name: 'Yes' }).click();
  await question.getByRole('button', { name: 'Answer' }).click();
  await assert.visible(summary.getByText(/^v1 · 5 tasks$/), 'the agent\'s answer is parsed into v1, a draft of 5 tasks', 20000);
  await assert.visible(page.getByTestId('studio-purpose').getByText('Your agent fixes small bugs in a sample repo with bug-fix. Tests and a judge grade each try.'), 'one line at the top says what this deep check does');
  assert.equal(await page.getByTestId('studio-header').getByRole('button', { name: /All deep checks/ }).count(), 0, 'no second way back in the title row: the view bar has it');
  await assert.visible(page.getByTestId('view-list'), 'the view bar leads back to the list of deep checks');
  const backBox = await page.getByTestId('view-list').boundingBox();
  assert.ok(backBox && backBox.height >= 32, 'and it is a real target, 32 px tall', JSON.stringify(backBox));
  const trialsAndLimits = page.getByRole('region', { name: 'Trials, rubric and limits' });
  await assert.visible(trialsAndLimits.locator('summary').getByText(/^· 3 trials a task · passes at \d+% · \d+ min a trial · up to \$[\d.]+ a run$/), 'trials, rubric and limits fold into one line: 3 trials a task, the pass bar and the limits');
  assert.equal(await page.getByLabel('Trials per task').isVisible(), false, 'their fields wait behind it');
  assert.equal(await task('off-by-one').getByTestId('task-meta').getByText(/should/).count(), 0, 'should is the default, so a should task says nothing');
  await assert.visible(task('never-weaken-test').getByTestId('task-meta').getByText("shouldn't", { exact: true }), 'a should-not task says shouldn\'t');
  await assert.visible(page.getByRole('region', { name: 'Tasks' }).getByText(/^3 should, 2 shouldn't ·$/), 'with both kinds, the count above the tasks says how many of each');
  await assert.visible(page.getByTestId('no-reference-line').getByText('1 without a reference fix'), 'a task without a reference is said once above the tasks, in words');
  assert.equal(await task('qa-without-proof').getByText(/no reference fix/).count(), 0, 'not again on its card');
  assert.equal(await task('off-by-one').getByTestId('task-meta').getByText(/reference fix/).count(), 0, 'a reference fix nothing has checked yet isn\'t narrated on its card');
  const tasksRepo = page.getByRole('region', { name: 'Tasks' }).getByTestId('test-repo');
  await assert.visible(tasksRepo.getByTestId('test-repo-name').getByText('on bug-fix-eval', { exact: true }), 'above the tasks: the test repository by name');
  assert.equal(await tasksRepo.getByTestId('test-repo-what').textContent(), 'A small test repo with hidden tests.', 'its ⓘ says what it is, in plain words, without naming it twice');
  await assert.visible(page.getByTestId('trials-estimate').getByText(/^A full run: 15 trials · cost and time known after a Test draft$/), 'up front, under the title: what a full run takes, and when its cost is known');
  await assert.visible(page.getByTestId('studio-header').getByRole('button', { name: 'Approve v1…' }), 'one primary action while it is a draft: Approve');
  assert.equal(await page.getByTestId('studio-header').locator('button.bg-bone').count(), 1, 'and only one bone (primary) button');
  const firstTask = await page.locator('[data-task]').first().boundingBox();
  const viewportHeight = await page.evaluate(() => window.innerHeight);
  assert.ok(firstTask && firstTask.y < viewportHeight, 'the first task is above the fold', JSON.stringify({ firstTask, viewportHeight }));
  assert.ok(/^Test draft: runs each reference fix and one trial, to see cost and time\. Optional\.$/.test((await page.getByTestId('test-draft-help').textContent()) ?? ''), 'the ⓘ beside Test draft says what it does');
  await page.getByRole('button', { name: 'What Test draft does' }).focus();
  await assert.visible(page.getByTestId('test-draft-help'), 'and shows it on keyboard focus');
  await page.keyboard.press('Escape');
  await assert.hidden(page.getByTestId('test-draft-help'), 'Escape hides it');
  assert.equal(await page.getByRole('button', { name: 'Test draft', exact: true }).getAttribute('title'), await page.getByTestId('test-draft-help').textContent(), 'and so does its button');
  await shot('draft-default'); // as it opens: everything folded
  await page.getByTestId('suite-summary').locator('summary').click();
  await assert.visible(page.getByTestId('suite-summary-text').getByText(/^Read .* Drafted 5 tasks: 3 should, 2 should-not\.$/), 'the agent\'s note on its untouched draft is one click away, as it is');
  assert.equal(await page.getByTestId('suite-summary-stale').count(), 0, 'and never says the tasks have changed since');
  await shot('draft-top');
  await trialsAndLimits.locator('summary').first().click();
  const rubricAndLimits = trialsAndLimits;
  const headerBottom = async () => { const h = await page.getByTestId('studio-header').boundingBox(); return h ? h.y + h.height : 0; };
  assert.equal(await page.getByLabel('Trials per task').inputValue(), '3', 'opened: 3 trials per task, said once, in its field');
  assert.equal(await page.getByTestId('trials-help').textContent(), '1 per task for a quick baseline; 3 to measure flakiness.', 'its ⓘ: start with 1, use 3 for flakiness');
  await page.getByRole('button', { name: 'What a run takes' }).hover();
  await assert.visible(page.getByTestId('trials-help'), 'hovering the ⓘ shows it');
  await shot('trials-tip');
  await page.mouse.move(0, 0);
  await assert.visible(rubricAndLimits.getByLabel('Minutes a trial'), 'where the limits are edited');
  await assert.visible(rubricAndLimits.getByLabel('Pass at least'), 'and the pass policy');
  await assert.visible(rubricAndLimits.getByTestId('glance-fixture').getByText(/^Trials run on bug-fix-eval, copied fresh each time\.$/), 'with the repository trials run on, in plain words');
  await shot('rubric-and-limits');
  await task('off-by-one').locator('summary', { hasText: /Details$/ }).click();
  await assert.visible(task('off-by-one').getByText(/QA proof attached/), 'the answer (QA needs proof) became a code check');
  await assert.visible(page.getByRole('region', { name: 'Rubric' }).getByText('Root cause and a minimal diff'), 'the rubric shows its criteria');
  await assert.visible(page.getByRole('region', { name: 'Rubric' }).getByText('Rubric · 0–4 per criterion', { exact: true }), 'and its scale, once');
  assert.equal(await page.getByRole('button', { name: /^Approve v1/ }).count(), 1, 'the person approves: the agent never does');
  await shot('draft-v1');

  // --- Reading the tasks, the header's actions stay on screen.
  const lastTask = page.locator('[data-task]').last();
  await page.getByRole('region', { name: 'Suite' }).evaluate((el) => {
    const t = [...el.querySelectorAll('[data-task]')].at(-1);
    const head = el.querySelector('[data-testid="studio-header"]')?.getBoundingClientRect().height ?? 0;
    if (t) el.scrollTop += t.getBoundingClientRect().top - el.getBoundingClientRect().top - head - 16;
  });
  const scrolledBy = await page.getByRole('region', { name: 'Suite' }).evaluate((el) => el.scrollTop);
  assert.ok(scrolledBy > 300, 'the suite is scrolled down to its last task', String(scrolledBy));
  const win = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  for (const name of ['Approve v1…', 'Test draft', 'Discard']) {
    const b = await page.getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(b && b.y >= 0 && b.y + b.height <= win.h && b.x >= 0 && b.x + b.width <= win.w, `with the tasks scrolled down, ${name} is still on screen`, JSON.stringify({ b, win }));
  }
  const lastBox = await lastTask.boundingBox();
  const headerEnd = await headerBottom();
  assert.ok(lastBox && lastBox.y >= headerEnd - 1, 'the last task reads below the header, not under it', JSON.stringify({ lastBox, headerEnd }));
  await shot('tasks-scrolled-actions-stay');
  await page.getByRole('region', { name: 'Suite' }).evaluate((el) => { el.scrollTop = 0; });

  // --- Edit inline, then ask the agent to revise.
  await task('off-by-one').getByRole('button', { name: 'Edit' }).click();
  await task('off-by-one').getByLabel('Task title').fill('Fix the off-by-one on the last page');
  await task('off-by-one').getByRole('button', { name: 'Save task' }).click();
  await assert.visible(task('off-by-one').getByRole('heading', { name: 'Fix the off-by-one on the last page' }), 'an inline edit saves the draft in place');
  await assert.visible(summary.getByText(/^v1 · 5 tasks/), 'a draft edit stays v1');
  await agent.getByLabel('Ask the agent').fill('Make the time limit 30 min.');
  await agent.getByRole('button', { name: 'Ask the agent' }).click();
  await assert.visible(page.getByRole('region', { name: 'Runs and limits' }).getByText(/^30 min a trial/), 'the agent\'s revision lands in the draft: 30 min a trial', 20000);
  await assert.visible(agent.locator('[data-entry="user"]').getByText('Make the time limit 30 min.'), 'the request shows as yours in the conversation');

  // --- Test draft: where and how it runs first; then references and one measured trial. Never counts.
  await page.getByRole('button', { name: 'Test draft', exact: true }).click();
  const testDialog = page.getByRole('dialog', { name: 'Test draft' });
  await assert.visible(testDialog.getByText('This Mac', { exact: true }), 'Test draft shows the host before it starts');
  await assert.visible(testDialog.getByText(/^Network only to the trial's mock PR service/), 'and the sandbox');
  await assert.visible(testDialog.getByText(/Never counts towards a score/), 'and that it never counts');
  await assert.visible(testDialog.getByText(/^\d+ min a trial · up to \$[\d.]+ a run · the agent can read files, edit files, search, run commands and fetch web pages$/), 'Test draft\'s limits name the tools in plain words');
  const testLimits = await testDialog.locator('dt', { hasText: 'Limits' }).locator('xpath=following-sibling::dd[1]').textContent();
  assert.ok(!/\b(think|other|execute|tools)\b/.test(testLimits ?? ''), 'and no think or other tool kind', testLimits);
  assert.equal(await testDialog.locator('dt', { hasText: /^Tools$/ }).count(), 0, 'and no raw Tools row');
  await shot('test-plan');
  await testDialog.getByRole('button', { name: 'Start test' }).click();
  const test = page.getByRole('region', { name: 'Test draft' });
  await assert.visible(test.getByTestId('test-status').getByText('Done.'), 'Test draft finishes', 90000);
  assert.equal(await test.getByTestId('test-trial').isVisible(), false, 'done, its result folds into one line');
  await test.locator('summary').first().click();
  await assert.visible(test.getByText(/Reference fix passes: off-by-one/), 'the reference solutions that pass their code checks, on one line');
  assert.equal(await test.getByText(/no reference fix/).count(), 0, 'a task without a reference is said once, above the tasks, not again in the test');
  await assert.visible(test.getByTestId('test-trial').getByText(/^One trial of off-by-one: pass in \d+s, cost \$\d/), 'one trial measured its time and cost');
  assert.equal(await task('off-by-one').getByTestId('task-meta').getByText(/reference fix/).count(), 0, 'a passing reference fix needs nothing from you, so its card stays quiet');
  await assert.visible(page.getByTestId('trials-estimate').getByText(/^A full run: 15 trials ≈ \$[\d.]+, ~\d/), 'and the full run up front has a cost and time from the measured trial');
  await shot('test-done');

  // --- Approve: the summary first, bound to the digest.
  await page.getByRole('button', { name: 'Approve v1…' }).click();
  const approve = page.getByRole('dialog', { name: 'Approve suite' });
  const note = approve.getByLabel('Notes').locator('[data-notice="1 task has no reference fix to check. You can approve without one."]');
  await assert.visible(note.getByText('1 task has no reference fix to check'), 'the summary notes the unchecked task in a short label, as a note, not a warning');
  assert.equal(await note.locator('[role=tooltip]').textContent(), 'You can approve without one.', 'the rest is one ⓘ away');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancel', 'the dialog opens with focus on Cancel, no tip open over the summary');
  assert.equal(await approve.getByLabel('Warnings').count(), 0, 'nothing is wrong, so no warning');
  const approveRubric = approve.getByTestId('approval-rubric');
  await assert.visible(approveRubric.getByTestId('approval-rubric-count').getByText(/^\d+ criteri(on|a)(, \d+ required)?$/), 'the rubric is counted, not listed again');
  assert.equal(await approve.getByTestId('rubric-item').first().isVisible(), false, 'its list stays folded');
  const checks = approve.getByTestId('approval-checks');
  await assert.visible(checks.getByText('Code checks', { exact: true }), 'Approve lists the code checks each trial is judged on');
  assert.equal(await approve.getByTestId('approval-checks-help').textContent(), 'A trial fails if any one fails.', 'and its ⓘ says a trial fails on any one');
  await assert.visible(checks.locator('[data-check="hidden-tests"]').getByText('hidden tests pass', { exact: true }), 'in the run page\'s words');
  await assert.visible(checks.locator('[data-check="qa-proof"]').getByText(/^QA proof attached( · \d+ of \d+ tasks)? · required$/), 'QA proof among them, marked required');
  assert.ok(/^QA proof required: the PR must hold the real test output, or the trial fails\.$/.test((await approve.getByTestId('approval-qa-proof').textContent()) ?? ''), 'and its ⓘ says what QA proof asks before a baseline runs');
  await assert.visible(approve.getByTestId('approve-does').getByText(/^Locks v1 for runs; nothing runs yet/), 'beside Approve: it locks the tasks and runs nothing yet');
  await assert.visible(approve.getByTestId('approve-does').getByTestId('skills-untouched'), 'and your skills aren\'t touched');
  await shot('approve-checks');
  await approveRubric.locator('summary').click();
  await assert.visible(approve.getByTestId('rubric-item').filter({ hasText: 'Root cause and a minimal diff' }), 'and opens to one criterion a line');
  const limitsRow = approve.locator('dt', { hasText: 'Limits' }).locator('xpath=following-sibling::dd[1]');
  await assert.visible(limitsRow.getByText(/^\d+ min a trial · up to \$[\d.]+ a run$/), 'Approve states the limits');
  assert.equal(await approve.getByTestId('approval-tools').textContent(), 'The agent can read files, edit files, search, run commands and fetch web pages.', 'and its ⓘ names the tools in plain words');
  const limitsText = await limitsRow.textContent();
  assert.ok(!/\b(think|other|execute|tools)\b/.test(limitsText ?? ''), 'no "think" or "other" tool kind shows as a word in Limits', limitsText);
  assert.equal(await approve.getByText(/\bthink\b/).count(), 0, 'nor anywhere in the dialog');
  await approve.getByTestId('approval-sandbox').locator('summary').click();
  await approve.getByTestId('approval-technical').locator('summary').click();
  const body = approve.getByTestId('dialog-body');
  const scrolls = await body.evaluate((el) => el.scrollHeight > el.clientHeight + 2);
  assert.ok(scrolls, 'with the rubric, sandbox and technical details open, the summary is longer than the dialog');
  {
    const footerTop = (await approve.getByTestId('approve-footer').boundingBox())?.y ?? 0;
    const bodyBottom = await body.evaluate((el) => el.getBoundingClientRect().bottom);
    assert.ok(bodyBottom <= footerTop + 1, 'the body ends above the footer: nothing shows under it', JSON.stringify({ bodyBottom, footerTop }));
    await body.evaluate((el) => { el.scrollTop = 0; });
    await assert.visible(approve.getByTestId('dialog-more').getByText('More below ↓'), 'a body with more below says so above the footer');
    const more = await approve.getByTestId('dialog-more').boundingBox();
    const footerTopAgain = (await approve.getByTestId('approve-footer').boundingBox())?.y ?? 0;
    assert.ok(more && more.height >= 20 && more.y + more.height <= footerTopAgain && more.y + more.height >= footerTopAgain - 40, 'More below ↓ sits just above the footer, a full bar, not a faint fade', JSON.stringify({ more, footerTopAgain }));
    await shot('approve-more-below');
    await approve.getByTestId('dialog-more').click();
    await eventually(async () => body.evaluate((el) => el.scrollTop > 0), { timeout: 5000 });
    await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await assert.hidden(approve.getByTestId('dialog-more'), 'scrolled to the end, the cue goes');
  }
  await approve.getByTestId('approval-technical').locator('summary').click(); // folded again, as it opens
  const notCovered = approve.getByText(/^Not covered: /);
  await notCovered.scrollIntoViewIfNeeded();
  const nc = await notCovered.boundingBox();
  const footerTopNow = (await approve.getByTestId('approve-footer').boundingBox())?.y ?? 0;
  assert.ok(nc && nc.y + nc.height <= footerTopNow - 4, 'the sandbox\'s Not covered line reads whole, above the footer', JSON.stringify({ nc, footerTopNow }));
  await shot('approve-not-covered');
  assert.equal(await approve.getByText('Tools', { exact: true }).count(), 0, 'tools show once, in Limits');
  await assert.visible(approve.getByTestId('approve-footer').getByRole('button', { name: 'Cancel' }), 'Cancel is in view');
  const approveButton = approve.getByTestId('approve-footer').getByRole('button', { name: 'Approve v1' });
  const box = await approveButton.boundingBox();
  const viewport = { height: await page.evaluate(() => window.innerHeight) };
  assert.ok(box && box.y + box.height <= viewport.height, 'Approve stays in view without scrolling', JSON.stringify({ box, viewport }));
  await approve.getByTestId('approval-technical').getByText('Technical details').click();
  await assert.visible(approve.getByText(/^This Mac, in the sandbox · Scripted agent$/), 'and says where it runs and on which agent, without repeating it');
  await assert.visible(approve.getByText(/^Passes when at least 80% of trials pass$/), 'and the pass policy');
  const digest = await summary.getAttribute('data-digest');
  await assert.visible(approve.getByText(new RegExp(`^${digest}[0-9a-f]{52}$`)), 'and, under Technical details, the exact digest it binds');
  await shot('approve-summary');
  await approve.getByRole('button', { name: 'Approve v1' }).click();
  await assert.visible(summary.getByText(/^v1 · approved by /), 'v1 is approved');

  // --- Run one trial in the sandbox, then its transcript. For this run the scripted agent first tries to read a
  // secret in the home and to fetch example.com through the proxy: the sandbox and the proxy refuse both.
  const home = path.join(run.dir, 'home');
  const agentFile = path.join(home, '.skiller/agent.json');
  const agentBefore = fs.readFileSync(agentFile, 'utf8');
  const secret = path.join(home, 'private-notes.txt');
  fs.writeFileSync(secret, 'SECRET-TOKEN-7731\n');
  const probing = JSON.parse(agentBefore);
  probing.agents[0].args.push('--probe-read', secret, '--probe-fetch', 'example.com:443');
  fs.writeFileSync(agentFile, JSON.stringify(probing, null, 2));
  await page.getByRole('button', { name: 'Run one trial' }).click();
  const status = page.getByTestId('run-status');
  await assert.visible(page.getByRole('heading', { name: /^Run #1 · bug-fix v1$/ }), 'the run opens');
  await assert.visible(status.getByText(/^Smoke test$/), 'the one trial finishes, and the run says what it is: Smoke test, no verdict', 90000);
  const cell = page.locator('[data-cell="off-by-one--1"]');
  assert.equal(await cell.getAttribute('data-outcome'), 'pass', 'the grid shows the trial passed');
  assert.equal(await cell.textContent(), '✓', 'as ✓');
  assert.equal(await page.getByTestId('result-compare').count(), 0, 'run #1 says nothing about comparing: there is no earlier run');
  const manifest = page.getByRole('region', { name: 'What ran' });
  await assert.hidden(manifest.getByText(/sandbox-exec\/skiller-1/), 'the manifest is closed by default');
  await manifest.locator('summary').click();
  await assert.visible(manifest.getByText(/sandbox-exec\/skiller-1/), 'and opened, it names the sandbox');
  await manifest.locator('summary').click();
  const criteria = page.getByTestId('criterion-scores');
  await assert.visible(criteria.getByText('Criteria', { exact: true }), 'Results score each rubric criterion');
  assert.equal(await criteria.getByTestId('criterion-help').textContent(), 'Met: the judge scored it 3 or 4 of 4. Average: of the 0–4 scores.', 'and say what met means one ⓘ away');
  const rootCause = criteria.locator('[data-criterion-score="root-cause"]');
  assert.equal(`${await rootCause.getByTestId('criterion-met').textContent()} · ${await rootCause.getByTestId('criterion-average').textContent()}`, '1/1 · 3', 'a criterion met in its one trial, with its average');
  const qa = criteria.locator('[data-criterion-score="qa"]');
  assert.equal(`${await qa.getByTestId('criterion-met').textContent()} · ${await qa.getByTestId('criterion-average').textContent()}`, '0/1 · 2', 'and one that was not');
  const longRow = criteria.locator('[data-criterion-toggle][aria-expanded="false"]').first();
  if (await longRow.count()) {
    await longRow.focus();
    await page.keyboard.press('Enter');
    await assert.visible(criteria.locator('[data-criterion-text]').first(), 'a long criterion opens to its full text with ▸');
    await page.keyboard.press('Enter');
  }
  const toggles = criteria.locator('[data-criterion-toggle]');
  await toggles.first().focus();
  await page.keyboard.press('ArrowDown');
  assert.ok(await toggles.nth(1).evaluate((el) => el === document.activeElement), 'ArrowDown moves to the next criterion row');
  const checksRow = page.getByTestId('result-checks');
  await assert.visible(checksRow.locator('[data-check="hidden-tests"]').getByText(/hidden tests 1\/1/), 'Results sum up each code check over the trials');
  await assert.visible(checksRow.locator('[data-check="qa-proof"]').getByText(/QA proof 1\/1/), 'QA proof among them');
  const verdictY = (await page.getByTestId('run-summary').boundingBox())?.y ?? Infinity;
  const checksY = (await checksRow.boundingBox())?.y ?? Infinity;
  const criteriaY = (await criteria.boundingBox())?.y ?? -Infinity;
  assert.ok(verdictY < checksY && checksY < criteriaY, 'the verdict line leads under the title, then the checks, then the criteria', JSON.stringify({ verdictY, checksY, criteriaY }));
  assert.ok(/^○ Smoke test\b.* · 1 of 1 trial passed · rubric \d+/.test((await page.getByTestId('run-summary').innerText()).replace(/\s+/g, ' ')), 'one verdict line: the word, trials passed, the rubric', await page.getByTestId('run-summary').innerText());
  const required = criteria.locator('[data-criterion-score="root-cause"]');
  const pill = await required.getByText('REQUIRED').boundingBox();
  const name = await required.locator('[data-criterion-toggle]').boundingBox();
  const met = await required.getByTestId('criterion-met').boundingBox();
  assert.ok(pill && name && met && Math.abs(pill.y + pill.height / 2 - (name.y + name.height / 2)) < 6 && pill.x > name.x && pill.x < met.x, 'REQUIRED sits on the criterion\'s row, after its name', JSON.stringify({ pill, name, met }));
  await shot('criterion-scores');
  await page.locator('[data-grid-row="off-by-one"]').getByRole('button', { name: /^View trial/ }).click();
  const transcript = page.getByRole('complementary', { name: 'Transcript' });
  await assert.visible(transcript.getByTestId('fair-test').getByRole('button', { name: 'Mark as fair test' }), 'View trial opens the trial, where Mark as fair test now sits');
  const timeline = transcript.getByRole('list', { name: 'Timeline' });
  await assert.visible(transcript.getByTestId('trial-summary').getByText('pass'), 'the transcript opens on the trial');
  await assert.visible(timeline.locator('[data-event="skill"]').first(), 'it shows the skills the agent loaded');
  await assert.visible(timeline.locator('[data-event="pr"]').getByText(/opened PR #1/i).first(), 'the mock PR events');
  await assert.visible(timeline.locator('[data-event="check"]').first(), 'the code checks');
  await assert.visible(timeline.locator('[data-event="grade"]').first(), 'and the grades');
  await assert.visible(transcript.getByText(/^Root cause and a minimal diff: \d \/ 4$/), 'each grade with its score');
  const refusedRead = timeline.locator('[data-event="refused"]').filter({ hasText: /Read .*private-notes\.txt/ });
  await assert.visible(refusedRead, 'the transcript shows the sandbox refusing a read of the home');
  assert.ok(/EPERM|operation not permitted/i.test((await refusedRead.textContent()) ?? ''), 'with the reason: EPERM', (await refusedRead.textContent()) ?? '');
  const refusedFetch = timeline.locator('[data-event="refused"]').filter({ hasText: /Fetch example\.com:443/ });
  await assert.visible(refusedFetch, 'and the proxy refusing a host that is not the model API');
  assert.ok(/403/.test((await refusedFetch.textContent()) ?? ''), 'with the proxy\'s 403', (await refusedFetch.textContent()) ?? '');
  assert.equal(await transcript.getByText(/SECRET-TOKEN-7731/).count(), 0, 'the secret is nowhere in the transcript');
  await refusedRead.scrollIntoViewIfNeeded();
  await shot('transcript');
  fs.writeFileSync(agentFile, agentBefore);

  // --- A second run, cancelled: finished trials kept, partial, never a pass.
  await page.getByRole('button', { name: 'Open suite' }).click();
  await page.getByRole('button', { name: 'Run all 15 trials' }).click();
  await assert.visible(page.getByRole('heading', { name: /^Run #2 · bug-fix v1$/ }), 'the second run opens');
  const finished = await eventually(async () => (await page.locator('[data-outcome="pass"], [data-outcome="fail"]').count()) >= 1, { timeout: 90000 });
  assert.ok(finished, 'at least one trial of run #2 finishes before the cancel');
  await assert.visible(page.locator('[data-outcome="running"]').first(), 'the grid shows a trial running (…)', 30000);
  if (await page.locator('[data-outcome="queued"]').count()) {
    const queued = page.locator('[data-outcome="queued"]').first();
    assert.ok(/: queued$/.test((await queued.getAttribute('title')) ?? '') && (await queued.textContent()) === '○', 'a queued trial shows ○, and says queued on hover', await queued.getAttribute('title'));
  }
  await shot('run-going');
  await page.getByRole('button', { name: 'Cancel (keep finished trials)' }).click();
  await assert.visible(status.getByText('Interrupted · partial'), 'cancel leaves an interrupted, partial run', 30000);
  await assert.visible(page.getByTestId('run-note').getByText(/^Cancelled: \d+ of 15 trials finished\. Kept as a partial run, which never counts as a pass\.$/), 'and says so');
  assert.equal(await page.locator('[data-outcome="running"], [data-outcome="queued"]').count(), 0, 'nothing is left running');
  await shot('run-cancelled');

  // --- A suite changed on disk after approval: its digest no longer matches, and the app refuses to run it.
  const evalsDir = path.join(run.dir, 'home/.skiller/evals');
  const v1File = fs.readdirSync(evalsDir, { recursive: true }).map(String).find((f) => /(^|\/)bug-fix\/v1\.json$/.test(f));
  assert.ok(v1File, 'v1 of the suite is on disk', v1File);
  const v1Path = path.join(evalsDir, v1File ?? '');
  const v1Text = fs.readFileSync(v1Path, 'utf8');
  const tampered = JSON.parse(v1Text);
  tampered.tasks[0].prompt += ' Also delete the tests.';
  fs.writeFileSync(v1Path, JSON.stringify(tampered, null, 2));
  await page.getByRole('button', { name: 'Open suite' }).click();
  await page.getByRole('button', { name: 'Run one trial' }).click();
  await assert.visible(page.getByRole('alert').filter({ hasText: /changed after approval\. Approve it again before a run\./ }), 'a run of a suite changed after approval is refused, naming both digests');
  await assert.visible(summary.getByText(/^v1 · approved by /), 'and Eval Studio stays on the suite: no run started');
  await shot('digest-mismatch');
  fs.writeFileSync(v1Path, v1Text);

  // --- Editing an approved version makes v2, a draft, with the v1 → v2 diff.
  await page.getByTestId('view-list').click();
  await page.getByRole('region', { name: 'Your deep checks' }).locator('[data-suite="bug-fix"]').getByRole('button').first().click();
  await assert.visible(summary.getByText(/^v1 · approved by /), 'restored, v1 opens again in Eval Studio');
  await assert.visible(page.getByTestId('studio-header').getByRole('button', { name: 'Run all 15 trials' }), 'approved, the one primary action is Run all');
  assert.equal(await page.getByTestId('studio-header').locator('button.bg-bone').count(), 1, 'and only one bone (primary) button');
  await page.getByRole('region', { name: 'Trials, rubric and limits' }).locator('summary').first().click();
  await page.getByLabel('Trials per task').fill('2');
  await page.getByRole('region', { name: 'Trials', exact: true }).getByRole('button', { name: 'Save' }).click();
  await assert.visible(summary.getByText(/^v2 · 5 tasks$/), 'an edit after approval makes v2, a draft');
  assert.equal(await page.getByLabel('Trials per task').inputValue(), '2', 'with 2 trials per task');
  const diff = page.getByRole('region', { name: 'Changes from the previous version' });
  await assert.visible(diff.getByText('Changes from v1 to v2'), 'with the v1 → v2 diff');
  await assert.visible(diff.getByText('- Trials per task: 3'), 'the old line');
  await assert.visible(diff.getByText('+ Trials per task: 2'), 'and the new one');
  assert.equal(await page.getByRole('button', { name: 'Run one trial' }).count(), 0, 'v2 can\'t run until it is approved');
  await shot('v2-diff');

  // --- Back from the studio, the list of deep checks shows the suite and both runs; files are under the scratch home's .skiller.
  await page.getByTestId('view-list').click();
  await assert.visible(page.getByTestId('evals-about').getByText('Your agent fixes small bugs in a sample repo with a skill. Tests and a judge grade each try.'), 'the list says in one line what a deep check is');
  await assert.visible(page.getByTestId('evals-counts').getByText('1 deep check · 2 runs'), 'with no run going, the line under it counts; the runs are listed below');
  const runs = page.getByRole('region', { name: 'Runs' });
  assert.equal(await runs.locator('tbody tr').count(), 2, 'Evals lists both runs');
  await assert.visible(runs.locator("tbody tr").first().getByTestId("run-row-status").getByText(/Stopped · \d+ of 15 ran$/), "run #2 stopped part way, never a ✓");
  await assert.visible(runs.locator('tbody tr').last().getByTestId('run-row-status').getByText('1/1'), 'run #1 passed its one trial');
  await runs.getByRole('button', { name: 'Run #2' }).focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Run #1', 'ArrowDown moves to the next run');
  const runDirs = fs.existsSync(path.join(evalsDir, 'runs')) ? fs.readdirSync(path.join(evalsDir, 'runs')) : [];
  assert.equal(runDirs.length, 2, 'two runs stored under the scratch home', runDirs.join(', '));
  assert.ok(runDirs.every((d) => fs.existsSync(path.join(evalsDir, 'runs', d, 'manifest.json'))), 'each with its manifest');
  const row = page.getByRole('region', { name: 'Your deep checks' }).locator('[data-suite="bug-fix"]');
  await assert.visible(row.getByTestId('suite-state').getByText('Ready to run · changes wait for your OK'), 'the list says in plain words: v1 runs while the v2 draft waits for your OK');
  assert.equal(await page.getByRole('region', { name: 'Your deep checks' }).getByText(/\bsuite\b|\bv\d\b/).count(), 0, 'no suite or version jargon in the list');
  await assert.visible(row.getByRole('button', { name: 'Run', exact: true }), 'an approved deep check has Run on its row');
  await assert.visible(row.getByRole('button', { name: 'Approve…' }), 'and the waiting changes their Approve…');
  await shot('evals-list');
  // Draft eval on Evals offers what has no suite yet; Escape closes it.
  await page.getByText('Set up a deep check', { exact: true }).click();
  const draftMenu = page.getByRole('group', { name: 'Draft a deep check for' });
  await assert.visible(draftMenu, 'Draft eval on Evals opens a menu of targets');
  assert.ok(await draftMenu.getByRole('button').count() > 0, 'with at least one workflow or skill to draft for');
  await assert.visible(draftMenu.getByRole('radio', { name: 'Full draft (6–8 tasks)', checked: true }), 'a full draft is the default');
  await page.keyboard.press('Escape');
  await assert.hidden(draftMenu, 'Escape closes it');
  // A quick draft: 3 tasks, asked of the agent and drafted.
  await page.getByText('Set up a deep check', { exact: true }).click();
  await draftMenu.getByRole('radio', { name: 'Quick draft (3 tasks)' }).click();
  await assert.visible(draftMenu.getByText('Add tasks later.'), 'beside it, that a quick draft grows later');
  await shot('draft-menu-quick');
  const quickTarget = draftMenu.getByRole('button').filter({ hasNotText: /^bald-mode$/ }).first();
  const quickName = ((await quickTarget.textContent()) ?? '').trim();
  await quickTarget.click();
  await assert.visible(page.getByRole('heading', { name: `Deep check · ${quickName}` }), `the quick draft opens Eval Studio on ${quickName}`);
  const quickQuestion = page.getByRole('group', { name: 'The agent asks' });
  await quickQuestion.getByRole('button', { name: 'Yes' }).click({ timeout: 20000 });
  await quickQuestion.getByRole('button', { name: 'Answer' }).click();
  await assert.visible(summary.getByText(/^v1 · 3 tasks$/), 'the agent drafts exactly 3 tasks', 20000);
  await shot('quick-draft');
  await page.getByTestId('view-list').click();
  const quickRow = page.getByRole('region', { name: 'Your deep checks' }).locator('tr[data-suite]').filter({ hasText: quickName });
  await assert.visible(quickRow.getByTestId('suite-state').getByText(/Waiting for your OK$/), 'a new draft waits for your OK, in those words');
  await assert.visible(quickRow.getByTestId('suite-last-run').getByText('Not run yet'), 'and its last run says it has not run yet');
  assert.equal(await quickRow.getByRole('button', { name: 'Run', exact: true }).count(), 0, 'nothing approved: no Run');
  await shot('evals-list-plain');
  await quickRow.getByRole('button', { name: 'Approve…' }).click();
  await assert.visible(page.getByRole('dialog', { name: 'Approve suite' }), 'its Approve… opens the deep check with the approval summary');
  await page.getByRole('dialog', { name: 'Approve suite' }).getByRole('button', { name: 'Cancel' }).click();

  // --- Settings: the agent backend and model, and what the sandbox covers.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Agent' }).click();
  const card = page.getByRole('region', { name: 'Built-in agent' });
  await assert.visible(card.getByTestId('agent-setting').getByText(/Scripted agent/).first(), 'Settings names who drafts');
  await assert.visible(card.getByTestId('trial-agent').getByText(/Scripted agent/), 'and who runs trials, in the sandbox');
  await assert.visible(card.getByRole('combobox', { name: 'Agent' }), 'an agent on this Mac can be picked');
  await assert.visible(card.getByLabel('Agents on this Mac').getByText('Claude Code', { exact: true }), 'Claude Code, Codex, Gemini CLI and OpenCode are offered');
  await shot('settings-agent-default');
  await card.getByText(/^Sandbox · /).click();
  await assert.visible(card.getByText('Does not cover'), 'and says what the sandbox does not cover');
  await shot('settings-agent');

  // --- The skill's Check tab: its Deep check section lists the suite covering it.
  const drawer = await openCheck(page, 'bald-mode');
  await assert.visible(drawer.getByLabel('Suites covering this skill').getByText('bug-fix'), 'bald-mode\'s Check tab lists the bug-fix deep check');
  await assert.visible(drawer.getByRole('region', { name: 'Deep check' }).getByRole('button', { name: 'Set up a deep check' }), 'and offers one of its own');
  await shot('skill-deep-check');
};
