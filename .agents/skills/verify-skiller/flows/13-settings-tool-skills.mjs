import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '13',
  title: 'Show the skills that came with your tools',
  who: 'A developer who wants to see the built-in and plugin skills their agents ship with, next to their own.',
  goal: 'Turn on tool and system skills in Settings and browse them, read-only, grouped by tool.',
  preconditions: 'The sample home: plugin skills (figma-use, pdf), built-ins (Codex\'s skill-creator, Antigravity\'s browser-use) and claude.ai synced skills.',
  steps: [
    'Open Skills: only your own skills are listed.',
    'Open Settings › Folders and read "Skills shown".',
    'Switch on Plugins, Built into the tools and Synced from claude.ai.',
    'Back in Skills, switch Whose to From tools.',
    'Click skill-creator: it is read-only, with no Edit or Delete.',
    'Switch the three kinds off in Settings again.',
  ],
  expected: [
    'By default only your skills are listed, with no Whose switch.',
    'With the kinds on, Whose shows Yours and From tools; From tools groups skills under "Came with <tool>".',
    'A tool\'s skill has a lock mark, no Edit, no Ask the agent and no Delete; it never shows DRIFT or a clash.',
    'Switching them off hides them again.',
  ],
  checks: [
    '"Yours" is always shown: a line, not a switch.',
    'Each heading counts its skills.',
    'Antigravity\'s built-in skill is listed under Antigravity.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  const whose = page.getByRole('radiogroup', { name: 'Whose' });
  const shown = page.getByRole('region', { name: 'Skills shown' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const kinds = [/^Plugins/, /^Built into the tools/, /^Synced from claude\.ai/];

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(row('architect'), 'your skills are listed', 30000);
  assert.equal(await whose.count(), 0, 'no Whose switch by default');
  assert.equal(await row('figma-use').count(), 0, 'no tool skills by default');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  await assert.visible(shown.getByText(/^Yours · \d+ · always shown$/), 'Yours is always shown');
  assert.equal(await shown.getByRole('switch', { name: /^Yours/ }).count(), 0, 'a line, not a switch: it can\'t be turned off');
  for (const kind of kinds) await assert.visible(shown.getByRole('switch', { name: kind, checked: false }), `${kind}: a switch, off by default`);
  await shot('skills-shown');

  await step();
  for (const kind of kinds) await shown.getByRole('switch', { name: kind }).check();
  await shot('ticked');

  await step();
  await nav(page, 'Skills').click();
  await whose.getByRole('radio', { name: /^From tools/ }).click();
  await assert.visible(page.getByTestId('harness-heading').filter({ hasText: /Came with Claude Code/ }), 'grouped: Came with Claude Code');
  await assert.visible(page.getByTestId('harness-heading').filter({ hasText: /Came with Codex/ }), 'Came with Codex');
  await assert.visible(page.getByTestId('harness-heading').filter({ hasText: /Came with Antigravity/ }), 'Came with Antigravity');
  await assert.visible(row('browser-use'), 'Antigravity\'s browser-use is listed');
  await shot('from-tools');

  await step();
  await row('skill-creator').first().click();
  await assert.visible(detail.getByRole('region', { name: 'Built-in skill' }), 'skill-creator is a built-in skill');
  assert.equal(await detail.getByRole('button', { name: /Edit SKILL\.md|Ask (the )?agent/ }).count(), 0, 'no Edit and no Ask the agent');
  assert.equal(await detail.locator('summary').filter({ hasText: /Skill actions/ }).count(), 0, 'no ⋯ menu, so no Delete');
  await shot('built-in');
  await page.keyboard.press('Escape');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  for (const kind of kinds) await shown.getByRole('switch', { name: kind }).uncheck();
  await nav(page, 'Skills').click();
  await assert.visible(row('architect'), 'Skills is back', 30000);
  await assert.hidden(whose, 'switched off: the Whose switch goes away', 15000);
  await assert.hidden(row('figma-use'), 'and the tool skills with it', 15000);
  await say('Only your skills again.');
});
