import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '05',
  title: 'Browse, filter and inspect skills',
  who: 'A developer who wants to know what a skill does, where it came from and which agents load it.',
  goal: 'Find a skill quickly and read its source, its SKILL.md, what it calls, which agents load it and its history.',
  preconditions: 'The sample home.',
  steps: [
    'Open Skills: one row per skill, with flags like "lock out of date" or "same name ×2".',
    'Type "sql" in Search.',
    'Clear Search and pick Agent: Antigravity.',
    'Reset Agent to All agents and open More › No source.',
    'Close More and click architect.',
    'Read its Skill tab: the SKILL.md as the agent reads it, and what it calls.',
    'Open the Agents tab: each agent\'s install and the copy on disk.',
    'Back on Skill, unfold History, then press Escape.',
  ],
  expected: [
    'Search and the filters narrow the list as you type or pick.',
    'architect\'s source is its git remote, as owner/repo.',
    'Agents shows Claude Code and ~/.agents linking to the one copy.',
    'History says Skiller hasn\'t changed architect yet.',
  ],
  checks: [
    'Flags are short words, not error colours.',
    'No source explains why a skill has no source.',
    'Escape closes the drawer and returns focus to the list.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const rows = table.locator('tbody tr');
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(row('architect'), 'architect is listed', 30000);
  await assert.visible(row('tdd').getByText('lock out of date'), 'tdd is flagged lock out of date');
  await assert.visible(row('handoff').getByText('same name ×2'), 'handoff is flagged same name ×2');
  await shot('skills');

  await step();
  await page.getByLabel('Search skills').fill('sql');
  await assert.visible(row('sql-migration-check'), 'Search finds sql-migration-check');
  assert.equal(await rows.count(), 1, 'and only it');

  await step();
  await page.getByLabel('Search skills').fill('');
  await page.getByLabel('Agent').selectOption({ label: 'Antigravity' });
  await assert.visible(row('api-docs-writer'), 'Antigravity: api-docs-writer');
  await assert.visible(row('release-notes'), 'Antigravity: release-notes');
  await shot('agent-filter');

  await step();
  await page.getByLabel('Agent').selectOption({ label: 'All agents' });
  await page.locator('summary', { hasText: /^More/ }).click();
  await page.getByRole('switch', { name: /^No source/ }).check();
  await assert.visible(page.getByTestId('no-source-note'), 'No source says why');
  await assert.visible(row('orphan'), 'orphan has no recorded source');
  await shot('no-source');
  await page.getByRole('switch', { name: /^No source/ }).uncheck();

  await step();
  await page.locator('summary', { hasText: /^More/ }).click();
  await row('architect').click();
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'architect opens');
  await assert.visible(detail.getByTestId('drawer-source').getByText('example/stack', { exact: true }), 'its source is the git remote, as owner/repo');

  await step();
  assert.equal((await detail.getByRole('tab').allTextContents()).join(', '), 'Skill, Test, Agents', 'three tabs: Skill, Test, Agents');
  await assert.visible(detail.getByRole('tab', { name: 'Skill', selected: true }), 'it opens on Skill');
  await assert.visible(detail.getByLabel('SKILL.md').getByText(/Name the boundary the change crosses/), 'the SKILL.md shows');
  await assert.visible(detail.getByTestId('called-by').getByText(/^Called by .*bald-mode/), 'and which skills call it');
  await shot('content');

  await step();
  await detail.getByRole('tab', { name: 'Agents' }).click();
  await detail.getByTestId('copy').getByText(/^Changed /).click();
  await assert.visible(detail.getByText(/Claude Code · user · symlink/), 'Claude Code install: a link');
  await assert.visible(detail.getByText(/~\/\.agents · user · symlink/), '~/.agents install: a link');
  await shot('installs');

  await step();
  await detail.getByRole('tab', { name: 'Skill' }).click();
  await detail.locator('summary').filter({ hasText: /^History$/ }).click();
  await assert.visible(detail.getByTestId('history-empty'), 'History, folded under Skill: No changes yet');
  await say('Skiller records every change it makes here, with Undo.');
  await page.keyboard.press('Escape');
  await assert.hidden(detail, 'Escape closes the detail');
});
