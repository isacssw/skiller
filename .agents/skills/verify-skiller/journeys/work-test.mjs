// "Does it do the job?" (level 2 of the Test tab) on the fixture home with the scripted agent: Test the work drafts
// three tasks, each with "Done when"; an edit waits for Save; Run says its cap and is the approval; Running opens the
// full-width result in Tests; the result comes back to the drawer; "Without the skill" is one opt-in click with its
// own result; a draft resumes after a relaunch; and "Ask the agent" opens the drafting chat, where a
// request rewrites the last task. No real agent, no network beyond loopback.
import { openCheck, openTests } from './nav.mjs';

export default async ({ page, assert, shot, relaunch }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes a work test to the scratch home');
  const skill = 'grill-me';

  // --- Empty: one button, and what the test does.
  let detail = await openCheck(page, skill);
  let work = detail.getByTestId('work-test');
  await assert.visible(work.getByRole('heading', { name: 'Does it do the job?' }), 'the Test tab asks a second question: Does it do the job?');
  assert.equal(await work.getByTestId('work-intro').innerText(), '3 real tasks', 'before any tasks, beside the button: what it does, in numbers');
  assert.equal(await work.getByTestId('work-draft').innerText(), 'Test the work', 'one button: Test the work');
  await assert.hidden(work.getByTestId('work-run'), 'no Run before there are tasks');
  await assert.hidden(work.getByText(/rubric|threshold|Approve|trials per task/i), 'no rubric, threshold, Approve or trials control');
  await shot('work-empty');

  // --- Draft: three tasks, each with "Done when" and where it runs.
  await work.getByTestId('work-draft').click();
  const tasks = work.getByRole('list', { name: 'Tasks' });
  await assert.visible(tasks, 'the agent drafts the tasks', 30000);
  await assert.visible(work.getByTestId('work-run'), 'and Run appears with them', 30000);
  assert.equal(await tasks.locator('[data-task]').count(), 3, 'three tasks');
  for (const i of [1, 2, 3]) {
    const done = await doneWhen(work, i);
    assert.ok(done.length > 10, `task ${i} has a "Done when"`, done);
  }
  assert.equal(await tasks.getByRole('textbox').count(), 0, 'the tasks read as text, not as a form');
  assert.equal(await tasks.getByText('An empty folder · the judge decides').count(), 0, 'and no task repeats where it runs');
  assert.equal(await work.getByTestId('work-run').innerText(), 'Run 3 tasks · ≤ $3', 'Run names the tasks and the cap');
  assert.equal(await work.getByRole('button', { name: /^About/ }).count(), 0, 'no ⓘ: the heading and Run say it on hover');
  { const said = await work.getByTestId('work-about').getAttribute('title') ?? ''; assert.ok(/\nAn empty folder · the judge decides$/.test(said), `where the tasks on ${skill} run is said once, on the heading's hover: an empty folder, the judge decides`, said); }
  assert.equal(await work.getByTestId('work-run').getAttribute('title'), '≤ 10 min each · stops at $3 of agent spend. Run approves these tasks under this cap.', 'the cap in full on Run\'s hover, and that Run is the approval');
  // Bone is the primary tone's fill: the next step, and only that.
  assert.ok(/\bbg-bone\b/.test(await work.getByTestId('work-run').getAttribute('class') ?? ''), 'Run is the bone button: the next step');
  assert.equal(await detail.locator('button.bg-bone:visible').count(), 1, 'and the only one in the drawer');
  await assert.visible(detail.getByTestId('check-unfold'), 'the idle quick test folds to one line above it');
  assert.equal(await work.getByTestId('work-run-without').innerText(), 'Compare without the skill · ≤ $3', 'the run without the skill is its own button, saying what it does and costs, off until clicked');
  await assert.visible(work.getByRole('button', { name: 'Ask agent', exact: true }), 'the chat sits behind one labelled button');
  await assert.hidden(work.getByTestId('work-chat'), 'and stays closed until clicked');
  await shot('work-drafted');

  // --- Edit a "Done when": Edit turns the tasks into fields; Run waits for Save; Discard is there; Save keeps it.
  const edited = 'The answer names three risks, each with a question that tests it.';
  await work.getByTestId('work-edit').click();
  await work.getByLabel('Task 1 done when').fill(edited);
  await assert.visible(work.getByTestId('work-save'), 'an edit offers Save');
  await assert.visible(work.getByRole('button', { name: 'Discard' }), 'and Discard');
  assert.ok(await work.getByTestId('work-run').isDisabled(), 'Run waits while an edit is not saved');
  assert.equal(await work.getByTestId('work-run').getAttribute('title'), 'Save your edits first.', 'and says why');
  await shot('work-edit-unsaved');
  await work.getByTestId('work-save').click();
  await assert.hidden(work.getByTestId('work-save'), 'Save closes the edit');
  assert.equal(await doneWhen(work, 1), edited, 'the saved "Done when" stays, as text again');
  assert.ok(await work.getByTestId('work-run').isEnabled(), 'Run is on again');

  // --- Resume after a relaunch: the drafted, edited tasks are still there; Tests lists the draft waiting.
  page = await relaunch();
  await openTests(page);
  const waiting = page.getByRole('region', { name: 'Drafts waiting' });
  await assert.visible(waiting.getByRole('button', { name: new RegExp(`^${skill}`) }), 'after a relaunch, Tests lists the draft waiting');
  await shot('tests-draft-waiting');
  await waiting.getByRole('button', { name: new RegExp(`^${skill}`) }).click();
  detail = page.getByRole('complementary', { name: 'Skill detail' });
  work = detail.getByTestId('work-test');
  await assert.visible(work.getByRole('list', { name: 'Tasks' }), 'the draft opens on its skill\'s Test tab');
  assert.equal(await detail.getByRole('tab', { name: 'Test', exact: true }).getAttribute('aria-selected'), 'true', 'on the Test tab');
  assert.equal(await doneWhen(work, 1), edited, 'with the edit kept across the relaunch');

  // --- The chat link: ask the agent to change the last task.
  await work.getByTestId('work-chat-link').click();
  const chat = work.getByTestId('work-chat');
  await assert.visible(chat, 'Ask the agent opens the drafting chat');
  await assert.visible(chat.getByRole('button', { name: 'Hide the chat' }), 'its own header hides it');
  await assert.hidden(work.getByTestId('work-chat-link'), 'and the button that opened it steps aside');
  const onScreen = async (locator) => {
    const box = await locator.boundingBox();
    const win = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    return box !== null && box.y >= 0 && box.y + box.height <= win.height;
  };
  await page.waitForTimeout(300);
  assert.ok(await onScreen(chat.getByLabel('Ask the agent to change the tasks')), 'its composer is on screen without scrolling past the tasks');
  assert.ok(await onScreen(work.getByTestId('work-run')), 'and so is Run');
  await assert.visible(chat.getByText('Draft three tasks.'), 'the chat starts with the draft request, in plain words');
  const ask = 'Ask what I would cut if the launch slipped a week';
  await chat.getByLabel('Ask the agent to change the tasks').fill(ask);
  await chat.getByRole('button', { name: 'Ask', exact: true }).click();
  await assert.visible(chat.getByText(ask), 'the request shows as yours in the chat');
  await eventuallyValue(work.locator('[data-task]').nth(2).locator('[data-field="prompt"]'), 'What should I cut if the launch slipped a week?', assert, 'the agent turns the request into a real prompt for the last task, not the request copied');
  await assert.visible(chat.getByText('Updated task 3: it now checks for one cut and its trade-off.'), 'and its answer says in plain words what changed');
  // The log scrolls inside: the three tasks and the composer stay whole between the tabs and the Run bar.
  const tabsEnd = (await page.getByRole('tablist', { name: 'Skill tabs' }).boundingBox()).y + (await page.getByRole('tablist', { name: 'Skill tabs' }).boundingBox()).height;
  const barTop = (await work.getByTestId('work-bar').boundingBox()).y;
  const between = async (locator) => { const b = await locator.boundingBox(); return b !== null && b.y >= tabsEnd - 1 && b.y + b.height <= barTop + 1; };
  for (let i = 0; i < 3; i++) assert.ok(await between(work.locator('[data-task]').nth(i)), `after the answer, task ${i + 1} reads whole between the tabs and Run`);
  assert.ok(await between(chat.getByLabel('Ask the agent to change the tasks')), 'and so does the composer');
  await shot('work-chat');
  await chat.getByRole('button', { name: 'Hide the chat' }).click();
  await assert.hidden(chat, 'Hide the chat closes it');
  assert.equal(await doneWhen(work, 1), edited, 'the tasks read whole again, the others kept as they were');
  assert.ok((await doneWhen(work, 3)) !== ask, 'and the changed task\'s "done when" is its own, not the request said again');

  // --- Run: the result opens full width in Tests.
  await work.getByTestId('work-run').click();
  const result = page.getByRole('region', { name: 'Test result' });
  await assert.visible(result, 'Run opens the result full width in Tests');
  await assert.visible(page.getByRole('heading', { name: skill, level: 1 }), 'named by its skill');
  await assert.visible(result.getByTestId('result-done').getByText('3/3 done'), 'all three tasks done with the skill', 60000);
  await assert.hidden(result.getByTestId('result-vs'), 'a first run has no "vs last run"');
  await shot('work-result-full');

  // --- Back in the drawer: the score, each task, and Open.
  await page.getByRole('button', { name: `Open ${skill}` }).click();
  detail = page.getByRole('complementary', { name: 'Skill detail' });
  work = detail.getByTestId('work-test');
  const withResult = work.getByTestId('work-result-with');
  await assert.visible(withResult.getByTestId('work-score').getByText('3/3 done'), 'Open grill-me brings the result to the drawer: 3/3 done');
  await assert.visible(withResult.getByText('with the skill'), 'marked with the skill');
  assert.equal(await withResult.locator('[data-outcome="pass"]').count(), 3, 'each task ✓');
  await shot('work-result-drawer');

  // --- Without the skill: one opt-in click, its own result beside the first.
  await work.getByTestId('work-run-without').click();
  await assert.visible(result.getByTestId('result-done'), 'Without the skill opens its result full width too', 60000);
  await assert.visible(result.getByTestId('result-subtitle').getByText(/^Does it do the job\? · without the skill · /), 'the full-width result says it ran without the skill');
  await assert.hidden(result.getByTestId('result-vs'), 'the first run without the skill is set against nothing: no "setup changed: new baseline"');
  await assert.hidden(page.getByRole('button', { name: 'Fix it', exact: true }), 'a run without the skill never offers Fix it, though no task was done');
  const chips = page.getByRole('region', { name: 'Score over time' });
  await assert.visible(chips.locator('[aria-current="true"]').getByTestId('score-without'), 'its chip in the score over time says without the skill');
  await assert.hidden(chips.getByTestId('score-baseline'), 'and switching to without the skill is no new baseline');
  await shot('result-without');
  await page.getByRole('button', { name: `Open ${skill}` }).click();
  work = page.getByRole('complementary', { name: 'Skill detail' }).getByTestId('work-test');
  const without = work.getByTestId('work-result-without');
  await assert.visible(without.getByText('without the skill'), 'the drawer shows the run without the skill, marked as such');
  await assert.visible(without.getByTestId('work-score').getByText('0/3 done'), 'without the skill: 0/3 done');
  await assert.visible(work.getByTestId('work-result-with').getByTestId('work-score').getByText('3/3 done'), 'and the run with the skill stays the main score');
  await assert.hidden(without.getByTestId('work-vs'), 'nor does the drawer set it against the run with the skill');
  await shot('work-with-and-without');

  // --- Tests › History says which run went without the skill.
  await openTests(page);
  const rows = page.getByRole('region', { name: 'History' }).locator('[data-history^="job:"]');
  await assert.visible(rows.first().getByTestId('history-test').getByText('Does the job · without the skill'), 'History marks the run without the skill');
  await assert.visible(rows.nth(1).getByTestId('history-test').getByText('Does the job', { exact: true }), 'and the run with it plainly');
  await shot('tests-history-without');
};

/** A task's "Done when", as the card shows it. */
const doneWhen = (work, i) => work.locator('[data-task]').nth(i - 1).locator('[data-field="done"]').innerText();

async function eventuallyValue(locator, want, assert, msg, timeout = 30000) {
  const end = Date.now() + timeout;
  let got = '';
  while (Date.now() < end) {
    got = await locator.innerText().catch(() => '');
    if (got === want) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.equal(got, want, msg);
}
