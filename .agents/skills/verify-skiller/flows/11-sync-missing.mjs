import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '11',
  title: 'Make every agent load your skills (Add N skills to an agent)',
  who: 'A developer whose skills are spread across agents, so each agent loads only some of them.',
  goal: 'Link the missing skills into each agent\'s folder in one go, after seeing exactly what will change.',
  preconditions: 'The sample home: Claude Code and Codex load 9 of 14 skills, Cursor 12, Antigravity 2.',
  steps: [
    'On Skills, click Add N skills to … in the header.',
    'Read the agents it would link into, each with a switch, how many skills and which folder; open Paths for Antigravity.',
    'Click Add N links: the dialog closes and a toast says what was linked, with Undo.',
    'The button is gone, or shows fewer missing links.',
  ],
  expected: [
    'The dialog lists each agent that misses skills, switched on, with "N skills · into <its skills folder>".',
    'Paths lists each link as "<agent folder>/<skill> → <where the skill lives>"; nothing is written until you confirm.',
    'After linking, every agent loads every skill it can; the button hides once nothing it can link is missing.',
  ],
  checks: [
    'Nothing is written before Add N links is clicked.',
    'Links point at the one copy of each skill; no files are duplicated.',
    'Undo is offered after the sync, on the toast.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const dialog = page.getByRole('dialog', { name: 'Let every agent load your skills' });
  const toast = page.getByRole('status', { name: 'Toast' });
  const sync = page.getByTestId('sync-open');
  const missing = async () => ((await sync.count()) ? Number((await sync.innerText()).match(/· (\d+)/)[1]) : 0);

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(sync.getByText(/^Add \d+ skills? to /), 'Skills offers to add the missing ones', 30000);
  const before = await missing();
  await shot('sync-button');
  await sync.click();

  await step();
  await assert.visible(dialog.getByTestId('sync-agent').first(), 'the dialog lists the agents that miss skills');
  assert.equal(await dialog.getByRole('switch', { checked: false }).count(), 0, 'every agent starts switched on');
  const antigravity = dialog.getByTestId('sync-agent').filter({ hasText: 'Antigravity' });
  await assert.visible(antigravity.getByText(/\d+ skills? · into ~\/\.gemini\/config\/skills/), 'Antigravity: how many skills, into which folder');
  await antigravity.getByRole('button', { name: 'Paths' }).click();
  await assert.visible(antigravity.getByTestId('sync-paths').getByText(/~\/\.gemini\/config\/skills\/architect → /), 'Paths: e.g. a link into Antigravity\'s folder');
  await assert.visible(dialog.getByText('Nothing is copied or deleted.', { exact: false }), 'it says nothing is copied or deleted');
  await shot('plan');
  await say('Each agent is a switch. Paths lists every link. Nothing is written until you confirm.');

  await step();
  const confirm = dialog.getByTestId('sync-confirm');
  assert.ok(/^Add \d+ links?$/.test(await confirm.innerText()), `one button says how many: ${await confirm.innerText()}`);
  await confirm.click();
  await assert.hidden(dialog, 'the dialog closes at once, no result screen', 20000);
  await assert.visible(toast.getByText(/^Linked \d+ skills? into /), 'the toast says what was linked');
  await assert.visible(toast.getByRole('button', { name: 'Undo' }), 'with Undo');
  await shot('result');

  await step();
  await page.waitForFunction((n) => { const b = document.querySelector('[data-testid="sync-open"]'); return !b || Number(b.textContent.match(/· (\d+)/)?.[1]) < n; }, before, { timeout: 20000 }).catch(() => {});
  const after = await missing();
  assert.ok(after < before, `missing links went down: ${before} → ${after}`);
  await say(after === 0 ? `All ${before} links made. Nothing missing.` : `${before - after} links made. ${after} still missing.`);
  await shot('after');
});
