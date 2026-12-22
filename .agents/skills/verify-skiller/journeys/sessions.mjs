// Sessions, the first screen: how many of your sessions used a skill, what needs a look and the place that fixes it, one
// session's timeline, "Did it follow the skill?" and "Find missed skills" on the scripted agent, a skill that loads only
// when asked, and a home with no logs. Its own logs (tests/fixture-sessions.ts), written over the fixture's.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openSkills } from './nav.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const HOUR = 3_600_000;
const AGAIN = 'Write the release notes from the merged pull requests';
const MISSED = 'Interview me about the billing rollout before we build it';

const skill = (dir, name, description, body = '', extra = '') => {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: "${description}"\n${extra}---\n\n# ${name}\n\n${body}\n`);
};
const clearLogs = (home) => { for (const dir of ['.claude/projects', '.codex/sessions']) fs.rmSync(path.join(home, dir), { recursive: true, force: true }); };

export const seed = async ({ home }) => {
  const { withFakeAgent } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
  const { claudeSession, codexSession, prompt, command, skillTool, bash, say } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-sessions.ts')).href);
  // Slow enough to see a check going, and cancel it.
  withFakeAgent(home, ['--delay-ms', '700']);
  clearLogs(home);
  const agents = path.join(home, '.agents/skills');
  const claude = path.join(home, '.claude/skills');
  skill(agents, 'small-prs', 'Ship work small and tested.', '1. Write the failing test before the code.\n2. Run the whole suite before you finish.\n3. Keep every commit below 200 lines.');
  fs.symlinkSync('../../.agents/skills/small-prs', path.join(claude, 'small-prs'));
  skill(agents, 'orphan', 'A skill nobody recorded a source for.', 'Draw it by hand.', 'disable-model-invocation: true\n');
  skill(claude, 'house-style', 'How we write copy.');

  const offered = [
    { name: 'small-prs', description: 'Ship work small and tested.' }, { name: 'grill-me', description: 'Interview the user about a plan.' }, { name: 'tdd', description: 'Test first.' },
  ];
  const web = '/Users/you/src/web';
  const api = '/Users/you/src/api';
  const ago = (hours) => new Date(Date.now() - hours * HOUR);
  claudeSession(home, { id: 'login', cwd: web, startedAt: ago(2), offered, steps: [
    prompt('Fix the login redirect after sign-out'), skillTool('small-prs'), say('I wrote the failing test first, then moved the redirect.'), bash('pnpm test', { output: 'The whole suite passed: 214 tests.' }),
    prompt('ok'), prompt('keep the old path working'), prompt('run it again'), prompt('commit it'), say('Committed.'),
  ] });
  claudeSession(home, { id: 'queue', cwd: api, startedAt: ago(4), offered, steps: [prompt('use the orphan skill to show how the retry queue drains'), say('The queue drains oldest first.')] });
  codexSession(home, { id: 'copy', cwd: web, startedAt: ago(6), offered: offered.slice(1), steps: [prompt('use house-style for the empty state copy'), say('Done.')] });
  claudeSession(home, { id: 'plan', cwd: api, startedAt: ago(26), offered, steps: [prompt(MISSED), say('Here is a design.')] });
  claudeSession(home, { id: 'typed', cwd: api, startedAt: ago(30), offered, steps: [command('tdd', 'the parser'), say('Parser covered.')] });
  for (const [i, days] of [2, 4, 5].entries()) claudeSession(home, { id: `notes-${i}`, cwd: web, startedAt: ago(days * 24 + 1), offered, steps: [prompt(AGAIN), say('Here they are.')] });
  claudeSession(home, { id: 'older', cwd: web, startedAt: ago(12 * 24), offered, steps: [prompt('Look at the slow checkout page'), skillTool('tdd'), say('Found it.')] });
  // The shop keeps a tdd of its own.
  const shop = path.join(home, 'src/shop');
  skill(path.join(shop, '.claude/skills'), 'tdd', 'How the shop tests.', '1. Read the banner aloud.\n2. Write the snapshot test.');
  claudeSession(home, { id: 'shop', cwd: shop, startedAt: ago(50), offered, steps: [prompt('Shorten the shop banner'), bash(`cat ${path.join(shop, '.claude/skills/tdd/SKILL.md')}`, { output: '---\nname: tdd' }), say('The snapshot covers it now.')] });
  // Loaded once, long before the window: Skiller kept the day, and the log is gone.
  fs.writeFileSync(path.join(home, '.skiller/last-loaded.json'), JSON.stringify({ version: 1, skills: { 'house-style': ago(80 * 24).toISOString() } }));
  for (const i of [0, 1, 2]) claudeSession(home, { id: `helper-${i}`, cwd: web, startedAt: ago(3 + i), startedBy: 'agent', offered, steps: [prompt('Check the parser task'), skillTool('tdd'), say('Checked.')] });
};

