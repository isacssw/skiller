// The first-launch tour as a person takes it, paced to be watched (VERIFY_TOUR=1, ideally VERIFY_VIDEO=native): the
// welcome, your agent, the skills reveal, hands off, how evals run, a first eval, Eval Studio drafting it. The pauses are
// for the viewer; journeys/onboarding.mjs is the proof.
import fs from 'node:fs';
import path from 'node:path';

export default async ({ page, assert, shot, run }) => {
  if (process.env.VERIFY_TOUR !== '1') return assert.inconclusive('needs VERIFY_TOUR=1');
  // As journeys/onboarding.mjs: Claude Code is played by the scripted agent, the other built-in agents point at nothing.
  const agentFile = path.join(run.dir, 'home/.skiller/agent.json');
  const scripted = JSON.parse(fs.readFileSync(agentFile, 'utf8')).agents?.find((a) => a.id === 'fake');
  // T3 Code: a stand-in at SKILLER_T3 that the tour finds and nothing runs.
  const t3 = path.join(run.dir, 't3-stand-in/t3');
  fs.mkdirSync(path.dirname(t3), { recursive: true });
  fs.writeFileSync(t3, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const none = (id, name) => ({ id, name, command: `/nonexistent/${id}`, needs: `/nonexistent/${id}`, apiHosts: [] });
  fs.writeFileSync(agentFile, JSON.stringify({ agents: [{ ...scripted, id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex', command: 'codex-acp', needs: '/bin/sh', apiHosts: [] }, none('gemini', 'Gemini CLI'), none('opencode', 'OpenCode')] }));
  const step = (s) => page.locator(`[data-testid="tour"][data-step="${s}"]`);
  const beat = (ms) => page.waitForTimeout(ms);
  await assert.visible(step('welcome'), 'the welcome');
  await beat(3200);
  await page.getByTestId('tour-primary').click();
  await assert.visible(step('agents'), 'then your agent');
  await beat(2200);
  const choices = page.getByRole('radiogroup', { name: 'Your agent' });
  if (await choices.locator('[data-agent="t3"]').getAttribute('data-ready') === 'true') {
    await choices.locator('[data-agent="t3"]').getByRole('radio').check();
    await beat(2000);
  }
  await choices.locator('[data-agent="acp:claude"]').getByRole('radio').check();
  await beat(1600);
  for (const [s, ms] of [['skills', 3800], ['hands-off', 4200], ['trials', 3800]]) {
    await page.getByTestId('tour-primary').click();
    await assert.visible(step(s), `then ${s}`);
    await beat(ms);
  }
  await page.getByTestId('tour-primary').click();
  await assert.visible(step('first-eval'), 'then the first eval');
  await beat(1600);
  await page.getByRole('radio', { name: 'architect' }).check();
  await beat(1200);
  await page.getByRole('radio', { name: 'bald-mode' }).check();
  await beat(1400);
  await page.keyboard.press('Enter');
  await assert.visible(page.getByRole('heading', { name: 'Eval Studio · bald-mode' }), 'Eval Studio drafts its eval', 15000);
  await beat(4000);
  await shot('end');
};
