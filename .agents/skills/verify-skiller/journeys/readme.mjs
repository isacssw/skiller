// The README's picture of Sessions: a believable week on the fixture home, one session open with its answer to "Did it
// follow the skill?". Writes readme-sessions.png at the screen's own density; assets/readme/sessions.png is made from it:
//   ffmpeg -i readme-sessions.png -vf "split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none" -pred mixed assets/readme/sessions.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const MISSED = 'Interview me about the import job before we plan it';
const STEPS = ['Write the failing test before the code.', 'Keep the diff under 200 lines.', 'Run the whole suite before you finish.', 'Say what you left out.'];
const REVIEW = { misses: [{ match: MISSED, skill: 'grill-me', quote: MISSED, why: 'You asked to be questioned about a plan.' }], repeats: [] };
const FOLLOWED = [
  { instruction: STEPS[0], result: 'done', evidence: 'The new test fails on a 3-way split', step: 0, reason: null },
  { instruction: STEPS[1], result: 'done', evidence: '2 files changed, 31 insertions(+), 6 deletions(-)', step: 0, reason: null },
  { instruction: STEPS[2], result: 'skipped', evidence: 'pnpm test invoices', step: 0, reason: 'It ran only the invoice tests, then committed.' },
  { instruction: STEPS[3], result: 'done', evidence: 'Left out: credit notes still round the old way.', step: 0, reason: null },
];

export const seed = async ({ home }) => {
  const { withFakeAgent } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
  const { claudeSession, codexSession, prompt, command, skillTool, bash, say } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-sessions.ts')).href);
  withFakeAgent(home, ['--review', JSON.stringify(REVIEW), '--followed', JSON.stringify(FOLLOWED)]);
  // The scripted agent, under the name a reader knows.
  const agentFile = path.join(home, '.skiller/agent.json');
  fs.writeFileSync(agentFile, fs.readFileSync(agentFile, 'utf8').replace('Scripted agent', 'Claude Code'));
  for (const dir of ['.claude/projects', '.codex/sessions']) fs.rmSync(path.join(home, dir), { recursive: true, force: true });
  const claude = path.join(home, '.claude/skills');
  const skill = (name, description, body) => {
    fs.mkdirSync(path.join(claude, name), { recursive: true });
    fs.writeFileSync(path.join(claude, name, 'SKILL.md'), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n\n${body}\n`);
    return { name, description, body };
  };
  const smallPrs = skill('small-prs', 'Ship work small and tested. Use for any code change.', STEPS.map((s) => `- ${s}`).join('\n'));
  const offered = [
    smallPrs, skill('release-notes', 'Write release notes from merged pull requests.', '- One line per change.'), skill('api-review', 'Review an endpoint before it ships.', '- Check the errors.'),
    { name: 'grill-me', description: 'Interview the user about a plan.' }, { name: 'tdd', description: 'Test first.' },
  ].map(({ name, description }) => ({ name, description }));
  const at = (daysAgo, hour, minute) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hour, minute, 0, 0); return d; };
  const cwd = (project) => `/Users/you/src/${project}`;
  // The text of the skill as Claude Code logs it beside the load, so the check reads against that very copy.
  const loaded = { kind: 'row', row: { type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: `Base directory for this skill: ${path.join(claude, 'small-prs')}\n\n# small-prs\n\n${smallPrs.body}` }] } } };
  claudeSession(home, { id: 'invoices', cwd: cwd('billing'), startedAt: at(1, 16, 42), offered, steps: [
    prompt('Split invoices lose a cent on three-way splits'), skillTool('small-prs'), loaded, say('The new test fails on a 3-way split. Now the fix.'), bash('pnpm test invoices', { output: '41 passed' }),
    prompt('Also cover refunds'), bash('git diff --stat', { output: '2 files changed, 31 insertions(+), 6 deletions(-)' }), bash('git commit -m "Round the last share"'), say('Committed. Left out: credit notes still round the old way.'), prompt('Thanks, ship it'),
  ] });
  codexSession(home, { id: 'refunds', cwd: cwd('api'), startedAt: at(1, 14, 5), offered: offered.filter((s) => s.name !== 'api-review'), steps: [prompt('Use the api-review skill on the refunds endpoint'), say('Looked it over.')] });
  claudeSession(home, { id: 'dates', cwd: cwd('web'), startedAt: at(1, 11, 20), offered, steps: [command('tdd', 'the date parser'), say('Covered.')] });
  claudeSession(home, { id: 'import', cwd: cwd('api'), startedAt: at(1, 9, 48), offered, steps: [prompt(MISSED), say('Here is a plan.')] });
  claudeSession(home, { id: 'notes', cwd: cwd('web'), startedAt: at(2, 17, 31), offered, steps: [prompt('Write the release notes for 2.4'), skillTool('release-notes'), say('Done.')] });
  claudeSession(home, { id: 'safari', cwd: cwd('web'), startedAt: at(2, 15, 12), offered, steps: [prompt('Why does the checkout page flicker in Safari?'), say('A late font.')] });
  claudeSession(home, { id: 'search', cwd: cwd('mobile'), startedAt: at(2, 10, 7), offered, steps: [prompt('Search should remember the last filter'), skillTool('small-prs'), say('It does now.')] });
  claudeSession(home, { id: 'upgrade', cwd: cwd('api'), startedAt: at(3, 16, 3), offered, steps: [prompt('Upgrade the queue library and fix what breaks'), skillTool('small-prs'), say('Upgraded.')] });
  claudeSession(home, { id: 'why', cwd: cwd('billing'), startedAt: at(3, 9, 26), offered, steps: [prompt('Which jobs touch the ledger table?'), say('Three of them.')] });
  codexSession(home, { id: 'flaky', cwd: cwd('web'), startedAt: at(4, 13, 55), offered, steps: [command('tdd', 'the flaky upload test'), say('Fixed.')] });
  claudeSession(home, { id: 'docs', cwd: cwd('docs'), startedAt: at(5, 11, 2), offered, steps: [prompt('Shorten the setup page'), say('Shorter.')] });
};

export default async ({ page, assert, shot, outDir }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only');
  await assert.visible(page.getByTestId('sessions-answer').filter({ hasText: '6 of 11 sessions used a skill' }), 'a week of sessions', 30000);
  await page.locator('summary', { hasText: 'Find missed skills' }).click();
  await page.getByTestId('review-start').click();
  await assert.visible(page.getByTestId('look-miss').filter({ hasText: MISSED }), 'a miss that fits its skill', 60000);
  await shot('findings');
  const drawer = page.getByRole('complementary', { name: 'Session detail' });
  await page.locator('[data-session]').filter({ hasText: 'Split invoices' }).click();
  await drawer.getByRole('button', { name: 'Check small-prs' }).click();
  await assert.visible(drawer.getByTestId('follow-counts').getByText('1 skipped'), 'and an answer with the reason', 60000);
  // Nothing hovered, nothing focused, at twice the density, as on a Mac's own screen.
  await page.mouse.move(110, 500);
  await page.evaluate(() => { document.activeElement?.blur(); document.querySelector('section[aria-label=Sessions]').scrollTop = 0; });
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  await page.waitForTimeout(600);
  await shot('followed');
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(outDir, 'readme-sessions.png'), Buffer.from(data, 'base64'));
  await cdp.send('Emulation.clearDeviceMetricsOverride');
};
