// The first-launch tour (run with VERIFY_TOUR=1, so the seed leaves it on): your skills, counted and ranked by
// how often your agents loaded them; your agent, connected; then "Does your agent use it?" (step 3, Test a skill) on your most used skill: six prompts
// drafted, one Run, a real score, and the tour ends on that skill's Test tab. A restart resumes where it was; done, it
// stays closed; Settings › General starts it again and Esc skips it. Then the edge states on the same scratch home: no
// agents and no skills, a skill folder Skiller can't read, and no agent to run the check. Scripted agent, offline.
import fs from 'node:fs';
import path from 'node:path';
import { fadedText } from './contrast.mjs';

export default async ({ page, assert, shot, run, relaunch }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only');
  if (process.env.VERIFY_TOUR !== '1') return assert.inconclusive('needs VERIFY_TOUR=1, so the seed leaves the tour on');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to touch ${home}`);
  const tour = () => page.getByTestId('tour');
  const at = async (step, what) => assert.ok(await page.locator(`[data-testid="tour"][data-step="${step}"]`).waitFor({ timeout: 10000 }).then(() => true, () => false), what);
  const heading = (name) => tour().getByRole('heading', { level: 1, name });
  const primary = () => page.getByTestId('tour-primary');
  // Wait for the entrance to finish (the reveal staggers), so a shot shows the settled step, not a frame of it.
  const settle = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), null, { timeout: 8000 }).catch(() => {});
  const writeTour = (state, step) => fs.writeFileSync(path.join(home, '.skiller/onboarding.json'), JSON.stringify({ version: 1, state, step }));
  // Skiller's built-in agents pointed at nothing, so a real Claude Code, Codex, Gemini CLI or OpenCode on this Mac never
  // counts or runs; the scripted agent is the one that can. T3 Code is a stand-in at SKILLER_T3 (control-skiller.mjs)
  // that the tour finds but nothing runs: here it is, then on the empty Mac it isn't.
  const t3 = path.join(run.dir, 't3-stand-in/t3');
  const t3Here = (here) => {
    if (!here) return fs.rmSync(path.dirname(t3), { recursive: true, force: true });
    fs.mkdirSync(path.dirname(t3), { recursive: true });
    fs.writeFileSync(t3, '#!/bin/sh\necho "a stand-in: the tour drive never runs T3 Code" >&2\nexit 1\n', { mode: 0o755 });
  };
  t3Here(true);
  const agentFile = path.join(home, '.skiller/agent.json');
  const scripted = JSON.parse(fs.readFileSync(agentFile, 'utf8')).agents?.find((a) => a.id === 'fake');
  const NO_CLAUDE = { id: 'claude', name: 'Claude Code', command: '/nonexistent/claude-agent-acp', needs: '/nonexistent/claude', cli: 'claude', apiHosts: [] };
  const NOBODY = [NO_CLAUDE, ...['codex', 'gemini', 'opencode'].map((id) => ({ id, name: { codex: 'Codex', gemini: 'Gemini CLI', opencode: 'OpenCode' }[id], command: `/nonexistent/${id}`, needs: `/nonexistent/${id}`, apiHosts: [] }))];
  // The happy path as most people meet it: Claude Code is here (played by the scripted agent, so nothing real runs) and
  // nobody has chosen an agent (agent.json names no backend; T3 Code, here, is only the default), so the step asks.
  const CLAUDE = scripted && { ...scripted, id: 'claude', name: 'Claude Code' };
  // Codex is here but without its adapter (its CLI stands in as /bin/sh; codex-acp isn't on PATH): it says what to install.
  const CODEX_NO_ADAPTER = { id: 'codex', name: 'Codex', command: 'codex-acp', needs: '/bin/sh', apiHosts: [] };
  fs.writeFileSync(agentFile, JSON.stringify({ agents: [...(CLAUDE ? [CLAUDE] : [NO_CLAUDE]), CODEX_NO_ADAPTER, ...NOBODY.slice(2)] }));

  const t0 = Date.now();
  await at('skills', 'a fresh home opens on your skills');
  await assert.visible(page.getByRole('list', { name: 'Tour steps' }), 'and the steps as a rail at the top');
  assert.equal(await page.getByRole('list', { name: 'Tour steps' }).getByRole('button').count(), 3, 'three steps');
  assert.equal(await page.getByRole('navigation', { name: 'Places' }).count(), 0, 'the app waits behind the tour: no sidebar yet');
  await assert.visible(heading('8 skills of yours'), 'your 8 skills, counted up');
  await assert.visible(page.getByTestId('tour-used-line').getByText(/^4\s*used in the last 30 days · 4\s*not used$/), 'how many your agents used, and how many they did not, in one line');
  const used = page.getByTestId('tour-used');
  assert.equal(await used.getByRole('listitem').first().innerText().then((t) => t.replace(/\s+/g, ' ').trim()), 'bald-mode 4×', 'most used first: bald-mode 4×');
  assert.ok(/\+\d+ from your tools, hidden$/.test((await page.getByTestId('tour-tools').innerText()).trim()), 'the tools\' skills: counted, and hidden');
  await settle();
  assert.equal(await page.getByTestId('tour-count').textContent(), '8', 'the count lands on 8');
  await shot('01-skills');
  // The tour's own words, its key hint on the primary button included, read at AA as painted (contrast.mjs).
  const faded = await page.evaluate(fadedText);
  assert.ok(faded.length === 0, `the tour has no faded text under AA${faded.length ? ` (${faded.join('; ')})` : ''}`);
  await page.keyboard.press('Enter');

  // --- 2 Your agent: pick the one you use; Connect makes it Settings › Agent's choice.
  await at('agents', 'Continue: your agent');
  await assert.visible(heading('Your agent'), 'it asks for your agent');
  const choices = page.getByRole('radiogroup', { name: 'Your agent' });
  const row = (key) => choices.locator(`[data-agent="${key}"]`);
  await assert.visible(row('acp:claude').getByText('8 skills'), 'Claude Code, with its skill count');
  assert.equal(await choices.getByText(/~\/\./).count(), 0, 'no folder paths on the agent rows');
  assert.equal(await row('acp:claude').getByRole('radio').isChecked(), true, 'Claude Code, here, is picked to start');
  await assert.visible(row('acp:codex').getByTestId('agent-fix').getByText('Install codex-acp to connect Codex.'), 'an agent without its adapter says what to install, on the row');
  await assert.visible(page.getByTestId('tour-agent-note').getByText(/^Runs in a sandbox, never on your files\.$/), 'where it runs: a sandbox, never your files, in one line');
  await assert.ok(await page.evaluate(() => document.activeElement?.tagName === 'H1'), 'focus moves to the step\'s heading');
  await row('t3').getByRole('radio').check();
  await assert.visible(page.getByTestId('tour-t3').getByText('T3 Code drafts the prompts. Claude Code runs them.'), 'T3 Code picked: it drafts, and Claude Code runs the check');
  await row('acp:claude').getByRole('radio').check();
  await assert.visible(primary().getByText('Connect Claude Code'), 'the action names the agent it connects');
  await settle();
  await shot('03-agent');

  // --- Resume: a restart opens the tour where it was; nothing was connected by looking.
  page = await relaunch();
  await at('agents', 'after a restart the tour resumes on the agent step');
  assert.equal(JSON.parse(fs.readFileSync(agentFile, 'utf8')).backend, undefined, 'picking alone changed nothing');
  await page.getByRole('radiogroup', { name: 'Your agent' }).locator('[data-agent="acp:claude"]').getByRole('radio').focus();
  await page.keyboard.press('Enter');
  await at('check', 'Enter on the picked agent connects it: Test a skill');
  await assert.visible(tour().getByRole('button', { name: 'Test a skill (now)' }), 'step 3 is labelled Test a skill');
  await assert.visible(tour().getByText('Does your agent use it?', { exact: true }), 'and asks: Does your agent use it?');
  const saved = JSON.parse(fs.readFileSync(agentFile, 'utf8'));
  assert.equal(`${saved.backend}:${saved.agent}`, 'acp:claude', 'Settings › Agent now has it (agent.json)');

  // --- 3 Test a skill (Does your agent use it?): the most used skill, six prompts, one Run, a score; it ends on that skill's Test tab.
  const picks = page.getByRole('radiogroup', { name: 'Skill to check' });
  await assert.visible(picks.getByRole('radio', { name: /bald-mode/ }), 'skills to check, most used first');
  assert.equal(await picks.getByRole('radio', { name: /bald-mode/ }).isChecked(), true, 'bald-mode picked');
  await assert.visible(page.getByTestId('tour-check-intro').getByText(/^Test your skill: your agent gets three requests it’s for and three it isn’t\. About a minute\.$/), 'what happens and how long, in one line');
  await settle();
  await shot('04-check-pick');
  await primary().click();
  await assert.visible(page.getByTestId('tour-prompts'), 'the agent drafts six prompts', 30000);
  assert.equal(await page.getByTestId('tour-prompts').getByRole('listitem').count(), 6, 'six');
  await assert.visible(page.getByTestId('tour-cap').getByText(/^≤ 2 min each · ≤ \$1 · Claude Code$/), 'Run says its cap and who runs it, before it runs');
  // Change skill goes back to the list and keeps bald-mode's prompts; picking it again shows them.
  await page.getByTestId('tour-change-skill').click();
  await assert.visible(picks, 'Change skill: the list again');
  await assert.hidden(page.getByTestId('tour-prompts'), 'without the prompts under it');
  await picks.getByRole('radio', { name: /bald-mode/ }).click();
  await assert.visible(page.getByTestId('tour-prompts'), 'picked again: its six prompts are kept');
  await settle();
  await shot('05-check-drafted');
  // By keyboard, no click on a skill: Change skill, keep bald-mode focused, press Enter. That runs it, and the list
  // folds away rather than staying over the run.
  await page.getByTestId('tour-change-skill').click();
  await picks.getByRole('radio', { name: /bald-mode/ }).focus();
  await page.keyboard.press('Enter');
  await assert.hidden(picks, 'Enter from the list: the list is gone', 10000);
  await assert.visible(page.getByTestId('tour-score'), 'one Run: a score', 60000);
  const scoreText = await page.getByTestId('tour-score').innerText();
  assert.ok(/^\d\/6$/.test(scoreText), `the first real result: ${scoreText}`);
  await assert.visible(page.getByTestId('tour-split').getByText(/^Used it \d of 3 times it should · left it alone \d of 3 times it shouldn't$/), 'the split, in numbers');
  await assert.visible(primary().getByText('Open bald-mode'), 'the action opens the skill');
  const minutes = (Date.now() - t0) / 60000;
  assert.ok(minutes < 10, `Skills to first result in ${minutes.toFixed(1)} min (under 10)`);
  assert.equal(await page.locator('[data-testid="tour-result"][data-cut]').count(), 1, 'the score you watched run lands with the cut');
  await settle();
  await shot('06-check-result');
  // A restart reopens the tour on that result: a score it already had shows still, without the cut again.
  page = await relaunch();
  await assert.visible(page.getByTestId('tour-score').getByText(scoreText), 'after a restart the tour shows the same score', 20000);
  assert.equal(await page.locator('[data-testid="tour-result"][data-cut]').count(), 0, 'still: no cut for a score you didn\'t just watch');
  await primary().click();
  await assert.hidden(tour(), 'the tour is over');
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.visible(detail.getByRole('heading', { name: 'bald-mode' }), 'it opens bald-mode');
  await assert.visible(detail.getByRole('tab', { name: 'Test', selected: true }), 'the tour ends on Test');
  await assert.visible(detail.getByTestId('check-score').getByText(scoreText), 'on its Test tab, with the same score');
  await shot('07-skill-check');

  // --- Done stays done; Settings starts it over; Esc skips.
  page = await relaunch();
  await assert.visible(page.getByTestId('sessions-answer'), 'a restart after the tour opens Sessions: this home has session logs');
  assert.equal(await tour().count(), 0, 'not the tour');
  await page.getByRole('button', { name: 'Settings' }).click();
  await assert.visible(page.getByRole('region', { name: 'Tour' }), 'Settings › General has the tour');
  await page.getByRole('region', { name: 'Tour' }).getByRole('button', { name: 'Take the tour' }).click();
  await at('skills', 'Take the tour starts again at Skills');
  await page.keyboard.press('Escape');
  await assert.visible(page.getByTestId('skills-strip'), 'Esc skips it, to Skills');
  await assert.visible(page.getByText('Tour skipped · Settings › General', { exact: true }), 'and says so');
  await shot('08-skipped');

  // --- Edge: no agents, no skills.
  for (const entry of fs.readdirSync(home)) fs.rmSync(path.join(home, entry), { recursive: true, force: true });
  fs.mkdirSync(path.join(home, '.skiller'), { recursive: true });
  fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'claude', agents: NOBODY }));
  t3Here(false);
  writeTour('active', 'agents');
  page = await relaunch();
  await assert.visible(page.getByTestId('tour-no-folders').getByText('No skills yet.', { exact: true }), 'an empty home: no skills yet');
  assert.equal(await page.getByRole('radiogroup', { name: 'Your agent' }).getByRole('radio', { disabled: false }).count(), 0, 'and no agent that can run here');
  await assert.visible(page.getByTestId('tour-install').getByText(/Install Claude Code and sign in once with/), 'so it says what to install');
  await assert.visible(page.getByTestId('tour-install').getByRole('button', { name: 'Open Agent settings' }), 'with Agent settings beside Look again');
  assert.equal(await primary().textContent().then((t) => t.startsWith('Continue anyway')), true, 'and it can go on anyway');
  await settle();
  await shot('09-no-agents');

  // --- Edge: T3 Code is here but nothing can run the check; then connecting fails.
  t3Here(true);
  await page.getByTestId('tour-install').getByRole('button', { name: 'Look again' }).click();
  await assert.visible(page.getByTestId('tour-t3').getByText('T3 Code drafts the prompts. No agent on this Mac can run them yet.'), 'T3 Code found: it can draft, and nothing can run the check');
  const skillerDir = path.join(home, '.skiller');
  fs.chmodSync(skillerDir, 0o555);
  try {
    await primary().click();
    await assert.visible(page.getByTestId('tour-connect-failed').getByText('Couldn’t save your agent choice. Check permissions for ~/.skiller in Finder › Get Info, then connect again.'), 'a connect that can\'t be saved says what to do');
    await at('agents', 'and stays on the step');
    await settle();
    await shot('10-connect-failed');
  } finally {
    fs.chmodSync(skillerDir, 0o755);
  }
  await primary().click();
  await at('check', 'connected: the check step');
  await assert.visible(heading('Add your first skill'), 'with no skills: add one first');
  await assert.visible(primary().getByText('Add a skill'), 'and offers Add a skill');
  await settle();
  await shot('11-check-no-skills');
  await primary().click();
  await assert.visible(page.getByRole('dialog', { name: /Add/ }), 'which opens + Add skill');
  await page.keyboard.press('Escape');
  writeTour('active', 'skills');
  page = await relaunch();
  await assert.visible(heading('No skills yet'), 'the skills step on an empty home: no skills yet');
  await assert.visible(primary().getByText('Add a skill'), 'with Add a skill right there');
  await shot('12-no-skills');

  // --- Edge: a skill folder Skiller may not read.
  const blocked = path.join(home, '.claude/skills');
  fs.mkdirSync(path.join(blocked, 'mine'), { recursive: true });
  fs.writeFileSync(path.join(blocked, 'mine/SKILL.md'), '---\nname: mine\ndescription: Mine.\n---\n');
  fs.chmodSync(blocked, 0o000);
  writeTour('active', 'agents');
  try {
    page = await relaunch();
    await assert.visible(page.getByTestId('tour-denied').getByText(/Check folder permissions in Finder › Get Info, then look again\./), 'a folder it can\'t read says what to do');
    await settle();
    await shot('13-denied');
  } finally {
    fs.chmodSync(blocked, 0o755);
  }
  await tour().getByRole('button', { name: 'Look again' }).click();
  await assert.hidden(page.getByTestId('tour-denied'), 'allowed again, Look again reads it');

  // --- Edge: no agent can run the check: the step says why and opens Agent settings.
  t3Here(false);
  fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'codex', agents: NOBODY }));
  writeTour('active', 'check');
  page = await relaunch();
  await assert.visible(page.getByTestId('tour-check-blocked'), 'no agent: the check says why it can\'t run', 15000);
  await assert.visible(primary().getByText('Open Agent settings'), 'and offers Agent settings');
  await settle();
  await shot('14-check-no-agent');
  await primary().click();
  await assert.visible(page.getByRole('region', { name: 'Built-in agent' }), 'which opens Settings › Agent');
};
