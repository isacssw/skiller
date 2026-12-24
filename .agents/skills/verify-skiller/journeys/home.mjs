// Skills and the shell, on three homes: the fixture (with a month of session logs), a 400-skill library with
// no logs, and an empty home. Between homes the journey rewrites the scratch home (never a real one) and clicks Rescan.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeLargeLibrary } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);

export default async ({ page, assert, shot, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it rewrites the scratch home');
  const home = path.join(run.dir, 'home');
  const places = page.getByRole('navigation', { name: 'Places' });
  const table = page.getByRole('table', { name: 'Skills' });
  const rows = table.locator('tbody tr[data-skill]');
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const text = async (id) => (await page.getByTestId(id).innerText()).trim();

  /** Empties the scratch home, refills it, and rescans. Only ever the run folder's home. */
  const reseed = async (fill) => {
    if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to touch ${home}`);
    for (const entry of fs.readdirSync(home)) fs.rmSync(path.join(home, entry), { recursive: true, force: true });
    fill?.();
    await page.getByRole('button', { name: 'Rescan' }).click();
  };

  // --- The fixture home has session logs: Sessions is the first screen. Then Skills, ranked by use.
  await assert.visible(places.getByRole('button', { name: 'Sessions' }).and(page.locator('[aria-current="page"]')), 'with session logs, the app opens on Sessions');
  assert.equal(JSON.stringify((await places.getByRole('button').allInnerTexts()).map((t) => t.trim())), JSON.stringify(['Sessions', 'Skills', 'Tests']), 'Sessions, Skills and Tests in Places');
  await page.keyboard.press('Meta+2');
  await assert.visible(page.getByTestId('skills-strip'), '⌘2 opens Skills, with the strip over it');
  const tests = places.getByRole('button', { name: 'Tests' });
  await assert.visible(tests, 'Tests has a sidebar button');
  await assert.visible(places.getByRole('button', { name: 'Skills' }).and(page.locator('[aria-current="page"]')), 'and marks it');
  await assert.visible(page.getByRole('button', { name: 'Settings' }), 'Settings sits in the footer');
  assert.equal(await page.getByTestId('team-tile').count(), 0, 'no Team tile until a team is connected');
  assert.equal(await text('skill-summary'), '8 of yours', 'one line: how many (the Used tile\'s ⓘ names the logs)');
  assert.equal(await text('strip-used-number'), '4', 'Used: 4 skills loaded in the last 30 days');
  assert.equal(await text('strip-quiet-number'), '4', 'Not used: 4 none of your agents loaded');
  assert.equal(await text('strip-checked-number'), '0', 'Tested: none yet');
  assert.equal(JSON.stringify(await rows.evaluateAll((r) => r.slice(0, 4).map((x) => x.getAttribute('aria-label')))), JSON.stringify(['bald-mode', 'architect', 'tdd', 'grill-me']), 'rows rank by use: 4×, 3×, 2×, 1×');
  await assert.visible(table.getByRole('row', { name: 'deslop' }).getByTestId('used-cell').getByText('not used'), 'deslop: not used (its one use was 40 days ago)');
  assert.equal(await page.getByTestId('inbox-strip').count(), 0, 'no Inbox button with nothing in it');
  assert.equal(await page.getByText(/no evals? yet/i).count(), 0, 'no "no eval yet" anywhere');
  await shot('home-fixture');

  await page.getByTestId('strip-quiet').click();
  assert.equal(await rows.count(), 4, 'Not used filters to those 4');
  await assert.visible(table.getByRole('row', { name: 'orphan' }), 'orphan among them');
  await page.getByTestId('strip-quiet').click();
  assert.equal(await rows.count(), 8, 'clicking it again shows all 8');

  await table.getByRole('row', { name: 'bald-mode' }).click();
  await assert.visible(detail.getByRole('tab', { name: 'Skill', selected: true }), 'the Skill tab opens first');
  await assert.visible(detail.getByTestId('skill-calls').filter({ hasText: /architect/ }), 'the skill lists the skills it calls');
  assert.equal(await detail.getByRole('tab').count(), 3, 'the drawer has three tabs');
  await assert.visible(detail.getByRole('tab', { name: 'Test' }), 'Test');
  await assert.visible(detail.getByRole('tab', { name: 'Agents' }), 'Agents');
  await shot('skill-calls');
  await page.keyboard.press('Escape');
  await tests.click();
  await assert.visible(tests.and(page.locator('[aria-current="page"]')), 'Tests is current');
  assert.equal(await places.locator('[aria-current="page"]').count(), 1, 'only one current place');
  await assert.visible(page.getByRole('heading', { name: 'Tests', exact: true }), 'Tests opens the list');
  assert.equal(await page.getByTestId('view-bar').count(), 0, 'no breadcrumb on a top-level screen');
  await shot('tests');

  // ⌘K jumps to a skill or a screen; there is no workflow kind any more.
  await page.keyboard.press('Meta+k');
  const jump = page.getByRole('dialog', { name: 'Quick jump' });
  await assert.visible(jump, '⌘K opens quick jump');
  const screens = await jump.getByRole('option').allInnerTexts().catch(() => []);
  assert.ok(screens.length === 4 && ['Sessions', 'Skills', 'Tests', 'Settings'].every((name, i) => screens[i].includes(name)), 'quick jump matches the sidebar');
  await jump.getByLabel('Jump to').fill('Inbox');
  assert.equal(await jump.getByRole('option').count(), 0, 'solo Quick jump has no Inbox');
  await jump.getByLabel('Jump to').fill('archi');
  await shot('quick-jump');
  await page.keyboard.press('Enter');
  await assert.hidden(jump, 'Enter closes it');
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'and opens architect in Skills');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  await page.getByRole('region', { name: 'Agent folders' }).locator('summary').click(); // the table sits behind one disclosure
  await assert.visible(page.getByRole('region', { name: 'Agent folders' }).getByText('~/.agents/skills'), 'Settings lists the agent folders it reads');
  await shot('settings');
  await places.getByRole('button', { name: 'Skills' }).click();

  // --- A large library with no session logs: no Used or Not used, never zeros.
  await reseed(() => makeLargeLibrary(home, 400));
  await page.waitForFunction(() => /^400 of yours/.test(document.querySelector('[data-testid="skill-summary"]')?.textContent ?? ''), null, { timeout: 30000 });
  assert.equal(await text('skill-summary'), '400 of yours · 16 drifted', 'large library: 400 of yours, 16 drifted');
  assert.equal(await page.getByTestId('strip-used').count(), 0, 'no logs to read: no Used tile, not "0 used"');
  assert.equal(await page.getByTestId('strip-quiet').count(), 0, 'nor Not used');
  await shot('home-large');

  // --- An empty home.
  await reseed();
  await assert.visible(page.getByTestId('skills-empty').getByText('No skills yet.', { exact: true }), 'empty home: one line on what to do', 30000);
  assert.equal(await page.getByTestId('skills-strip').count(), 0, 'and no strip of zeros');
  await shot('home-empty');
};
