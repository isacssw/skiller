import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '03',
  title: 'See which skills your agents actually use',
  who: 'A developer with skills spread over Claude Code, Codex, Cursor and Antigravity.',
  goal: 'See all their skills in one place, which ones get used, and which agent loads which.',
  preconditions: 'The sample home: 14 skills across four agents, and a month of Claude Code and Codex sessions.',
  steps: [
    'Open Skills: it counts yours, with a strip: Used, Not used, Tested.',
    'Rows rank by use: the Used column says how many sessions loaded each skill.',
    'Click Not used: the skills no agent loaded in 30 days.',
    'Pick an agent in the Agent filter: the skills that agent loads.',
    'Open Settings › Folders: the agent folders Skiller reads.',
    'Press ⌘K, type "archi" and press Enter.',
  ],
  expected: [
    'The strip says 4 used and 10 not used; bald-mode leads at 4×.',
    'Not used lists those 10 skills; clicking it again shows all 14.',
    'The Agent filter lists Antigravity\'s two skills.',
    '⌘K opens architect in Skills.',
  ],
  checks: [
    'The ⓘ on Used says the numbers come from session logs on this Mac, read-only.',
    'Settings lists each folder with ~ for the home folder.',
    'Not used is the only number in red.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const rows = table.locator('tbody tr[data-skill]');
  const text = async (id) => (await page.getByTestId(id).innerText()).trim();

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(page.getByTestId('skill-summary').getByText(/^14 of yours$/), 'Skills: 14 of yours', 30000);
  assert.equal(await text('strip-used-number'), '4', 'Used: 4');
  assert.equal(await text('strip-quiet-number'), '10', 'Not used: 10');
  assert.equal(await text('strip-checked-number'), '0', 'Tested: none yet');
  await shot('skills-home');

  await step();
  const top = await rows.evaluateAll((r) => r.slice(0, 4).map((x) => x.getAttribute('aria-label')));
  assert.equal(top.join(' '), 'bald-mode architect tdd grill-me', 'most used first');
  await assert.visible(table.getByRole('row', { name: 'bald-mode' }).getByTestId('used-cell').getByText('4×'), 'bald-mode: 4×');
  await say('Counted from your Claude Code and Codex session logs on this Mac. Read-only.');

  await step();
  await page.getByTestId('strip-quiet').click();
  assert.equal(await rows.count(), 10, 'the 10 not used');
  await shot('not-used');
  await page.getByTestId('strip-quiet').click();
  assert.equal(await rows.count(), 14, 'again: all 14');

  await step();
  await page.getByLabel('Agent').selectOption({ label: 'Antigravity' });
  await assert.visible(table.getByRole('row', { name: 'api-docs-writer' }), 'Antigravity: api-docs-writer');
  await assert.visible(table.getByRole('row', { name: 'release-notes' }), 'Antigravity: release-notes');
  await shot('agent-filter');
  await page.getByLabel('Agent').selectOption({ label: 'All agents' });

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  const folders = page.getByRole('region', { name: 'Agent folders' });
  await folders.locator('summary').click(); // the table sits behind one disclosure
  for (const f of ['~/.agents/skills', '~/.claude/skills', '~/.codex/skills', '~/.cursor/skills', '~/.gemini/config/skills']) {
    await assert.visible(folders.getByText(f, { exact: true }).first(), `Settings lists ${f}`);
  }
  await shot('settings-folders');

  await step();
  await nav(page, 'Skills').click();
  await page.keyboard.press('Meta+k');
  const jump = page.getByRole('dialog', { name: 'Quick jump' });
  await jump.getByLabel('Jump to').fill('archi');
  await page.keyboard.press('Enter');
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }).getByRole('heading', { name: 'architect' }), '⌘K opens architect');
  await shot('architect');
});
