// The first-launch tour (run with VERIFY_TOUR=1, so the seed leaves it on): welcome, your agent, the skills reveal, hands
// off, how evals run, a first eval that opens Eval Studio drafting; a restart resumes where it was; done, it stays
// closed; Settings › General starts it again and Esc skips it. Then the edge states on the same scratch home: no agents
// and no skills, a skill folder Skiller can't read, and no agent to draft. Scripted agent, scratch home, offline.
import fs from 'node:fs';
import path from 'node:path';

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

  // --- 1 Welcome: the mark, the name, one line; Begin.
  await assert.visible(heading('Skiller'), 'a home Skiller has never used opens on the welcome');
  await assert.visible(tour().getByText(/Skills are the instructions your coding agents load\.\s*Skiller finds yours and proves they work\./), 'what a skill is and what Skiller is for, in two short lines');
  await assert.visible(page.getByRole('list', { name: 'Tour steps' }), 'and the steps as a rail at the top');
  assert.equal(await page.getByRole('navigation', { name: 'Places' }).count(), 0, 'the app waits behind the tour: no sidebar yet');
  await settle();
  await shot('01-welcome');
  await page.keyboard.press('Enter');

  // --- 2 Your agent: pick the one you use; each says where its skills come from; Connect makes it Settings › Agent's choice.
  await at('agents', 'Enter begins: the agent step');
  await assert.visible(heading('Your agent'), 'it asks for your agent');
  const choices = page.getByRole('radiogroup', { name: 'Your agent' });
  const row = (key) => choices.locator(`[data-agent="${key}"]`);
  await assert.visible(row('acp:claude').getByText('~/.claude/skills'), 'Claude Code, with the folder its skills come from');
  await assert.visible(row('acp:claude').getByText('8 skills'), 'and the skills it loads');
  assert.equal(await row('acp:claude').getByRole('radio').isChecked(), true, 'Claude Code, here, is picked to start');
  await assert.visible(row('acp:codex').getByText('needs an adapter'), 'an agent here without its adapter says so');
  await assert.visible(row('acp:codex').getByTestId('agent-fix').getByText('Install codex-acp to connect Codex.'), 'and what to install, on the row, not only on hover');
  await assert.visible(row('acp:codex').getByText('· also ~/.agents'), 'Codex loads ~/.agents too');
  await assert.visible(row('t3').getByText('Runs Claude Code, Codex and more. Your skills are theirs.'), 'T3 Code says it runs other agents, whose skills are yours');
  const others = page.getByRole('list', { name: 'Other skill folders' });
  await assert.visible(others.locator('[data-agent="cursor"][data-state="found"]').getByText('8 skills'), 'the folders of agents it can\'t connect to');
  assert.equal(await others.locator('[data-state="absent"]').count(), 0, 'but not folders that aren\'t there');
  await assert.visible(page.getByTestId('tour-agent-note').getByText('Transcripts come from Claude Code’s trials, saved in ~/.skiller.'), 'where transcripts come from');
  await assert.visible(page.getByTestId('tour-agent-note').getByText('Change in Settings › Agent.'), 'and where to change it later, in one line');
  await assert.ok(await page.evaluate(() => document.activeElement?.tagName === 'H1'), 'focus moves to the step\'s heading');
  assert.equal(await choices.getByTestId('agent-connected').count(), 0, 'T3 Code, the default nobody chose, is not shown as Connected');
  {
    await row('t3').getByRole('radio').check();
    await assert.visible(row('t3').getByTestId('t3-folders').getByText('~/.claude/skills · ~/.codex/skills · ~/.agents/skills'), 'picked, T3 Code names the folders its agents load');
    await assert.visible(page.getByTestId('tour-t3').getByText('T3 Code drafts evals. Claude Code runs trials.'), 'T3 Code picked: it drafts, and trials run on an agent Skiller sandboxes');
    await settle();
    await shot('02b-agent-t3');
  }
  await row('acp:claude').getByRole('radio').check();
  await assert.visible(primary().getByText('Connect Claude Code'), 'the action names the agent it connects');
  await settle();
  await shot('02-agent');

  // --- Resume: a restart opens the tour where it was; nothing was connected by looking.
  page = await relaunch();
  await at('agents', 'after a restart the tour resumes on the agent step');
  assert.equal(JSON.parse(fs.readFileSync(agentFile, 'utf8')).backend, undefined, 'picking alone changed nothing');
  await page.getByRole('radiogroup', { name: 'Your agent' }).locator('[data-agent="acp:claude"]').getByRole('radio').focus();
  await page.keyboard.press('Enter');
  await at('skills', 'Enter on the picked agent connects it');
  const saved = JSON.parse(fs.readFileSync(agentFile, 'utf8'));
  assert.equal(`${saved.backend}:${saved.agent}`, 'acp:claude', 'Settings › Agent now has it (agent.json)');

  // --- 3 Skills: the count, the names, what needs you, the tools' skills hidden.
  await assert.visible(heading('8 skills of yours'), 'your 8 skills, counted up');
  await assert.visible(page.getByRole('list', { name: 'Your skills' }).getByText('bald-mode', { exact: true }), 'by name');
  await assert.visible(page.getByTestId('tour-needs').getByText(/^handoff needs you · /), 'what needs you, named, in blood');
  await assert.visible(page.getByTestId('tour-tools').getByText(/\d+ more, hidden · Settings › Folders shows them/), 'the tools\' skills: hidden, and where to show them');
  await settle();
  assert.equal(await page.getByTestId('tour-count').textContent(), '8', 'the count lands on 8');
  await shot('03-skills');

  // --- Back, and the rail.
  await tour().getByRole('button', { name: 'Back' }).click();
  await at('agents', 'Back goes to the step before');
  await assert.visible(page.getByRole('radiogroup', { name: 'Your agent' }).locator('[data-agent="acp:claude"]').getByTestId('agent-connected'), 'where the agent says Connected');
  await assert.visible(primary().getByText('Continue'), 'and goes on without asking again');
  await settle();
  await shot('02c-agent-connected');
  page = await relaunch();
  await assert.visible(page.getByRole('radiogroup', { name: 'Your agent' }).locator('[data-agent="acp:claude"]').getByTestId('agent-connected'), 'after a restart it is still Connected');
  await page.waitForFunction(() => document.querySelector('[data-testid="tour-primary"]')?.disabled === false, null, { timeout: 5000 }).catch(() => {});
  await primary().click();
  await at('skills', 'and Continue returns');
  await page.getByRole('list', { name: 'Tour steps' }).getByRole('button', { name: 'Welcome (done)' }).click();
  await at('welcome', 'a done step on the rail opens it');
  for (const step of ['agents', 'skills', 'hands-off']) {
    // A step's action is ready once what it acts on has loaded (the agent step reads your agents first).
    await page.waitForFunction(() => document.querySelector('[data-testid="tour-primary"]')?.disabled === false, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.press('Enter');
    await page.locator(`[data-testid="tour"][data-step="${step}"]`).waitFor({ timeout: 5000 }).catch(() => {});
  }

  // --- 4 Hands off: draft, you apply, in your skills; a tool's read-only; undo.
  await at('hands-off', 'Enter, step by step: hands off');
  const marks = page.getByTestId('tour-marks');
  await assert.visible(marks.locator('[data-state="draft"]'), 'the draft mark the app uses');
  await assert.visible(marks.getByText('you apply'), 'you apply');
  await assert.visible(marks.locator('[data-state="applied"]').getByText('In your skills'), 'the in-your-skills mark');
  await assert.visible(marks.locator('[data-state="tool"]'), 'a tool\'s skill: read-only');
  await settle();
  await shot('04-hands-off');
  await primary().click();

  // --- 5 How evals run: who runs trials, who drafts.
  await at('trials', 'how evals run');
  await assert.visible(page.getByTestId('tour-runs').getByText('Claude Code'), 'the connected agent runs trials');
  await assert.visible(page.getByTestId('tour-drafts').getByText('Claude Code'), 'and drafts');
  await settle();
  await shot('05-trials');
  await primary().click();

  // --- 6 First eval: pick a skill, Draft its eval opens Eval Studio drafting it.
  await at('first-eval', 'the first eval');
  const picks = page.getByRole('radiogroup', { name: 'Skill to prove' });
  await assert.visible(picks.getByRole('radio', { name: 'bald-mode' }), 'skills to pick from, one that starts a workflow first');
  assert.equal(await picks.getByRole('radio', { name: 'bald-mode' }).isChecked(), true, 'and picked');
  await assert.visible(tour().getByText(/Trials run only after you approve\./), 'it says nothing runs until you approve');
  await settle();
  await shot('06-first-eval');
  await picks.getByRole('radio', { name: 'bald-mode' }).focus();
  await page.keyboard.press('Enter');
  await assert.visible(page.getByRole('heading', { name: 'Eval Studio · bald-mode' }), 'Enter on the picked skill: Eval Studio drafts its eval', 15000);
  await assert.hidden(tour(), 'the tour is over');
  await assert.visible(page.getByRole('complementary', { name: 'Drafting agent' }), 'the agent drafts it');
  await shot('07-eval-studio');

  // --- Done stays done; Settings starts it over; Esc skips.
  page = await relaunch();
  await assert.visible(page.getByTestId('overview-summary'), 'a restart after the tour opens the Overview');
  assert.equal(await tour().count(), 0, 'not the tour');
  await page.getByRole('button', { name: 'Settings' }).click();
  await assert.visible(page.getByRole('region', { name: 'Tour' }), 'Settings › General has the tour');
  await shot('08-settings-tour');
  await page.getByRole('region', { name: 'Tour' }).getByRole('button', { name: 'Take the tour' }).click();
  await assert.visible(heading('Skiller'), 'Take the tour opens it at the welcome');
  await page.keyboard.press('Escape');
  await assert.visible(page.getByTestId('overview-summary'), 'Esc skips it, to the Overview');
  await assert.visible(page.getByText('Tour skipped. Settings › General has it.'), 'and says where it is');
  await shot('09-skipped');

  // --- Edge: no agents, no skills, no agent to draft.
  for (const entry of fs.readdirSync(home)) fs.rmSync(path.join(home, entry), { recursive: true, force: true });
  fs.mkdirSync(path.join(home, '.skiller'), { recursive: true });
  fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'claude', agents: NOBODY }));
  t3Here(false);
  writeTour('active', 'agents');
  page = await relaunch();
  await assert.visible(page.getByTestId('tour-no-folders').getByText('No skill folders yet. Add a skill when the tour ends.'), 'an empty home: no skill folders yet');
  assert.equal(await page.getByRole('radiogroup', { name: 'Your agent' }).getByRole('radio', { disabled: false }).count(), 0, 'and no agent that can run here');
  await assert.visible(page.getByTestId('tour-install').getByText(/Install Claude Code and sign in once with/), 'so it says what to install');
  await assert.visible(page.getByTestId('tour-install').getByRole('button', { name: 'Open Agent settings' }), 'with Agent settings beside Look again');
  assert.equal(await primary().textContent().then((t) => t.startsWith('Continue anyway')), true, 'and it can go on anyway');
  await settle();
  await shot('10-no-agents');

  // --- Edge: T3 Code is here but nothing can run its trials; then connecting fails.
  t3Here(true);
  await page.getByTestId('tour-install').getByRole('button', { name: 'Look again' }).click();
  await assert.visible(page.getByTestId('tour-t3').getByText('T3 Code drafts evals. No agent on this Mac can run trials yet.'), 'T3 Code found: it can draft, and nothing can run trials');
  await assert.visible(page.getByTestId('tour-install'), 'so it still says what to install');
  await settle();
  await shot('10b-t3-no-runner');
  const skillerDir = path.join(home, '.skiller');
  fs.chmodSync(skillerDir, 0o555);
  try {
    await primary().click();
    await assert.visible(page.getByTestId('tour-connect-failed').getByText('Couldn’t save your agent choice. Check permissions for ~/.skiller in Finder › Get Info, then connect again.'), 'a connect that can\'t be saved says what to do');
    await assert.visible(page.getByTestId('tour-connect-failed').getByText('Error details'), 'with the raw error one click away');
    await at('agents', 'and stays on the step');
    await settle();
    await shot('10c-connect-failed');
  } finally {
    fs.chmodSync(skillerDir, 0o755);
  }
  await primary().click();
  await assert.visible(heading('No skills yet'), 'no skills yet');
  await assert.visible(tour().getByRole('button', { name: 'Add a skill' }), 'with Add a skill right there');
  await settle();
  await shot('11-no-skills');
  writeTour('active', 'first-eval');
  page = await relaunch();
  await at('first-eval', 'the first eval, with no skills');
  await assert.visible(heading('Add your first skill'), 'says to add a skill first');
  await assert.visible(page.getByTestId('tour-primary').getByText('Add a skill'), 'and offers Add a skill');
  await settle();
  await shot('12-first-eval-empty');
  await page.getByTestId('tour-primary').click();
  await assert.visible(page.getByRole('dialog', { name: /Add/ }), 'which opens + Add skill');
  await page.keyboard.press('Escape');

  // --- Edge: a skill folder Skiller may not read.
  const blocked = path.join(home, '.claude/skills');
  fs.mkdirSync(path.join(blocked, 'mine'), { recursive: true });
  fs.writeFileSync(path.join(blocked, 'mine/SKILL.md'), '---\nname: mine\ndescription: Mine.\n---\n');
  fs.chmodSync(blocked, 0o000);
  writeTour('active', 'agents');
  try {
    page = await relaunch();
    await assert.visible(page.getByRole('radiogroup', { name: 'Your agent' }).locator('[data-agent="acp:claude"]').getByText('~/.claude/skills'), 'the blocked folder sits on its agent');
    await assert.visible(page.getByTestId('tour-denied').getByText(/Check folder permissions in Finder › Get Info, then look again\./), 'with what to do');
    await settle();
    await shot('13-denied');
  } finally {
    fs.chmodSync(blocked, 0o755);
  }
  await tour().getByRole('button', { name: 'Look again' }).click();
  await assert.hidden(page.getByTestId('tour-denied'), 'allowed again, Look again reads it');

  // --- Edge: the picked agent is gone, another is here: one click makes it the drafter. Claude Code is pointed at
  // nothing, so the real one on this Mac never counts.
  const OPENCODE = scripted && { ...scripted, id: 'opencode', name: 'OpenCode' };
  if (scripted) {
    fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'codex', agents: [...NOBODY.filter((a) => a.id !== 'opencode'), OPENCODE] }));
    writeTour('active', 'trials');
    page = await relaunch();
    await assert.visible(page.getByTestId('tour-drafts').getByText('Nobody yet'), 'the picked agent is gone: nobody drafts');
    await assert.visible(tour().getByText('Codex isn’t on this Mac. OpenCode is.'), 'it says the picked agent is gone, and which one is here');
    await assert.visible(tour().getByRole('button', { name: 'Use OpenCode' }), 'offered in one click');
    await settle();
    await shot('14-offer-agent');
    await tour().getByRole('button', { name: 'Use OpenCode' }).click();
    await assert.visible(page.getByTestId('tour-drafts').getByText('OpenCode'), 'once picked it drafts');
    await assert.visible(page.getByTestId('tour-runs').getByText('OpenCode'), 'and runs trials');
  } else assert.inconclusive('the scripted agent was wiped with the home; the offer is covered by tests/onboarding.test.ts');

  // --- Edge: no agent at all.
  fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'codex', agents: NOBODY }));
  writeTour('active', 'trials');
  page = await relaunch();
  await assert.visible(page.getByTestId('tour-drafts').getByText('Nobody yet'), 'no agent: nobody drafts, in blood');
  await assert.visible(page.getByTestId('tour-runs').getByText('Nobody yet'), 'and nobody runs trials (not the name of an agent that is gone)');
  await assert.visible(tour().getByRole('button', { name: 'Look again' }), 'with what to install and Look again');
  await settle();
  await shot('15-no-agent');
  await primary().click();
  await assert.visible(heading('Set up an agent'), 'the first eval says to set up an agent first');
  await assert.visible(page.getByTestId('tour-primary').getByText('Open Agent settings'), 'and offers to open Agent settings');
  await settle();
  await shot('16-first-eval-no-agent');
  await page.getByTestId('tour-primary').click();
  await assert.visible(page.getByRole('region', { name: 'Built-in agent' }), 'which opens Settings › Agent');
};
