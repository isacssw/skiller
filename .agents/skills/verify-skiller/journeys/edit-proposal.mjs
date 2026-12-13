// Review and apply a quick-test fix using the scripted agent, then undo it in the same drawer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

// The scripted agent at 600 ms a step, so the drive always reads a step while it works (B5: at 120 ms it could finish
// before the first read, and the journey came back INCONCLUSIVE).
export const seed = async ({ home }) => {
  const { withFakeAgent } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
  withFakeAgent(home, ['--delay-ms', '600']);
};

export default async ({ page, assert, shot, run }) => {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  const table = page.getByRole('table', { name: 'Skills' });
  await table.getByRole('row', { name: 'architect' }).click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await detail.getByRole('tab', { name: 'Skill' }).click();
  const file = path.join(run.dir, 'home/src/stack/skills/architect/SKILL.md');
  const original = fs.readFileSync(file, 'utf8');

  await detail.getByRole('tab', { name: 'Test' }).click();
  const before = (await detail.boundingBox())?.width ?? 0;
  await detail.getByTestId('check-run').click();
  await assert.visible(detail.getByTestId('check-score').getByText('4/6'), 'the quick test produces evidence for the fix', 60000);
  await detail.getByRole('button', { name: 'Fix it', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Fix it' });
  await ask.getByLabel('Goal').fill('Say to name the boundary before changing it.');
  await ask.getByRole('button', { name: 'Propose a fix' }).click();

  const panel = detail.getByTestId('edit-proposal');
  await assert.visible(panel.getByTestId('proposal-clock'), 'while the agent works: a clock');
  // "Working", then "Working for 3s" from 3 s: a clock at 0s says nothing.
  assert.ok(/^Working( for (\d+s|\d+m \d\ds))?$/.test(await panel.getByTestId('proposal-clock').innerText()), 'one line: working, and for how long once it is long', await panel.getByTestId('proposal-clock').innerText());
  await assert.visible(panel.getByTestId('proposal-working').locator('[data-working]'), 'said the way every agent at work is (Working)');
  // One drawer width in every state: the list beside it never reflows mid-action.
  const width = async () => {
    await page.waitForFunction(() => document.querySelector('aside[aria-label="Skill detail"]')?.getAnimations().every((x) => x.playState !== 'running') ?? true, null, { timeout: 5000 });
    return (await detail.boundingBox())?.width ?? 0;
  };
  const wide = await width();
  assert.equal(Math.round(wide), Math.round(before), `the drawer keeps its width while the agent works (${Math.round(wide)} px)`);
  await assert.visible(panel.getByTestId('proposal-live').locator('.chat-tool').first(), 'its tools show as it works', 30000);
  assert.equal(await panel.getByTestId('proposal-milestones').count(), 0, 'no milestones trail');
  // The scripted agent can finish before its first step is read: then the step can't be seen here (the unit test has it).
  const sawStep = await page.waitForFunction(() => document.querySelector('[data-testid="proposal-working"]')?.getAttribute('title')
    || (document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') !== 'drafting' && 'done'), null, { timeout: 30000 }).then((h) => h.jsonValue());
  if (sawStep === 'done') assert.inconclusive('its latest step: the scripted agent finished before a step was read');
  else assert.ok(true, `and its latest step, on hover: "${sawStep}"`);
  await shot('proposal-working');

  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 30000 });
  await assert.visible(panel.getByLabel('Files it changes').getByText('SKILL.md'), 'the drawer lists the files it changes');
  const readyWidth = await width();
  assert.equal(Math.round(readyWidth), Math.round(wide), `ready: the drawer keeps its width (${Math.round(readyWidth)} px)`);
  await assert.visible(panel.getByTestId('proposal-live').getByTestId('chat-work').getByText(/^Worked for \d+s · \d+ tools?$/), 'its work folds to one line: Worked for … · N tools');
  assert.equal(await panel.getByText('Proposed', { exact: true }).count(), 0, 'no Proposed pill: Review the edit says it');
  await shot('proposal-ready');
  assert.equal(await panel.getByTestId('file-diff').count(), 0, 'the diff is not squeezed into the drawer');
  await panel.getByRole('button', { name: 'Review the edit' }).click();

  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await assert.visible(review.getByRole('heading', { name: "The agent's edit to architect" }), "the title names the skill: The agent's edit to architect");
  await assert.visible(review.getByTestId('review-goal').getByText('“Say to name the boundary before changing it.”'), 'the goal sits under it as a small quoted line');
  await assert.visible(review.getByTestId('diff-folded'), 'the review shows the changes');
  await assert.visible(review.getByTestId('diff-fold').first(), 'unchanged lines are folded');
  const box = await review.boundingBox();
  const win = page.viewportSize() ?? await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  assert.ok(box && box.width > win.width * 0.7, `the review takes most of the window (${Math.round(box?.width ?? 0)} of ${win.width})`);
  const clipped = await review.getByTestId('diff-folded').evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert.equal(clipped, false, 'no line runs off to the side: they wrap');
  const approve = review.getByRole('button', { name: 'Apply & re-test' });
  await assert.visible(approve, 'one Apply & re-test');
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 5000 });
  const opacity = await approve.evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(opacity, '1', 'Apply & re-test is the full white primary once it can be clicked');
  await assert.visible(review.getByTestId('writes-skills').getByText('Changes your skills · Undo after'), 'beside it: this click changes your skills, and Undo follows');
  await assert.visible(review.getByRole('button', { name: 'Reject' }), 'beside Reject');
  const diffBox = await review.getByTestId('diff-folded').boundingBox();
  const barBox = await approve.boundingBox();
  assert.ok(diffBox && barBox && diffBox.y + diffBox.height <= barBox.y, 'the bar sits under the diff, never over it');
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'nothing is written before the click');
  await page.waitForTimeout(400); // the dialog's fade-in
  await shot('proposal-review');

  await approve.click();
  const toast = page.getByRole('status', { name: 'Toast' });
  const applied = panel.getByTestId('proposal-applied');
  await assert.visible(panel.getByTestId('state-mark').getByText('In your skills'), 'applied, said in place by the mark', 15000);
  await assert.visible(applied.getByRole('button', { name: 'Undo' }), 'Undo sits beside what comes next');
  assert.ok(/Also for requests to/.test(fs.readFileSync(file, 'utf8')), 'the skill has the edit');
  await assert.visible(detail.getByTestId('check-score').getByText('6/6'), 'Apply re-tests the edited skill', 60000);
  await page.waitForTimeout(600);
  assert.equal(await toast.count(), 0, 'no toast repeats the note: one message, one Undo');
  assert.equal(await panel.getByTestId('proposal-why').count(), 0, 'the proposal folds away once applied');
  const appliedWidth = await width();
  assert.equal(Math.round(appliedWidth), Math.round(readyWidth), `applied: the drawer has the same width as when the proposal was ready (${Math.round(appliedWidth)} px)`);
  await shot('proposal-applied');
  await panel.getByTestId('show-changed').click();
  await assert.visible(panel.getByTestId('proposal-why'), 'Show what the agent changed: its reason');
  await assert.visible(panel.getByLabel('What the agent changed'), 'and its diff');
  await shot('proposal-applied-changes');
  await panel.getByTestId('show-changed').click();

  await applied.getByRole('button', { name: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 15000 });
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'Undo in the note puts the skill back');
  await shot('proposal-undone');
};