export default async ({ page, assert, shot, run, relaunch, eventually }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes session logs to the scratch home');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to touch ${home}`);
  const text = async (l) => (await l.innerText()).replace(/\s+/g, ' ').trim();
  const row = (title) => page.locator('[data-session]').filter({ hasText: title });
  const looks = page.getByRole('region', { name: 'Needs a look' });
  const drawer = page.getByRole('complementary', { name: 'Session detail' });
  const skillDrawer = page.getByRole('complementary', { name: 'Skill detail' });
  const toast = page.getByRole('status', { name: 'Toast' });
  const places = page.getByRole('navigation', { name: 'Places' });

  /** Every control in view is a comfortable target: at least 24 x 24 px. */
  const targets = async (where) => {
    const small = await page.evaluate(() => [...document.querySelectorAll('button, summary, [role=radio]')].flatMap((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && el.checkVisibility() && r.bottom > 0 && r.top < innerHeight && (r.width < 23.5 || r.height < 23.5) ? [`${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
    }));
    assert.equal(small.join('; '), '', `${where}: no control under 24 px`);
  };

  // --- The answer, then the list.
  await assert.visible(page.getByTestId('sessions-answer'), 'the app opens on Sessions, with its answer', 30000);
  assert.equal(await text(page.getByTestId('sessions-answer')), '3 of 9 sessions used a skill', 'one sentence: 3 of 9 sessions used a skill');
  assert.equal(await text(page.getByTestId('sessions-agents')), 'Another 3 were started by your agents.', 'the 3 your agents started are one line, not in the list');
  assert.equal(await page.locator('[data-session]').count(), 9, 'the list has the 9 you started');
  assert.equal(await row('Check the parser task').count(), 0, 'and none an agent started');
  assert.ok((await text(page.locator('[data-session]').first())).includes('Fix the login redirect after sign-out'), 'newest first');
  await assert.visible(page.getByTestId('sessions-lead').getByText('Did your agent follow the skill?'), 'one line leads to the first check');
  await assert.visible(row('Fix the login redirect').getByTestId('session-skills').getByText('small-prs', { exact: true }), 'a row shows the skill it loaded');
  await assert.visible(row('use the orphan skill').getByTestId('session-unmet').getByText('orphan not loaded'), 'and marks one you asked for and never got');
  assert.equal(await text(row(AGAIN).first().getByTestId('session-skills')), '', 'a session with no skill just has nothing there');
  await shot('sessions');

  // --- Needs a look: each says why, and goes to the place that fixes it.
  const asks = looks.getByTestId('look-ask');
  assert.equal(await asks.count(), 2, 'two asks went nowhere');
  const orphan = asks.filter({ hasText: 'orphan' });
  await assert.visible(orphan.getByText("You asked for orphan. Claude Code couldn't see it."), 'orphan: asked for, and never shown');
  await assert.visible(orphan.getByText('It loads only when you type /orphan.'), 'because it loads only when asked');
  const style = asks.filter({ hasText: 'house-style' });
  await assert.visible(style.getByText("It isn't installed for Codex."), 'house-style: because Codex does not have it');
  await style.getByRole('button', { name: 'Add to Codex' }).click();
  await assert.visible(skillDrawer.getByRole('heading', { name: 'house-style' }), 'Add to Codex opens the skill');
  await assert.visible(skillDrawer.getByRole('tab', { name: 'Agents', selected: true }), 'on its Agents tab, where installs are');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+1');
  await assert.visible(page.getByTestId('sessions-answer'), '⌘1 comes back to Sessions');
  await orphan.getByRole('button', { name: 'Edit skill' }).click();
  await assert.visible(skillDrawer.getByRole('heading', { name: 'orphan' }), 'Edit skill opens orphan');
  await assert.visible(skillDrawer.getByRole('tab', { name: 'Skill', selected: true }), 'on its SKILL.md');
  await shot('edit-orphan');
  await page.keyboard.press('Escape');
  if (await skillDrawer.isVisible()) await page.keyboard.press('Escape');

  // --- One session: what happened, in order.
  await places.getByRole('button', { name: 'Sessions' }).click();
  await row('use the orphan skill').click();
  await assert.visible(drawer.getByTestId('moment-ask').getByText('orphan asked for, not loaded'), 'the timeline marks the ask that went nowhere');
  await assert.visible(drawer.getByTestId('session-ask').getByText('Asked for, not loaded.'), 'and says why, with the same fix');
  await shot('session-unmet');
  await page.keyboard.press('Escape');
  await page.getByTestId('sessions-lead').getByRole('button', { name: 'Open the latest' }).click();
  await assert.visible(drawer.getByRole('heading', { name: 'Fix the login redirect after sign-out' }), 'Open the latest opens the newest session that loaded a skill');
  await shot('did-it-follow');
  await assert.visible(drawer.getByTestId('moment-load').getByText('small-prs loaded · the agent picked it'), 'the load is on the timeline, with how it got in');
  await assert.visible(drawer.getByRole('button', { name: '4 more prompts' }), 'a long run of prompts is folded');
  await drawer.getByRole('button', { name: '4 more prompts' }).click();
  await assert.visible(drawer.getByTestId('moment-prompt').filter({ hasText: 'keep the old path working' }), 'and opens');
  const shown = drawer.getByTestId('session-shown');
  await assert.hidden(shown.getByText(/grill-me/), 'what the agent was shown is folded');
  await shown.locator('summary').click();
  await assert.visible(shown.getByText('grill-me, small-prs, tdd').or(shown.getByText(/small-prs.*tdd/)), 'and lists the skills it was shown');

  // --- Did it follow the skill? The agent reads it only when asked.
  await assert.visible(drawer.getByRole('heading', { name: 'Did it follow the skill?' }), 'Did it follow the skill?');
  assert.equal(await text(drawer.getByTestId('follow-says')), 'Scripted agent reads the session on your own account. Common keys and passwords are taken out, not every one.', 'it says which agent reads what before you press Check, and what is taken out');
  await drawer.getByRole('button', { name: 'Check small-prs' }).click();
  await assert.visible(drawer.getByTestId('follow-running').getByText('Scripted agent is reading the session…'), 'the agent at work');
  await drawer.getByRole('button', { name: 'Cancel' }).click();
  await assert.visible(drawer.getByTestId('follow-cancelled'), 'Cancel stops it, and nothing is red', 15000);
  await drawer.getByRole('button', { name: 'Check small-prs' }).click();
  await page.keyboard.press('Escape');
  await assert.visible(row('Fix the login redirect').getByTestId('session-checking'), 'with the drawer closed, its row says a check is going');
  await assert.visible(row('Fix the login redirect').getByTestId('session-skipped').getByText('1 skipped'), 'then what it skipped', 60000);
  await assert.hidden(page.getByTestId('sessions-lead'), 'and the line that led to it is gone');
  await shot('row-skipped');
  await row('Fix the login redirect').click();
  await assert.visible(drawer.getByTestId('follow-counts'), 'checked', 60000);
  assert.equal(await text(drawer.getByTestId('follow-counts')), '2 done · 1 skipped', '2 done · 1 skipped');
  const steps = drawer.getByTestId('follow-step');
  assert.equal(await steps.first().getAttribute('data-result'), 'skipped', 'what it skipped comes first');
  const done = steps.filter({ hasText: 'Write the failing test before the code.' });
  await assert.hidden(done.locator('blockquote'), 'the quote waits for a click');
  await done.getByRole('button').click();
  await assert.visible(done.locator('blockquote').getByText('I wrote the failing test first'), 'a step shows the line of the session that says so');
  await targets('the session');
  await shot('followed');
  await drawer.getByRole('button', { name: 'Check small-prs again' }).click();
  await assert.visible(drawer.getByTestId('follow-running'), 'Check again reads it once more');
  assert.equal(await steps.count(), 3, 'with the answer you had still there');
  await shot('check-again');
  await drawer.getByRole('button', { name: 'Cancel' }).click();
  await assert.hidden(drawer.getByTestId('follow-running'), 'cancelled');
  assert.equal(await text(drawer.getByTestId('follow-counts')), '2 done · 1 skipped', 'and the answer stays');
  await drawer.getByRole('button', { name: 'Fix the skill' }).click();
  const propose = page.getByRole('dialog', { name: 'Ask the agent' });
  await assert.visible(propose.getByRole('heading', { name: 'Ask the agent to improve small-prs' }), 'a skip leads to the improve flow');
  assert.equal(await propose.getByRole('textbox').inputValue(), 'A session skipped “Keep every commit below 200 lines”. Make that harder to miss.', 'with the skipped step filled in');
  await shot('fix-the-skill');
  await page.keyboard.press('Escape');
  await assert.hidden(propose, 'Escape closes only the dialog');
  await page.keyboard.press('Escape');
  await assert.hidden(drawer, 'and Escape closes the session');
  assert.ok(await eventually(async () => (await page.evaluate(() => document.activeElement?.textContent ?? '')).includes('Fix the login redirect'), { timeout: 3000 }), 'and gives focus back to its row');

  // --- 30 days: the same answer over a longer window.
  await page.getByRole('radio', { name: '30 days' }).click();
  await assert.visible(page.getByTestId('sessions-answer').filter({ hasText: '4 of 10 sessions used a skill' }), '30 days: 4 of 10');
  await page.getByRole('radio', { name: '7 days' }).click();

  // --- A project's own skill of the same name as one of yours: it never leads to yours.
  await row('Shorten the shop banner').click();
  await assert.visible(drawer.getByText('It opened the file · this project’s own'), 'the project\'s own tdd says whose it is');
  assert.equal(await drawer.getByRole('button', { name: 'tdd', exact: true }).count(), 0, 'and its name is no link to yours');
  await drawer.getByRole('button', { name: 'Check tdd' }).click();
  await assert.visible(drawer.getByTestId('follow-counts').getByText(/skipped/), 'checked against the project\'s text', 60000);
  await assert.visible(drawer.getByText('Read the banner aloud.'), 'which only that one holds');
  assert.equal(await drawer.getByRole('button', { name: 'Fix the skill' }).count(), 0, 'with no Fix the skill, which would edit yours');
  await shot('project-skill');
  await page.keyboard.press('Escape');

  // --- Find missed skills: says who reads what, then findings with an action each.
  // One that can't start says why, and keeps saying it.
  const agentFile = path.join(home, '.skiller/agent.json');
  const agentWas = fs.readFileSync(agentFile, 'utf8');
  await page.locator('summary', { hasText: 'Find missed skills' }).click();
  fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'codex', agents: [{ id: 'codex', name: 'Codex', command: '/nonexistent/codex-acp', needs: '/nonexistent/codex', apiHosts: [] }] }));
  await page.getByTestId('review-start').click();
  await assert.visible(page.getByTestId('review-failed').getByText(/Codex/), 'a review that can\'t start says why');
  await page.waitForTimeout(2500);
  await assert.visible(page.getByTestId('review-failed').getByText(/Codex/), 'and the sentence stays');
  await shot('review-refused');
  await assert.visible(page.getByTestId('review-failed').getByRole('button', { name: 'Agent settings' }), 'with the way to fix it');
  fs.writeFileSync(agentFile, agentWas);
  await page.keyboard.press('Meta+2');
  await page.keyboard.press('Meta+1');
  await page.locator('summary', { hasText: 'Find missed skills' }).click();
  await assert.visible(page.getByTestId('review-says').getByText(/^Scripted agent reads the prompts you typed in the last 30 days/), 'before anything is sent it says which agent reads which prompts');
  await shot('find-missed');
  await page.getByTestId('review-start').click();
  await assert.visible(page.getByTestId('review-running').getByText('Scripted agent is reading your prompts…'), 'the review at work');
  const missed = looks.getByTestId('look-miss');
  await assert.visible(missed.filter({ hasText: MISSED }), 'a prompt that should have loaded grill-me, quoted', 90000);
  await assert.visible(missed.getByText('grill-me should have loaded.'), 'and which skill');
  const repeat = looks.getByTestId('look-repeat');
  await assert.visible(repeat.getByText(`You asked for this in 3 sessions: ${AGAIN}`), 'a request typed in 3 sessions');
  await repeat.locator('summary').click();
  assert.equal(await repeat.getByRole('listitem').count(), 3, 'with the three quotes on demand');
  await assert.visible(page.getByTestId('review-line').getByText(/^Scripted agent read \d+ prompts on /), 'and one line says what was read');
  await targets('the findings');
  await shot('review');
  await repeat.getByRole('button', { name: 'Make a skill' }).click();
  const add = page.getByRole('dialog', { name: 'Add skill' });
  assert.equal(await add.getByLabel('Name').inputValue(), 'write-the-release-notes', 'Make a skill opens New skill with its name filled in');
  assert.ok((await add.getByLabel(/^One line/).inputValue()).startsWith(AGAIN), 'and its one line');
  await shot('make-a-skill');
  await page.keyboard.press('Escape');
  await repeat.getByRole('button', { name: 'Not right' }).click();
  await assert.hidden(repeat, 'Not right hides it');
  await assert.visible(toast.getByText('Hidden. It won’t be found again.'), 'and says so');
  await missed.getByRole('button', { name: 'Add to its test' }).click();
  await assert.visible(skillDrawer.getByRole('heading', { name: 'grill-me' }), 'Add to its test opens grill-me');
  await assert.visible(skillDrawer.getByRole('tab', { name: 'Test', selected: true }), 'on its Test tab');
  await assert.visible(skillDrawer.getByLabel('Should load it').getByText(MISSED), 'with the prompt under Should load it');
  await assert.visible(skillDrawer.getByTestId('check-drafting'), 'and the agent writing the rest of its first test');
  assert.ok(await eventually(async () => (await skillDrawer.locator('[data-prompt]').count()) === 7, { timeout: 30000 }), 'six more beside it');
  await assert.visible(skillDrawer.getByLabel('Should load it').getByText(MISSED), 'and yours still there');
  await shot('added-to-test');
  await page.keyboard.press('Meta+1');
  await assert.visible(page.getByTestId('sessions-answer'), 'back on Sessions');
  await assert.hidden(missed, 'and it no longer needs a look');

  // --- A skill that loads only when asked is not quiet, and has no pick to test.
  await openSkills(page);
  const table = page.getByRole('table', { name: 'Skills' });
  assert.equal(await text(table.getByRole('row', { name: 'orphan' }).getByTestId('used-cell')), 'when asked', 'orphan reads "when asked", not quiet');
  const quiet = Number(await page.getByTestId('strip-quiet-number').innerText());
  await page.getByTestId('strip-quiet').click();
  assert.equal(await table.locator('tbody tr[data-skill]').count(), quiet, 'the Quiet number and its filter agree');
  assert.equal(await table.getByRole('row', { name: 'orphan' }).count(), 0, 'and orphan is in neither');
  assert.ok(/^Last used /.test(await table.getByRole('row', { name: 'house-style' }).getByTestId('used-cell').getAttribute('title') ?? ''), 'a quiet skill says when it was last used, on hover');
  await page.getByTestId('strip-quiet').click();
  assert.equal(await table.getByRole('row', { name: 'tdd' }).getByTestId('used-cell').getAttribute('title'), '2 in your sessions · 3 in sessions your agents started', 'Used says whose sessions, on hover');
  await table.getByRole('row', { name: 'orphan' }).click();
  await skillDrawer.getByRole('tab', { name: 'Test', exact: true }).click();
  await assert.visible(skillDrawer.getByTestId('check-asked').getByText('It loads only when you ask for it by name, so there is no pick to test.'), 'its Test tab says so in one sentence');
  assert.equal(await skillDrawer.getByTestId('check-run').count(), 0, 'and offers no six-prompt test');
  await assert.visible(skillDrawer.getByTestId('work-draft'), 'Does it do the job? leads instead');
  await shot('asked-only');

  // --- No logs: Skills is first, and Sessions says where they would come from.
  clearLogs(home);
  page = await relaunch();
  await assert.visible(page.getByTestId('skill-summary'), 'with no session logs the app opens on Skills', 30000);
  await page.keyboard.press('Meta+1');
  await assert.visible(page.getByTestId('sessions-empty').getByText('No sessions yet.'), 'and Sessions says there are none yet');
  await shot('no-logs');
};
