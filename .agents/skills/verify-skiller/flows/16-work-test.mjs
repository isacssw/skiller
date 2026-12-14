import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';
import { openCheck } from '../journeys/nav.mjs';

export const useCase = {
  id: '16',
  title: 'Does it do the job? Draft three tasks and run them under the cap',
  who: 'A developer who knows their agent picks up grill-me and now wants to know if it does the job well.',
  goal: 'Have the agent draft three real tasks, adjust one, and run them with a cap they agreed to.',
  preconditions: 'The sample home. The built-in agent is the scripted demo agent, so drafting and running need no model or network.',
  steps: [
    'Open grill-me, its Test tab, and scroll to Does it do the job?',
    'Click Test the work: the agent drafts three tasks, each with "Done when".',
    'Change the first task\'s "Done when": Run waits until you Save.',
    'Click Ask the agent and ask it to rewrite the last task.',
    'Read Run 3 tasks · ≤ $3 and the cap under it: clicking Run is the approval. Click it.',
    'The result opens full width in Tests: 3/3 done. Click Open grill-me.',
    'Without the skill is opt-in: click it to run the same tasks without grill-me.',
  ],
  expected: [
    'Three tasks, each with a title, a prompt and a "Done when" in plain words.',
    'Run names the tasks and the cap (≤ 10 min each · stops at $3 of agent spend) before anything runs.',
    'With the skill: 3/3 done. Without it: 0/3 done, shown beside it in the drawer.',
  ],
  checks: [
    'No rubric, threshold, trials or Approve control anywhere.',
    'An unsaved edit keeps Run off and says why.',
    'Without the skill never runs unless clicked.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const skill = 'grill-me';
  await step();
  let detail = await openCheck(page, skill);
  let work = detail.getByTestId('work-test');
  await work.scrollIntoViewIfNeeded();
  await assert.visible(work.getByRole('heading', { name: 'Does it do the job?' }), 'the Test tab asks: Does it do the job?');
  await assert.visible(work.getByTestId('work-empty'), 'before any tasks it says what the test does');
  await assert.hidden(work.getByText(/rubric|threshold|Approve|trials per task/i), 'no rubric, threshold, Approve or trials control');
  await shot('work-empty');

  await step();
  await work.getByTestId('work-draft').click();
  const tasks = work.getByRole('list', { name: 'Tasks' });
  await assert.visible(work.getByTestId('work-run'), 'the agent drafts the tasks', 30000);
  assert.equal(await tasks.locator('[data-task]').count(), 3, 'three tasks');
  for (const i of [1, 2, 3]) assert.ok((await work.locator('[data-task]').nth(i - 1).locator('[data-field="done"]').innerText()).length > 10, `task ${i} has a "Done when"`);
  await shot('drafted');

  await step();
  await work.getByTestId('work-edit').click();
  const doneField = work.getByLabel('Task 1 done when');
  await assert.visible(doneField, 'Edit turns the tasks into fields');
  const changed = 'The answer names three risks, each with a question that tests it.';
  await doneField.fill(changed);
  await assert.visible(work.getByTestId('work-save'), 'an edit offers Save');
  await page.waitForFunction(() => document.querySelector('[data-testid="work-run"]')?.hasAttribute('disabled'), null, { timeout: 5000 });
  assert.ok(await work.getByTestId('work-run').isDisabled(), 'Run waits while the edit is not saved');
  assert.equal(await work.getByTestId('work-run').getAttribute('title'), 'Save your edits first.', 'and says why');
  await work.getByTestId('work-run').hover();
  await say('Run is off until you Save. Its hover says: "Save your edits first."', 3200);
  await work.getByTestId('work-save').click();
  await assert.hidden(work.getByTestId('work-save'), 'saved');
  await assert.visible(work.locator('[data-task]').first().locator('[data-field="done"]').getByText(changed), 'the saved task reads the new "Done when"');
  await page.waitForFunction(() => !document.querySelector('[data-testid="work-run"]')?.hasAttribute('disabled'), null, { timeout: 5000 });
  await say('Saved: task 1 reads the new "Done when", and Run is on again.', 2600);

  await step();
  await work.getByTestId('work-chat-link').click();
  const chat = work.getByTestId('work-chat');
  await assert.visible(chat, 'the drafting chat opens');
  const ask = 'Ask what I would cut if the launch slipped a week';
  await chat.getByLabel('Ask the agent to change the tasks').fill(ask);
  await chat.getByRole('button', { name: 'Ask', exact: true }).click();
  const title3 = work.locator('[data-task]').nth(2).locator('[data-field="prompt"]');
  const asked = 'What should I cut if the launch slipped a week?';
  for (let end = Date.now() + 30000; Date.now() < end && (await title3.innerText().catch(() => '')) !== asked;) await new Promise((r) => setTimeout(r, 300));
  assert.equal(await title3.innerText(), asked, 'the agent rewrites the last task as a real prompt');
  await assert.visible(chat.getByText(/Worked for/), 'the answer is in');
  await say(`Answered: task 3 now asks "${asked}"`, 3500);
  await shot('chat');
  await chat.getByRole('button', { name: 'Hide the chat' }).click();

  await step();
  assert.equal(await work.getByTestId('work-run').innerText(), 'Run 3 tasks · ≤ $3', 'Run names the tasks and the cap');
  { const said = await work.getByTestId('work-run').getAttribute('title') ?? ''; assert.ok(/Run approves these tasks under this cap\.$/.test(said), 'the cap in full on Run\'s hover, and that Run is the approval', said); }
  await shot('cap');
  await work.getByTestId('work-run').click();

  await step();
  const result = page.getByRole('region', { name: 'Test result' });
  await assert.visible(result, 'the result opens full width in Tests');
  await assert.visible(result.getByTestId('result-done').getByText('3/3 done'), 'three of three tasks done', 60000);
  await shot('result');
  await page.getByRole('button', { name: `Open ${skill}` }).click();
  detail = page.getByRole('complementary', { name: 'Skill detail' });
  work = detail.getByTestId('work-test');
  await assert.visible(work.getByTestId('work-result-with').getByTestId('work-score').getByText('3/3 done'), 'the drawer has the result: 3/3 done');

  await step();
  await work.getByTestId('work-run-without').click();
  await assert.visible(result.getByTestId('result-done'), 'the run without the skill opens full width too', 60000);
  await page.getByRole('button', { name: `Open ${skill}` }).click();
  work = page.getByRole('complementary', { name: 'Skill detail' }).getByTestId('work-test');
  await assert.visible(work.getByTestId('work-result-without').getByTestId('work-score').getByText('0/3 done'), 'without the skill: 0/3 done');
  await assert.visible(work.getByTestId('work-result-with').getByTestId('work-score').getByText('3/3 done'), 'beside the run with it: 3/3 done');
  await work.getByTestId('work-result-without').scrollIntoViewIfNeeded();
  await say('With grill-me, 3 of 3 tasks done. Without it, none.');
  await shot('with-and-without');
});
