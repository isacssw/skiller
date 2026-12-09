// Skills as home, and the shell, on three homes: the fixture (with a month of session logs), a 400-skill library with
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

  // --- The fixture home: Skills is the first screen, ranked by use.
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is the first screen, with the strip over it');
  assert.equal(await places.getByRole('button').count(), 1, 'the sidebar has one place, Skills (no Overview, Workflows, Evals or Inbox)');
  await assert.visible(places.getByRole('button', { name: 'Skills' }).and(page.locator('[aria-current="page"]')), 'and marks it');
  await assert.visible(page.getByRole('button', { name: 'Settings' }), 'Settings sits in the footer');
  assert.equal(await page.getByTestId('team-tile').count(), 0, 'no Team tile until a team is connected');
  assert.equal(await text('skill-summary'), '8 of yours · last 30 days of Claude Code and Codex logs', 'one line: how many, and the window and logs the uses come from');
  assert.equal(await text('strip-used-number'), '4', 'Used: 4 skills loaded in the last 30 days');
  assert.equal(await text('strip-quiet-number'), '4', 'Quiet: 4 none of your agents loaded');
  assert.equal(await text('strip-checked-number'), '0', 'Checked: none yet');
  assert.equal(JSON.stringify(await rows.evaluateAll((r) => r.slice(0, 4).map((x) => x.getAttribute('aria-label')))), JSON.stringify(['bald-mode', 'architect', 'tdd', 'grill-me']), 'rows rank by use: 4×, 3×, 2×, 1×');
  await assert.visible(table.getByRole('row', { name: 'deslop' }).getByTestId('used-cell').getByText('quiet'), 'deslop: quiet (its one use was 40 days ago)');
  assert.equal(await page.getByTestId('inbox-strip').count(), 0, 'no Inbox button with nothing in it');
  assert.equal(await page.getByText(/no evals? yet/i).count(), 0, 'no "no eval yet" anywhere');
  await shot('home-fixture');

  await page.getByTestId('strip-quiet').click();
  assert.equal(await rows.count(), 4, 'Quiet filters to the 4 quiet skills');
  await assert.visible(table.getByRole('row', { name: 'orphan' }), 'orphan among them');
  await page.getByTestId('strip-quiet').click();
  assert.equal(await rows.count(), 8, 'clicking it again shows all 8');

  // A skill that calls others has a Map tab; its map opens with a back bar to the skill.
  await table.getByRole('row', { name: 'bald-mode' }).click();
  await assert.visible(detail.getByRole('tab', { name: 'Map' }), 'bald-mode calls other skills: it has a Map tab');
  await detail.getByRole('tab', { name: 'Map' }).click();
  await shot('map-tab');
  await detail.getByRole('button', { name: 'Open the map' }).click();
  await assert.visible(page.getByTestId('view-bar'), 'the map opens with a back bar');
  await assert.visible(page.getByTestId('workflow-summary').getByText(/\d+ skills · \d+ docs · \d+ calls/), 'bald-mode\'s map');
  await assert.visible(places.getByRole('button', { name: 'Skills' }).and(page.locator('[aria-current="page"]')), 'the sidebar still marks Skills: the map is part of a skill');
  await shot('map-view');
  await page.getByTestId('view-back').click();
  await assert.visible(detail.getByRole('heading', { name: 'bald-mode' }), 'back returns to bald-mode');
  await assert.visible(detail.getByRole('tab', { name: 'Map', selected: true }), 'on its Map tab, where you left');
  await table.getByRole('row', { name: 'orphan' }).click();
  assert.equal(await detail.getByRole('tab', { name: 'Map' }).count(), 0, 'orphan calls nothing: no Map tab');
  await page.keyboard.press('Escape');

  // ⌘K jumps to a skill or a screen; there is no workflow kind any more.
  await page.keyboard.press('Meta+k');
  const jump = page.getByRole('dialog', { name: 'Quick jump' });
  await assert.visible(jump, '⌘K opens quick jump');
  const screens = await jump.getByRole('option').allInnerTexts().catch(() => []);
  assert.ok(screens.length > 0 && screens.every((s) => /Skills|Settings/.test(s)), `with no query: the two screens (${screens.join(' / ')})`);
  await jump.getByLabel('Jump to').fill('archi');
  await shot('quick-jump');
  await page.keyboard.press('Enter');
  await assert.hidden(jump, 'Enter closes it');
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'and opens architect in Skills');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  await assert.visible(page.getByRole('region', { name: 'Agent folders' }).getByText('~/.agents/skills'), 'Settings lists the agent folders it reads');
  await shot('settings');
  await places.getByRole('button', { name: 'Skills' }).click();

  // --- A large library with no session logs: no Used or Quiet, never zeros.
  await reseed(() => makeLargeLibrary(home, 400));
  await page.waitForFunction(() => /^400 of yours/.test(document.querySelector('[data-testid="skill-summary"]')?.textContent ?? ''), null, { timeout: 30000 });
  assert.equal(await text('skill-summary'), '400 of yours · 16 drifted', 'large library: 400 of yours, 16 drifted');
  assert.equal(await page.getByTestId('strip-used').count(), 0, 'no logs to read: no Used tile, not "0 used"');
  assert.equal(await page.getByTestId('strip-quiet').count(), 0, 'nor Quiet');
  await shot('home-large');

  // --- An empty home.
  await reseed();
  await assert.visible(page.getByTestId('skills-empty').getByText('No skills yet. + Add skill brings one from GitHub, or makes a new one.'), 'empty home: one line on what to do', 30000);
  assert.equal(await page.getByTestId('skills-strip').count(), 0, 'and no strip of zeros');
  await shot('home-empty');
};
