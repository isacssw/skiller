import fs from 'node:fs';
import path from 'node:path';
import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '01',
  title: 'First launch: from opening Skiller to a first real result',
  who: 'A developer with a library of agent skills, opening Skiller for the first time.',
  goal: 'Find out, in minutes, whether their agent actually picks up a skill they use.',
  preconditions: 'The sample home: 14 skills, a month of Claude Code and Codex sessions, Claude Code installed. Skiller has never run here.',
  steps: [
    'Open Skiller: the tour opens on your skills, counted, and which ones your agents loaded in the last 30 days. Click Continue.',
    'Your agent: Claude Code is picked. Click Connect Claude Code.',
    'Test a skill (Does your agent use it?): your most used skill is picked. Click Draft 6 prompts.',
    'Six requests: three it should use the skill for, three it should leave it alone. Run shows its limits. Click Run.',
    'The score. Click Open bald-mode to see it on the skill.',
  ],
  expected: [
    'The tour counts 14 skills and names the ones your agents used most, most used first.',
    'Connect makes Claude Code the agent in Settings › Agent.',
    'Run checks each prompt in a sandbox, then shows a score like 4/6.',
    'The tour ends on the skill\'s Test tab with the same score, in under 10 minutes from launch.',
  ],
  checks: [
    'Nothing runs before Run; Run says its limits first (≤ 2 min each · ≤ $1).',
    'The skill folder is not changed by the check.',
    'Each prompt shows what the agent did: used it, missed it or left it alone.',
  ],
};

// The tour stays on; the scripted agent plays Claude Code, the agent most people have (as journeys/onboarding.mjs).
export const seed = ({ home }) => {
  reseedDemo(home, { tour: true });
  const file = path.join(home, '.skiller/agent.json');
  const scripted = JSON.parse(fs.readFileSync(file, 'utf8')).agents?.find((a) => a.id === 'fake');
  const nowhere = (id, name) => ({ id, name, command: `/nonexistent/${id}`, needs: `/nonexistent/${id}`, apiHosts: [] });
  fs.writeFileSync(file, JSON.stringify({ agents: [{ ...scripted, id: 'claude', name: 'Claude Code' }, nowhere('codex', 'Codex'), nowhere('gemini', 'Gemini CLI'), nowhere('opencode', 'OpenCode')] }));
};

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const started = Date.now();
  const tour = page.getByTestId('tour');
  const primary = page.getByTestId('tour-primary');
  const at = (s) => page.locator(`[data-testid="tour"][data-step="${s}"]`);

  await step();
  await assert.visible(at('skills'), 'a first launch opens on the tour, at your skills', 30000);
  await assert.visible(page.getByRole('list', { name: 'Tour steps' }), 'three steps as a rail at the top');
  assert.equal(await page.getByRole('navigation', { name: 'Places' }).count(), 0, 'the app waits behind the tour');
  await assert.visible(tour.getByRole('heading', { level: 1, name: /skills of yours$/ }), 'your skills, counted');
  await assert.visible(page.getByTestId('tour-used-line').getByText(/used in the last 30 days/), 'which your agents used in the last 30 days');
  const first = (await page.getByTestId('tour-used').getByRole('listitem').first().innerText()).replace(/\s+/g, ' ').trim();
  assert.ok(/^bald-mode 4×$/.test(first), `most used first: ${first}`);
  await say('From your Claude Code and Codex session logs, read-only.');
  await shot('your-skills');
  await primary.click();

  await step();
  await assert.visible(at('agents'), 'your agent');
  const claude = page.getByRole('radiogroup', { name: 'Your agent' }).locator('[data-agent="acp:claude"]');
  await claude.getByRole('radio').check();
  await assert.visible(primary.getByText('Connect Claude Code'), 'the button names the agent it connects');
  await shot('your-agent');
  await primary.click();

  await step();
  await assert.visible(at('check'), 'Test a skill');
  await assert.visible(tour.getByText('Does your agent use it?', { exact: true }), 'Does your agent use it?');
  const picks = page.getByRole('radiogroup', { name: 'Skill to check' });
  assert.equal(await picks.getByRole('radio', { name: /bald-mode/ }).isChecked(), true, 'the most used skill, bald-mode, is picked');
  await shot('check-pick');
  await primary.click();

  await step();
  await assert.visible(page.getByTestId('tour-prompts'), 'the agent drafts six prompts', 30000);
  assert.equal(await page.getByTestId('tour-prompts').getByRole('listitem').count(), 6, 'six prompts');
  await assert.visible(page.getByTestId('tour-cap').getByText(/^≤ 2 min each · ≤ \$1 · Claude Code$/), 'Run says its limits first');
  await shot('prompts');
  await primary.click();
  await assert.visible(page.getByTestId('tour-score'), 'one Run: a score', 60000);

  await step();
  const score = (await page.getByTestId('tour-score').innerText()).trim();
  assert.ok(/^\d\/6$/.test(score), `the first real result: ${score}`);
  await assert.visible(page.getByTestId('tour-split').getByText(/^Used it \d of 3 times it should · left it alone \d of 3 times it shouldn't$/), 'the split, in a sentence');
  await shot('score');
  await primary.click();
  await assert.hidden(tour, 'the tour ends');
  const detail0 = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.visible(detail0.getByRole('tab', { name: 'Test', selected: true }), 'it opens bald-mode on its Test tab');
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.visible(detail.getByTestId('check-score').getByText(score), 'on bald-mode\'s Test tab, with the same score');
  const minutes = (Date.now() - started) / 60000;
  assert.ok(minutes < 10, `launch to first result in ${minutes.toFixed(1)} min`);
  await say(`Your agent uses bald-mode ${score}, ${Math.max(1, Math.round(minutes))} min after launch. Open a prompt for its transcript.`, 3500);
  await shot('skill-check');
});
