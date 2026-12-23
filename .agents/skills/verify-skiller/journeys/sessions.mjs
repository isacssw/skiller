// Sessions, the first screen: how many of your sessions used a skill, what needs a look and the place that fixes it, one
// session's timeline, "Did it follow the skill?" and "Find missed skills" on the scripted agent, a skill that loads only
// when asked, and a home with no logs. Its own logs (tests/fixture-sessions.ts), written over the fixture's.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openSkills } from './nav.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const HOUR = 3_600_000;
const AGAIN = 'release notes';
const MISSED = 'Interview me about the billing rollout before we build it';
/** What the scripted agent finds reading the prompts: a real one says it in its own words. */
const FOUND = {
  misses: [{ match: MISSED, skill: 'grill-me', quote: MISSED, why: 'You asked to be questioned about a plan, which is its whole job.' }],
  repeats: [{ match: AGAIN, title: 'release notes from merged pull requests', name: 'release-notes', description: 'Write release notes from merged pull requests. Use for release notes or a changelog.', why: 'The same request for three releases.' }],
};

const skill = (dir, name, description, body = '', extra = '') => {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: "${description}"\n${extra}---\n\n# ${name}\n\n${body}\n`);
};
const clearLogs = (home) => { for (const dir of ['.claude/projects', '.codex/sessions']) fs.rmSync(path.join(home, dir), { recursive: true, force: true }); };

