import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '03',
  title: 'Find what needs attention from the Overview',
  who: 'A developer opening Skiller at the start of the day.',
  goal: 'See what needs them, jump straight to it, and move around quickly with ⌘K.',
  preconditions: 'The sample home: 14 skills, two different skills both named handoff, no evals yet.',
  steps: [
    'Open the Overview: three answers at the top (Improving, Running now, Needs you).',
    'Under Needs you, click Show on the handoff row.',
    'Read why handoff needs you, then clear the focus with ✕.',
    'Back on the Overview, click "Show them" on the line about skills with no eval yet.',
    'Follow "Where you are": the next step\'s button opens Workflows.',
    'Press ⌘K, type "archi" and press Enter.',
    'Press ⌘K again, type "inbox" and press Enter.',
  ],
  expected: [
    'Needs you says 1: two different skills share the name handoff. Untested skills are listed under it, not counted as a problem.',
    'Show opens Skills focused on handoff with its detail explaining the clash.',
    '"Show them" lists all 14 skills with no eval yet.',
    '⌘K opens a quick jump that reaches skills, workflows and screens.',
  ],
  checks: [
    'The three answers sit above the fold at 1440×900.',
    'The stepper shows Skills done and Workflow as the current step.',
    'Escape or ✕ always gets you back to the full list.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const needs = page.getByRole('region', { name: 'Needs you' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });

  await step();
  await assert.visible(page.getByTestId('answer-needs-big').getByText(/^1$/), 'Needs you: 1', 30000);
  await assert.visible(page.getByTestId('answer-running-big').getByText('Nothing running'), 'Running now: nothing running');
  await assert.visible(page.getByTestId('answer-improving-big').getByText('Not compared yet'), 'Improving: not compared yet');
  await shot('overview');

  await step();
  const row = needs.getByTestId('need-row').filter({ hasText: 'handoff' });
  await assert.visible(row, 'the handoff row is under Needs you');
  await row.getByRole('button', { name: 'Show' }).click();
  await assert.visible(page.getByTestId('skills-focus').getByText(/handoff/), 'Skills opens focused on handoff');

  await step();
  await assert.visible(detail.getByRole('heading', { name: 'handoff' }), 'with handoff open');
  await assert.visible(detail.getByText(/look like different skills/), 'which explains the two are different skills');
  await shot('handoff-explained');
  await page.getByRole('button', { name: 'Show all skills' }).click();
  await assert.hidden(page.getByTestId('skills-focus'), 'the focus clears');

  await step();
  await nav(page, 'Overview').click();
  await needs.getByTestId('untested-row').getByRole('button', { name: 'Show them' }).click();
  await assert.visible(page.getByTestId('skills-focus').getByText('Showing: No eval yet'), 'Skills shows the untested skills');
  assert.equal(await page.getByRole('table', { name: 'Skills' }).locator('tbody tr').count(), 14, 'all 14 have no eval yet');
  await shot('untested');

  await step();
  await nav(page, 'Overview').click();
  const stepper = page.getByTestId('next-step').getByTestId('loop-stepper');
  await assert.visible(stepper.locator('[data-step="workflow"][aria-current="step"]'), 'the stepper stands on Workflow');
  await say('Skills is ticked; the next step is to pick or build a workflow.');
  await page.getByTestId('next-step-action').click();
  await assert.visible(page.getByTestId('workflow-summary'), 'the next step opens Workflows');

  await step();
  await page.keyboard.press('Meta+k');
  const jump = page.getByRole('dialog', { name: 'Quick jump' });
  await assert.visible(jump, '⌘K opens quick jump');
  await jump.getByLabel('Jump to').fill('archi');
  await shot('quick-jump');
  await page.keyboard.press('Enter');
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'Enter opens architect');

  await step();
  await page.keyboard.press('Meta+k');
  await jump.getByLabel('Jump to').fill('inbox');
  await page.keyboard.press('Enter');
  await assert.visible(page.getByTestId('inbox-summary').getByText('Nothing to act on'), '⌘K reaches the Inbox');
});
