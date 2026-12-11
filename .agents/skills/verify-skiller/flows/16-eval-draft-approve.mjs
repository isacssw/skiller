import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';
import { openMap } from '../journeys/nav.mjs';

export const useCase = {
  id: '16',
  title: 'Set up a deep check with the agent, test it and approve it',
  who: 'A developer who wants proof that their bug-fix workflow works.',
  goal: 'Have the built-in agent draft a deep check for the workflow, adjust it, test the draft, and approve it.',
  preconditions: 'The sample home with the bug-fix workflow. The built-in agent is the scripted demo agent, so drafting needs no model or network.',
  steps: [
    'Open bald-mode\'s map, pick bug-fix, and click Deep check › Full draft.',
    'The deep check opens: the agent reads the skills, then asks a question only you can answer.',
    'Answer Yes and click Answer: the agent drafts v1 with its tasks.',
    'Read the draft: tasks that should and should not happen, the rubric, and the trials a run takes.',
    'Edit a task\'s title inline and save it.',
    'Ask the agent to make the time limit 30 minutes.',
    'Set Trials per task to 1 and Save.',
    'Click Test draft, read where and how it runs, then Start test.',
    'When the test is done, click Approve v1… and read the summary.',
    'Click Approve v1.',
  ],
  expected: [
    'The agent is read-only: it drafts, but only you approve.',
    'Test draft checks each reference fix and runs one real trial to measure time and cost; it never counts towards a score.',
    'Approve shows a summary first (where it runs, limits, code checks, rubric, notes) and then locks v1.',
    'The suite reads "v1 · approved by …".',
  ],
  checks: [
    'A task the agent should not do says shouldn\'t; the rest are should.',
    'The estimate says "= 5 trials" with 1 trial a task, with a cost after Test draft.',
    'The Approve dialog keeps Approve and Cancel in view.',
    'The Inbox lists the draft while it waits for approval.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const summary = page.getByTestId('studio-summary');
  const agent = page.getByRole('complementary', { name: 'Drafting agent' });
  const task = (id) => page.locator(`[data-task="${id}"]`);

  await step();
  await openMap(page, 'bald-mode/playbooks/bug-fix.md');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'bug-fix opens', 30000);
  await page.getByRole('button', { name: 'Deep check' }).click();
  await page.getByRole('menu', { name: 'Draft size' }).getByRole('menuitem', { name: 'Full draft (6–8 tasks)' }).click();

  await step();
  await assert.visible(page.getByRole('heading', { name: 'Deep check · bug-fix' }), 'the deep check opens on bug-fix');
  await assert.visible(agent.getByText('Drafting agent · read-only'), 'the agent is read-only');
  const question = page.getByRole('group', { name: 'The agent asks' });
  await assert.visible(question.getByText(/Should QA have to attach proof/), 'the agent asks', 30000);
  await shot('agent-asks');

  await step();
  await question.getByRole('button', { name: 'Yes' }).click();
  await question.getByRole('button', { name: 'Answer' }).click();
  await assert.visible(summary.getByText(/^v1 · 5 tasks/), 'v1 drafted: 5 tasks', 30000);

  await step();
  await assert.visible(page.getByRole('region', { name: 'Tasks' }).getByText(/^3 should, 2 shouldn't ·$/), 'the count says how many should and shouldn\'t');
  await assert.visible(task('never-weaken-test').getByTestId('task-meta').getByText("shouldn't", { exact: true }), 'a task the agent should not do says shouldn\'t');
  await shot('draft');
  await say('Trials run on a test repository. Your code is never touched.');

  await step();
  await task('off-by-one').getByRole('button', { name: 'Edit' }).click();
  await task('off-by-one').getByLabel('Task title').fill('Fix the off-by-one on the last page');
  await task('off-by-one').getByRole('button', { name: 'Save task' }).click();
  await assert.visible(task('off-by-one').getByRole('heading', { name: 'Fix the off-by-one on the last page' }), 'the edit saves in place');

  await step();
  await agent.getByLabel('Ask the agent').fill('Make the time limit 30 min.');
  await agent.getByRole('button', { name: 'Ask the agent' }).click();
  await assert.visible(agent.getByText(/^Changed: /).first(), 'the agent answers with what it changed', 30000);
  await page.getByRole('region', { name: 'Trials, rubric and limits' }).locator('summary').click();
  await assert.visible(page.getByRole('region', { name: 'Runs and limits' }).getByText(/^30 min a trial/), 'the revision lands in the draft: 30 min a trial');
  await shot('revised');
  await page.getByRole('region', { name: 'Suite' }).evaluate((el) => { el.scrollTop = 0; });

  await step();
  await page.getByLabel('Trials per task').fill('1');
  await page.getByRole('region', { name: 'Trials', exact: true }).getByRole('button', { name: 'Save' }).click();
  await assert.visible(page.getByTestId('trials-estimate').getByText(/^A full run: 5 trials/), '1 trial a task: 5 trials');

  await step();
  await page.getByRole('button', { name: 'Test draft', exact: true }).click();
  const testDialog = page.getByRole('dialog', { name: 'Test draft' });
  await assert.visible(testDialog.getByText('This Mac', { exact: true }), 'it says it runs on this Mac');
  await assert.visible(testDialog.getByText(/Never counts towards a score/), 'and never counts');
  await shot('test-plan');
  await testDialog.getByRole('button', { name: 'Start test' }).click();
  const test = page.getByRole('region', { name: 'Test draft' });
  await assert.visible(test.getByTestId('test-status').getByText('Done.'), 'Test draft finishes', 120000);
  await test.locator('summary').first().click();
  await assert.visible(test.getByTestId('test-trial').getByText(/^One trial of .*: pass in \d+s, cost \$\d/), 'one trial measured time and cost');
  await shot('test-done');

  await step();
  await page.getByRole('button', { name: 'Approve v1…' }).click();
  const approve = page.getByRole('dialog', { name: 'Approve suite' });
  await assert.visible(approve.getByTestId('approve-does').getByText(/^Locks v1 for runs; nothing runs yet/), 'Approve says it locks v1 and runs nothing yet');
  await assert.visible(approve.getByTestId('approval-checks').getByText('Code checks', { exact: true }), 'it lists the code checks');
  await page.waitForTimeout(400);
  await shot('approve-summary');

  await step();
  await approve.getByTestId('approve-footer').getByRole('button', { name: 'Approve v1' }).click();
  await assert.visible(summary.getByText(/^v1 · approved by /), 'v1 is approved');
  await assert.visible(page.getByRole('button', { name: /^Run all \d+ trials?$/ }), 'and can be run');
  await say('v1 approved. Nothing has run yet.');
  await shot('approved');
});