export const seed = async ({ home }) => {
  const { withFakeAgent } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
  const { claudeSession, codexSession, prompt, command, skillTool, bash, say } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-sessions.ts')).href);
  // Slow enough to see a check going, and cancel it.
  withFakeAgent(home, ['--delay-ms', '700', '--review', JSON.stringify(FOUND)]);
  clearLogs(home);
  const agents = path.join(home, '.agents/skills');
  const claude = path.join(home, '.claude/skills');
  skill(agents, 'small-prs', 'Ship work small and tested.', '1. Write the failing test before the code.\n2. Run the whole suite before you finish.\n3. Keep every commit below 200 lines.');
  fs.symlinkSync('../../.agents/skills/small-prs', path.join(claude, 'small-prs'));
  for (const link of [agents, claude]) fs.rmSync(path.join(link, 'orphan'), { recursive: true, force: true });
  skill(claude, 'incident-report', 'Write an incident report: timeline, cause, what changes. Use after an outage.', '1. Build the timeline from the logs.\n2. Name the cause in one sentence.', 'disable-model-invocation: true\n');
  skill(claude, 'house-style', 'Write product copy the way we do. Use for any text a user reads.');

  const offered = [
    { name: 'small-prs', description: 'Ship work small and tested.' }, { name: 'grill-me', description: 'Interview the user about a plan.' }, { name: 'tdd', description: 'Test first.' },
  ];
  const web = '/Users/you/src/web';
  const api = '/Users/you/src/api';
  const mobile = '/Users/you/src/mobile';
  const ago = (hours) => new Date(Date.now() - hours * HOUR);
  claudeSession(home, { id: 'login', cwd: web, startedAt: ago(2), offered, steps: [
    prompt('Fix the login redirect after sign-out'), skillTool('small-prs'), say('I wrote the failing test first, then moved the redirect.'), bash('pnpm test', { output: 'The whole suite passed: 214 tests.' }),
    prompt('ok'), prompt('keep the old path working'), prompt('run it again'), prompt('commit it'), say('Committed.'),
  ] });
  claudeSession(home, { id: 'outage', cwd: api, startedAt: ago(4), offered, steps: [prompt('Use the incident-report skill for last night’s checkout outage'), say('Here is what happened, in short.')] });
  codexSession(home, { id: 'copy', cwd: web, startedAt: ago(6), offered: offered.slice(1), steps: [prompt('Use house-style for the empty cart message'), say('Done.')] });
  claudeSession(home, { id: 'plan', cwd: api, startedAt: ago(26), offered, steps: [prompt(MISSED), say('Here is a design.')] });
  claudeSession(home, { id: 'typed', cwd: api, startedAt: ago(30), offered, steps: [command('tdd', 'the date parser'), say('Parser covered.')] });
  for (const [i, [days, cwd, text]] of [
    [2, web, 'Write the release notes for 2.4 from the merged pull requests'],
    [4, mobile, 'I need release notes for the hotfix, same format as last time'],
    [5, api, 'Draft this week’s release notes, one line per change'],
  ].entries()) claudeSession(home, { id: `notes-${i}`, cwd, startedAt: ago(days * 24 + 1), offered, steps: [prompt(text), say('Here they are.')] });
  claudeSession(home, { id: 'older', cwd: web, startedAt: ago(12 * 24), offered, steps: [prompt('The cart total is off by a cent on discounts'), skillTool('tdd'), say('Found it.')] });
  // The shop keeps a tdd of its own.
  const shop = path.join(home, 'src/shop');
  skill(path.join(shop, '.claude/skills'), 'tdd', 'How the shop tests.', '1. Measure the banner on a phone.\n2. Write the snapshot test.');
  claudeSession(home, { id: 'shop', cwd: shop, startedAt: ago(50), offered, steps: [prompt('Write a test for the sale banner on phones'), bash(`cat ${path.join(shop, '.claude/skills/tdd/SKILL.md')}`, { output: '---\nname: tdd' }), say('The snapshot covers it now.')] });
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
  await assert.visible(row('Use the incident-report skill').getByTestId('session-unmet').getByText('incident-report not loaded'), 'and marks one you asked for and never got');
  assert.equal(await text(row(AGAIN).first().getByTestId('session-skills')), '', 'a session with no skill just has nothing there');
  await shot('sessions');

  // --- Needs a look: each says why, and goes to the place that fixes it.
  const asks = looks.getByTestId('look-ask');
  assert.equal(await asks.count(), 2, 'two asks went nowhere');
  const asked = asks.filter({ hasText: 'incident-report' });
  await assert.visible(asked.getByText("You asked for incident-report. Claude Code couldn't see it."), 'incident-report: asked for, and never shown');
  await assert.visible(asked.getByText('It loads only when you type /incident-report.'), 'because it loads only when asked');
  const style = asks.filter({ hasText: 'house-style' });
  await assert.visible(style.getByText("It isn't installed for Codex."), 'house-style: because Codex does not have it');
  await style.getByRole('button', { name: 'Add to Codex' }).click();
  await assert.visible(skillDrawer.getByRole('heading', { name: 'house-style' }), 'Add to Codex opens the skill');
  await assert.visible(skillDrawer.getByRole('tab', { name: 'Agents', selected: true }), 'on its Agents tab, where installs are');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Meta+1');
  await assert.visible(page.getByTestId('sessions-answer'), '⌘1 comes back to Sessions');

  // One change, previewed here, and taken back here.
  const skillFile = path.join(home, '.claude/skills/incident-report/SKILL.md');
  const skillWas = fs.readFileSync(skillFile, 'utf8');
  await asked.getByRole('button', { name: 'Let the agent load it by itself' }).click();
  const save = page.getByRole('dialog', { name: 'Save incident-report' });
  await assert.visible(save.getByText(/may load it for a request that fits its description: “Write an incident report/), 'it says when the agent will load it then');
  await assert.visible(save.getByTestId('file-diff').getByText('disable-model-invocation: true'), 'the preview shows the one line that goes');
  assert.equal(fs.readFileSync(skillFile, 'utf8'), skillWas, 'and nothing is written yet');
  await shot('let-it-load');
  await save.getByRole('button', { name: 'Save' }).click();
  await assert.visible(toast.getByText('Saved incident-report.'), 'saved');
  assert.equal(fs.readFileSync(skillFile, 'utf8'), skillWas.replace('disable-model-invocation: true\n', ''), 'only that line is gone');
  await assert.visible(page.getByTestId('sessions-answer'), 'still on Sessions');
  await assert.hidden(asked, 'and nothing is left to fix');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(asked, 'Undo brings it back', 15000);
  assert.equal(fs.readFileSync(skillFile, 'utf8'), skillWas, 'the file is as it was');
  await assert.visible(page.getByTestId('sessions-answer'), 'and Sessions is where you are');
  // Where Skiller can't make the change (a draft of yours is waiting), the editor opens at the line.
  const draft = path.join(home, '.skiller/drafts/incident-report/SKILL.md');
  fs.mkdirSync(path.dirname(draft), { recursive: true });
  fs.writeFileSync(draft, `${skillWas}\nOne more line.\n`);
  await asked.getByRole('button', { name: 'Let the agent load it by itself' }).click();
  await assert.visible(skillDrawer.getByLabel('SKILL.md editor'), 'with a draft waiting, the editor opens instead');
  assert.equal(await skillDrawer.getByLabel('SKILL.md editor').evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), 'disable-model-invocation: true', 'at that line');
  await shot('editor-at-the-line');
  fs.rmSync(path.dirname(draft), { recursive: true });
  await page.keyboard.press('Escape');
  if (await skillDrawer.isVisible()) await page.keyboard.press('Escape');

  // --- One session: what happened, in order.
  await places.getByRole('button', { name: 'Sessions' }).click();
  await row('Use the incident-report skill').click();
  await assert.visible(drawer.getByTestId('session-ask').getByText('Asked for, not loaded.'), 'the session says the skill never came, and why, with the same fix');
  assert.equal(await drawer.getByTestId('moment-prompt').first().getAttribute('data-unmet'), 'incident-report', 'the prompt that asked is marked on the timeline');
  const said = await page.locator('main').evaluate((el) => (el.innerText.match(/not loaded|couldn.t see it/g) ?? []).length);
  // Two asks went nowhere here: this one in Needs a look and its drawer, and house-style in Needs a look and its row.
  assert.ok(said <= 4, 'each ask is said twice at most', String(said));
  await shot('session-unmet');
  await page.keyboard.press('Escape');
  await page.getByTestId('sessions-lead').getByRole('button', { name: 'Check the latest' }).click();
  await assert.visible(drawer.getByRole('heading', { name: 'Fix the login redirect after sign-out' }), 'Check the latest opens the newest session that loaded a skill');
  assert.ok(await eventually(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Check small-prs'), { timeout: 5000 }), 'with the focus on its Check button');
  assert.equal(await drawer.getByTestId('follow-running').count(), 0, 'and nothing sent yet');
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
  assert.equal(await text(drawer.getByTestId('follow-says')), 'Scripted agent reads the session: a minute or two, on your plan or credits. Common keys and passwords are taken out, not every one.', 'it says which agent reads it, how long and on whose account before you press Check');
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
  await assert.visible(steps.first().getByText('It went on without it.'), 'open, with why');
  assert.equal(await steps.count(), 1, 'and what was done is folded');
  await shot('followed');
  await drawer.getByRole('button', { name: 'Show 2 done' }).click();
  assert.equal(await steps.count(), 3, 'until asked for');
  const done = steps.filter({ hasText: 'Write the failing test before the code.' });
  await assert.hidden(done.locator('blockquote'), 'the quote waits for a click');
  await done.getByRole('button').click();
  await assert.visible(done.locator('blockquote').getByText('I wrote the failing test first'), 'a step shows the line of the session that says so');
  await targets('the session');
  await shot('followed-done');
  await drawer.getByRole('button', { name: 'Check small-prs again' }).click();
  await assert.visible(drawer.getByTestId('follow-running'), 'Check again reads it once more');
  assert.equal(await text(drawer.getByTestId('follow-before')), 'From the last check: 2 done · 1 skipped', 'with the answer you had still there, under its name');
  await shot('check-again');
  await drawer.getByRole('button', { name: 'Cancel' }).click();
  await assert.hidden(drawer.getByTestId('follow-running'), 'cancelled');
  assert.equal(await text(drawer.getByTestId('follow-counts')), '2 done · 1 skipped', 'and the answer stays');
  await drawer.getByRole('button', { name: 'Make the skill clearer' }).click();
  const propose = page.getByRole('dialog', { name: 'Ask the agent' });
  await assert.visible(propose.getByRole('heading', { name: 'Ask the agent to improve small-prs' }), 'a skip leads to the improve flow');
  assert.equal(await propose.getByRole('textbox').inputValue(), 'A session skipped “Keep every commit below 200 lines”. Make that harder to miss.', 'with the skipped step filled in');
  await shot('clearer');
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
  await row('Write a test for the sale banner').click();
  await assert.visible(drawer.getByText('It opened the file · from this project’s folder'), 'the project\'s own tdd says whose it is');
  assert.equal(await drawer.getByRole('button', { name: 'tdd', exact: true }).count(), 0, 'and its name is no link to yours');
  await drawer.getByRole('button', { name: 'Check tdd' }).click();
  await assert.visible(drawer.getByTestId('follow-counts').getByText(/skipped/), 'checked against the project\'s text', 60000);
  await assert.visible(drawer.getByText('Measure the banner on a phone.'), 'which only that one holds');
  assert.equal(await drawer.getByRole('button', { name: 'Make the skill clearer' }).count(), 0, 'with no way to change it here, which would edit yours');
  await shot('project-skill');
  await page.keyboard.press('Escape');

  // --- Find missed skills: says who reads what, then findings with an action each.
  // One that can't start says why beside the button, and keeps saying it.
  const agentFile = path.join(home, '.skiller/agent.json');
  const agentWas = fs.readFileSync(agentFile, 'utf8');
  const find = page.locator('summary', { hasText: 'Find missed skills' });
  const consent = page.getByRole('group', { name: 'Find missed skills' });
  await find.click();
  fs.writeFileSync(agentFile, JSON.stringify({ backend: 'acp', agent: 'codex', agents: [{ id: 'codex', name: 'Codex', command: '/nonexistent/codex-acp', needs: '/nonexistent/codex', apiHosts: [] }] }));
  await page.getByTestId('review-start').click();
  await assert.visible(consent.getByText(/Codex/), 'a review that can\'t start says why, where the button was');
  await page.waitForTimeout(2500);
  await assert.visible(consent.getByText(/Codex/), 'and the sentence stays');
  await assert.visible(consent.getByRole('button', { name: 'Agent settings' }), 'with the way to fix it');
  await find.scrollIntoViewIfNeeded(); // the click on Send may have scrolled the list to reach it
  await shot('review-refused');
  fs.writeFileSync(agentFile, agentWas);
  await page.keyboard.press('Escape');
  await assert.hidden(consent, 'and Escape closes it');
  await page.keyboard.press('Meta+2');
  await page.keyboard.press('Meta+1');
  await page.getByRole('radio', { name: '30 days' }).click();
  await find.click();
  await assert.visible(page.getByTestId('review-says').getByText(/in the last 30 days/), 'it reads the days the page shows');
  await page.keyboard.press('Escape');
  await page.getByRole('radio', { name: '7 days' }).click();
  await find.click();
  await assert.visible(page.getByTestId('review-says').getByText(/^Scripted agent reads the prompts you typed in the last 7 days/), 'before anything is sent it says which agent reads which prompts');
  await shot('find-missed');
  await page.getByTestId('review-start').click();
  await assert.visible(page.getByTestId('review-running').getByText('Scripted agent is reading your prompts…'), 'the review at work');
  const missed = looks.getByTestId('look-miss');
  await assert.visible(missed.filter({ hasText: MISSED }), 'a prompt that should have loaded grill-me, quoted', 90000);
  await assert.visible(missed.getByText('grill-me should have loaded.'), 'and which skill');
  const repeat = looks.getByTestId('look-repeat');
  await assert.visible(repeat.getByText('You asked for this in 3 sessions: release notes from merged pull requests'), 'a request typed in 3 sessions, in other words each time');
  await repeat.locator('summary').click();
  assert.equal(await repeat.getByRole('listitem').count(), 3, 'with the three quotes on demand');
  await assert.visible(page.getByTestId('review-line').getByText(/^Scripted agent read \d+ prompts on /), 'and one line says what was read');
  await targets('the findings');
  await shot('review');
  await repeat.getByRole('button', { name: 'Make a skill' }).click();
  const add = page.getByRole('dialog', { name: 'Add skill' });
  assert.equal(await add.getByLabel('Name').inputValue(), 'release-notes', 'Make a skill opens New skill with its name filled in');
  assert.ok((await add.getByLabel(/^One line/).inputValue()).startsWith('Write release notes from merged pull requests.'), 'its one line');
  const body = await add.getByLabel('What it says').inputValue();
  assert.ok(body.startsWith('## What you asked for\n\n- “') && body.includes('one line per change'), 'and what you asked for, to edit');
  await targets('the new skill');
  await shot('make-a-skill');
  await add.getByRole('button', { name: 'Create and edit' }).click();
  await assert.visible(skillDrawer.getByRole('heading', { name: 'release-notes' }), 'Create and edit makes it', 15000);
  assert.ok((await skillDrawer.getByLabel('SKILL.md editor').inputValue()).includes('# release-notes\n\n## What you asked for'), 'with that text in it');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(toast.getByText(/^Undid/), 'taken back');
  await page.keyboard.press('Meta+1');
  await assert.hidden(toast, 'and what was said of Skills does not follow you to Sessions');
  await repeat.getByRole('button', { name: 'Not right' }).click();
  await assert.hidden(repeat, 'Not right hides it');
  await assert.visible(toast.getByText('Hidden. It won’t be found again.'), 'and says so');
  await missed.getByRole('button', { name: 'Add to its test' }).click();
  await assert.visible(skillDrawer.getByRole('heading', { name: 'grill-me' }), 'Add to its test opens grill-me');
  await assert.hidden(toast, 'and the note about the hidden one stayed behind');
  await assert.visible(skillDrawer.getByRole('tab', { name: 'Test', selected: true }), 'on its Test tab');
  await assert.visible(skillDrawer.getByLabel('Should load it').getByText(MISSED), 'with the prompt under Should load it');
  await assert.visible(skillDrawer.getByTestId('check-drafting'), 'and the agent writing the rest of its first test');
  assert.ok(await eventually(async () => (await skillDrawer.locator('[data-prompt]').count()) === 7, { timeout: 30000 }), 'six more beside it');
  await assert.visible(skillDrawer.getByLabel('Should load it').getByText(MISSED), 'and yours still there');
  await shot('added-to-test');
  await page.keyboard.press('Meta+1');
  await assert.visible(page.getByTestId('sessions-answer'), 'back on Sessions');
  await assert.hidden(missed, 'and it no longer needs a look');

  // --- A skill that loads only when asked is never "not used", and its test is of the work.
  await openSkills(page);
  const table = page.getByRole('table', { name: 'Skills' });
  assert.equal(await text(table.getByRole('row', { name: 'incident-report' }).getByTestId('used-cell')), 'when asked', 'incident-report reads "when asked"');
  const quiet = Number(await page.getByTestId('strip-quiet-number').innerText());
  await page.getByTestId('strip-quiet').click();
  assert.equal(await table.locator('tbody tr[data-skill]').count(), quiet, 'the Not used number and its filter agree');
  assert.equal(await table.getByRole('row', { name: 'incident-report' }).count(), 0, 'and incident-report is in neither');
  assert.ok(/^Last used .* · Its description takes about 20 tokens in every session$/.test(await table.getByRole('row', { name: 'house-style' }).getByTestId('used-cell').getAttribute('title') ?? ''), 'a skill not used says when it last was, and what it costs all the same, on hover', await table.getByRole('row', { name: 'house-style' }).getByTestId('used-cell').getAttribute('title') ?? '');
  await shot('not-used');
  await page.getByTestId('strip-quiet').click();
  assert.equal(await table.getByRole('row', { name: 'tdd' }).getByTestId('used-cell').getAttribute('title'), '2 in your sessions · 3 in sessions your agents started', 'Used says whose sessions, on hover');
  await table.getByRole('row', { name: 'incident-report' }).click();
  await skillDrawer.getByRole('tab', { name: 'Test', exact: true }).click();
  await assert.visible(skillDrawer.getByTestId('check-asked').getByText('It loads only when you type its name. Here you can test the work it does.'), 'its Test tab says what it can do');
  assert.equal(await skillDrawer.getByTestId('check-run').count(), 0, 'and offers no six-prompt test');
  await assert.visible(skillDrawer.getByTestId('work-draft'), 'Does it do the job? leads instead');
  await shot('asked-only');

  // --- No logs: Skills is first, and Sessions says where they would come from.
  clearLogs(home);
  page = await relaunch();
  await assert.visible(page.getByTestId('skill-summary'), 'with no session logs the app opens on Skills', 30000);
  await page.keyboard.press('Meta+1');
  await assert.visible(page.getByTestId('sessions-empty').getByText(/^No sessions yet\. You have \d+ skills\.$/), 'and Sessions says there are none yet, and what you do have');
  await shot('no-logs');
  await page.getByTestId('sessions-empty').getByRole('button', { name: 'Open Skills' }).click();
  await assert.visible(page.getByTestId('skill-summary'), 'one click from them');
};
