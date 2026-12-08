import fs from 'node:fs';
import path from 'node:path';
import { reseedDemo } from './demo-home.mjs';
import { exactly, flow, nav } from './lib.mjs';

export const useCase = {
  id: '02',
  title: 'See the skills of every agent on the Mac',
  who: 'A developer who uses several coding agents: Claude Code, Codex, Cursor and Antigravity.',
  goal: 'See all their skills in one place, and which agent can load which skill.',
  preconditions: 'Skills in ~/.agents/skills (shared), ~/.claude/skills, ~/.codex/skills, ~/.cursor/skills and ~/.gemini/config/skills.',
  steps: [
    'Open Skiller: the Overview counts the skills of yours it found.',
    'Read "Loaded by your agents": how many of your skills every agent can load.',
    'Read the Agents bars: one per agent, with how many of your skills it loads.',
    'Open Settings › Folders: the agent folders Skiller reads.',
    'Add a skill to Antigravity\'s folder outside Skiller, then click Rescan.',
    'Click the Antigravity bar to list the skills it is missing.',
  ],
  expected: [
    'The Overview counts 14 skills of yours across the four agents.',
    'Each agent has a bar: Claude Code 9/14, Codex 9/14, Cursor 12/14, Antigravity 2/14.',
    'After Rescan the new skill is counted (15) without restarting.',
    'Clicking a bar opens Skills filtered to that agent\'s missing skills.',
  ],
  checks: [
    'Cursor and Antigravity are counted, not shown as "not checked".',
    'Settings lists each folder with ~ for the home folder.',
    'The numbers on the bars match the list Skills shows after the click.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say, run }) => {
  const summary = page.getByTestId('overview-summary');
  const coverage = page.getByRole('region', { name: 'Agent coverage' });

  await step();
  await assert.visible(summary.getByText(/^14 skills of yours/), 'the Overview counts 14 skills of yours', 30000);
  await shot('overview');

  await step();
  await assert.visible(page.getByTestId('tile-reach-number'), 'Loaded by your agents shows a number');
  await say('0 of 14: no single skill is loaded by all four agents yet. Antigravity only reads its own folder.');

  await step();
  for (const [agent, text] of [['claude-code', '9/14'], ['codex', '9/14'], ['cursor', '12/14'], ['antigravity', '2/14']]) {
    await assert.visible(coverage.getByTestId(`coverage-${agent}`).getByText(text), `${agent} loads ${text}`);
  }
  await coverage.scrollIntoViewIfNeeded();
  await shot('agent-bars');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  const folders = page.getByRole('region', { name: 'Agent folders' });
  for (const f of ['~/.agents/skills', '~/.claude/skills', '~/.codex/skills', '~/.cursor/skills', '~/.gemini/config/skills']) {
    await assert.visible(folders.getByText(f, { exact: true }).first(), `Settings lists ${f}`);
  }
  await shot('settings-folders');

  await step('Done outside Skiller: a SKILL.md in ~/.gemini/config/skills/changelog-check/');
  const dir = path.join(run.dir, 'home/.gemini/config/skills/changelog-check');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: changelog-check\ndescription: "Check that a user-facing change adds a CHANGELOG line."\n---\n\n# changelog-check\n\nLook for a line under Unreleased.\n');
  await nav(page, 'Overview').click();
  await page.getByRole('button', { name: 'Rescan' }).click();
  await assert.visible(summary.getByText(/^15 skills of yours/), 'after Rescan: 15 skills of yours', 30000);
  await assert.visible(coverage.getByTestId('coverage-antigravity').getByText('3/15'), 'Antigravity now loads 3/15');

  await step();
  await coverage.getByRole('button', { name: /^Antigravity 3 of 15/ }).click();
  const rows = page.getByRole('table', { name: 'Skills' }).locator('tbody tr');
  await assert.visible(page.getByTestId('skills-focus'), 'Skills opens focused on what Antigravity is missing');
  assert.equal(await rows.count(), 12, 'the 12 skills Antigravity does not load');
  await shot('antigravity-missing');
  await say('From here, Sync missing links them into Antigravity\'s folder (see flow 10).');
  void exactly;
});
