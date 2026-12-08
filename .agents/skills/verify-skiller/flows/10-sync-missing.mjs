import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '10',
  title: 'Make every agent load your skills (Sync missing)',
  who: 'A developer whose skills are spread across agents, so each agent loads only some of them.',
  goal: 'Link the missing skills into each agent\'s folder in one go, after seeing exactly what will change.',
  preconditions: 'The sample home: Claude Code and Codex load 9 of 14 skills, Cursor 12, Antigravity 2.',
  steps: [
    'On the Overview, read the Agents bars and click Sync N missing links.',
    'Read the plan: one link per missing skill and agent, and why any are skipped.',
    'Click Sync and read the result per agent.',
    'Click Done and read Loaded by your agents again.',
  ],
  expected: [
    'The plan lists each link as "Link <agent folder>/<skill> → <where the skill lives>", grouped by agent.',
    'A skill whose name clashes (handoff) is skipped, with the reason.',
    'After Sync, every agent loads every skill it can: Loaded by your agents goes up (here to 14 / 14), and the Agents bars fold away once nothing is missing.',
  ],
  checks: [
    'Nothing is written before Sync is clicked.',
    'Links point at the one copy of each skill; no files are duplicated.',
    'Undo is offered after the sync.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const dialog = page.getByRole('dialog');
  const coverage = page.getByRole('region', { name: 'Agent coverage' });

  await step();
  await assert.visible(coverage.getByTestId('coverage-antigravity').getByText('2/14'), 'Antigravity loads 2/14', 30000);
  const before = Number((await page.getByTestId('tile-reach-number').innerText()).trim());
  await page.getByRole('button', { name: /^Sync \d+ missing links?$/ }).click();

  await step();
  await assert.visible(dialog.locator('[data-testid="plan-target"]').first(), 'the plan lists targets');
  await assert.visible(dialog.getByText(/Link ~\/\.gemini\/config\/skills\/architect/).first(), 'e.g. a link into Antigravity\'s folder');
  await assert.visible(dialog.getByText(/handoff/).first(), 'handoff is mentioned (skipped: two skills share the name)');
  await shot('plan');
  await say('Scroll the plan: each agent lists the links it would get; handoff is skipped until its clash is resolved.');

  await step();
  await dialog.getByRole('button', { name: 'Sync', exact: true }).click();
  await assert.visible(dialog.locator('[data-testid="plan-target"][data-status="done"]').first(), 'results come back done', 20000);
  assert.equal(await dialog.locator('[data-testid="plan-target"][data-status="failed"]').count(), 0, 'nothing failed');
  await shot('result');

  await step();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.waitForFunction((n) => Number(document.querySelector('[data-testid="tile-reach-number"]')?.textContent?.trim()) > n, before, { timeout: 20000 }).catch(() => {});
  const after = Number((await page.getByTestId('tile-reach-number').innerText()).trim());
  assert.ok(after > before, `Loaded by your agents went up: ${before} → ${after}`);
  await page.getByTestId('tile-reach').scrollIntoViewIfNeeded().catch(() => {});
  await shot('after');
});
