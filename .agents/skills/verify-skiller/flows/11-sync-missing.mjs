import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '11',
  title: 'Make every agent load your skills (Sync missing)',
  who: 'A developer whose skills are spread across agents, so each agent loads only some of them.',
  goal: 'Link the missing skills into each agent\'s folder in one go, after seeing exactly what will change.',
  preconditions: 'The sample home: Claude Code and Codex load 9 of 14 skills, Cursor 12, Antigravity 2.',
  steps: [
    'On Skills, click Sync N missing links in the header.',
    'Read the plan: one link per missing skill and agent, grouped by agent.',
    'Click Sync and read the result per agent.',
    'Click Done: the button is gone, or shows fewer missing links.',
  ],
  expected: [
    'The plan lists each link as "Link <agent folder>/<skill> → <where the skill lives>", grouped by agent.',
    'Each link says where it goes from and to; nothing is written until Sync.',
    'After Sync, every agent loads every skill it can; the Sync button hides once nothing it can link is missing.',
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
  const sync = page.getByRole('button', { name: /^Sync \d+ missing links?$/ });
  const missing = async () => ((await sync.count()) ? Number((await sync.innerText()).match(/\d+/)[0]) : 0);

  await step();
  await assert.visible(sync, 'Skills offers Sync N missing links', 30000);
  const before = await missing();
  await shot('sync-button');
  await sync.click();

  await step();
  await assert.visible(dialog.locator('[data-testid="plan-target"]').first(), 'the plan lists targets');
  await assert.visible(dialog.getByText(/Link ~\/\.gemini\/config\/skills\/architect/).first(), 'e.g. a link into Antigravity\'s folder');
  await assert.visible(dialog.getByText(/Nothing is written until you press Sync\./), 'nothing is written until Sync');
  await shot('plan');
  await say('Each line is one link. Nothing is written until you press Sync.');

  await step();
  await dialog.getByRole('button', { name: 'Sync', exact: true }).click();
  await assert.visible(dialog.locator('[data-testid="plan-target"][data-status="done"]').first(), 'results come back done', 20000);
  assert.equal(await dialog.locator('[data-testid="plan-target"][data-status="failed"]').count(), 0, 'nothing failed');
  await shot('result');

  await step();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.waitForFunction((n) => { const b = [...document.querySelectorAll('button')].find((x) => /^Sync \d+ missing links?$/.test(x.textContent.trim())); return !b || Number(b.textContent.match(/\d+/)[0]) < n; }, before, { timeout: 20000 }).catch(() => {});
  const after = await missing();
  assert.ok(after < before, `missing links went down: ${before} → ${after}`);
  await say(after === 0 ? `All ${before} links made. Nothing missing.` : `${before - after} links made. ${after} still missing.`);
  await shot('after');
});
