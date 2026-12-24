// Keyboard only, outside the map (workflows.mjs covers it). Run at 1440x900 and VERIFY_VIEWPORT=960x600. No mouse after launch: ⌘K to move between screens, Tab, arrows,
// Enter, Escape. Every Tab stop must show a visible focus indicator; Enter opens what a click opens; Escape closes it
// and gives focus back.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
const { connectApp, freshDir, peerAt, teamServer } = await import(pathToFileURL(path.join(REPO, '.agents/skills/verify-skiller/team/harness.mjs')).href);

/** Runs in the page: the focused element and whether its focus shows. */
function focusInfo() {
  const el = document.activeElement;
  if (!el || el === document.body) return { name: 'body', visible: false };
  const s = getComputedStyle(el);
  const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
  const shadow = s.boxShadow && s.boxShadow !== 'none';
  const ring = !!el.querySelector?.('[data-focus-ring]') || el.matches?.(':focus-visible') && (outline || shadow);
  const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const r = el.getBoundingClientRect();
  const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  return { name: `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} "${label}"`, visible: (outline || shadow || ring) && onScreen, focusVisible: el.matches(':focus-visible') };
}

export default async ({ page, assert, shot, run, log }) => {
  makeScoreHistory(path.join(run.dir, 'home'));
  const server = teamServer(run, freshDir(run, 'team-server'));
  const peer = peerAt(freshDir(run, 'team-ben'));
  const benHome = path.join(run.dir, 'team-ben');
  server.cli('init', '--team', 'acme', '--owner', 'Ana');
  server.cli('members', 'add', 'Ben', '--role', 'admin');
  await server.start();
  const report = [];
  try {
    // Setup with the mouse (pairing a team is not what this proves), then hands off the mouse.
    await page.getByRole('button', { name: 'Rescan' }).click();
    fs.mkdirSync(path.join(benHome, '.agents/skills/review-guide'), { recursive: true });
    fs.writeFileSync(path.join(benHome, '.agents/skills/review-guide/SKILL.md'), '---\nname: review-guide\ndescription: "How we review pull requests."\n---\n\n# review-guide\n\nRead the diff twice.\n');
    const benCode = server.cli('pair', '--member', 'ben', '--no-wait');
    peer('pair', server.address, benCode.code);
    peer('share', 'review-guide');
    await connectApp({ page, assert, server, member: 'ana' });
    await page.waitForTimeout(1000);
    await page.mouse.move(0, 0);
    log('--- keyboard only from here');

    const k = async (key) => { await page.keyboard.press(key); if (process.env.KB_TRACE) log(`${key} → ${await page.evaluate(() => { const a = document.activeElement; return `${a?.tagName}[${a?.getAttribute('aria-label') ?? a?.textContent?.slice(0, 20)}]`; })} drawer=${await page.locator('aside[aria-label="Skill detail"]').count()}`); };
    const go = async (screen) => {
      await k('Meta+k');
      await assert.visible(page.getByRole('dialog', { name: 'Quick jump' }), `⌘K opens Quick jump (for ${screen})`);
      await page.keyboard.type(screen);
      await k('Enter');
      await page.waitForTimeout(500);
    };
    const tabs = async (screen, n) => {
      const stops = [];
      for (let i = 0; i < n; i += 1) {
        await k('Tab');
        const f = await page.evaluate(focusInfo);
        stops.push(f);
      }
      const hidden = stops.filter((s) => !s.visible);
      report.push({ screen, stops });
      assert.equal(hidden.length, 0, `${screen}: every one of ${n} Tab stops shows its focus${hidden.length ? ` (${hidden.map((h) => h.name).slice(0, 4).join(' | ')})` : ''}`);
      return stops;
    };

    /** Tab until the focused element matches `selector` (never the mouse, never focus()). */
    const tabTo = async (selector, what, max = 40, text = '') => {
      for (let i = 0; i < max; i += 1) {
        await k('Tab');
        if (await page.evaluate(([sel, t]) => !!document.activeElement?.matches(sel) && (document.activeElement?.textContent ?? '').includes(t), [selector, text])) return true;
      }
      assert.ok(false, `Tab reaches ${what}`);
      return false;
    };

    // Sessions: Tab to the newest session, Enter opens it, Escape closes it and focus returns to its row; arrows move.
    await go('Sessions');
    await assert.visible(page.getByTestId('sessions-answer'), 'Sessions by keyboard');
    await tabTo('[data-session]', 'the newest session');
    const session = await page.evaluate(() => document.activeElement?.getAttribute('data-session'));
    await k('Enter');
    await assert.visible(page.getByRole('complementary', { name: 'Session detail' }), 'Enter opens the session');
    await tabs('Session drawer', 4);
    await tabTo('aside[aria-label="Session detail"] button, aside[aria-label="Session detail"] summary', 'a control in the session');
    await k('Escape');
    await assert.hidden(page.getByRole('complementary', { name: 'Session detail' }), 'Escape closes the session');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-session')), session, 'focus goes back to its row');
    await k('ArrowDown');
    assert.ok(await page.evaluate((id) => { const at = document.activeElement?.getAttribute('data-session'); return !!at && at !== id; }, session), 'ArrowDown moves to the next session');

    // Skills: Tab to the first row, Enter opens its drawer, Escape closes it and focus returns to the row.
    await go('Skills');
    await assert.visible(page.getByRole('table', { name: 'Skills' }), 'Skills by keyboard');
    await tabs('Skills', 10);
    const firstRow = page.getByRole('table', { name: 'Skills' }).locator('tbody tr').first();
    const rowName = await firstRow.getAttribute('aria-label');
    await tabTo('table[aria-label="Skills"] tbody tr', 'the first skill row');
    const focusedRow = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    assert.equal(focusedRow, rowName, 'Tab after the toolbar lands on the first row');
    await k('Enter');
    await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }), `Enter on the ${rowName} row opens its drawer`);
    await shot('skills-drawer-keyboard');
    await tabs('Skill drawer', 8);
    // Escape from inside the drawer (in a narrow window Tab runs on into the sidebar).
    await tabTo('aside[aria-label="Skill detail"] button', 'a button in the drawer');
    await k('Escape');
    await assert.hidden(page.getByRole('complementary', { name: 'Skill detail' }), 'Escape closes the drawer');
    const back = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    assert.equal(back, rowName, 'focus goes back to the row the drawer came from');
    await k('ArrowDown');
    const next = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);
    assert.ok(next !== rowName, `ArrowDown moves to the next row (${next})`);

    // A skill's Test tab: Enter on the row, the tabs by the arrow keys, its buttons by Tab.
    await k('Enter');
    await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }), 'Enter opens the next row\'s drawer');
    await tabTo('[role="tab"][aria-selected="true"]', 'the selected drawer tab');
    await k('ArrowRight');
    await assert.visible(page.getByRole('tab', { name: 'Test', selected: true }), 'ArrowRight picks the Test tab');
    await tabs('Test tab', 4);
    await shot('check-tab-keyboard');
    // Escape on an ⓘ hides its tip first; the next Escape closes the drawer (below 1100 px it fills the pane).
    const onTip = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'info-tip');
    await k('Escape');
    if (onTip) {
      await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }), 'Escape on an ⓘ hides its tip, not the drawer');
      await k('Escape');
    }
    await assert.hidden(page.getByRole('complementary', { name: 'Skill detail' }), 'Escape closes the drawer');

    await go('Tests');
    await assert.visible(page.getByRole('heading', { name: 'Tests', exact: true }), 'Tests by keyboard');
    await tabs('Tests', 4);

    // Inbox: the strip's Inbox button, then Tab to an item, Enter opens it.
    await go('Skills');
    await tabTo('[data-testid="inbox-strip"]', 'the Inbox button on the strip');
    await k('Enter');
    await assert.visible(page.getByTestId('inbox-item').first(), 'Inbox by keyboard');
    await tabs('Inbox', 6);
    await tabTo('[data-testid="inbox-item"], [data-testid="inbox-item"] *', 'an Inbox item');
    await k('Enter');
    await assert.visible(page.getByTestId('proposal-detail').first(), 'Enter on an Inbox item opens it');
    await shot('inbox-keyboard');

    // Settings: the tabs move with the arrow keys.
    await go('Settings');
    const general = page.getByRole('tab', { name: 'General' });
    await assert.visible(general, 'Settings by keyboard');
    await tabTo('[role="tab"][aria-selected="true"]', 'the selected Settings tab');
    await k('ArrowRight');
    const tabName = await page.evaluate(() => document.activeElement?.textContent?.trim());
    assert.equal(tabName, 'Agent', 'ArrowRight moves to the next Settings tab');
    await tabs('Settings', 8);
    await shot('settings-keyboard');

    // Add skill sheet: opens from the keyboard, traps Tab, Escape closes.
    await go('Skills');
    await tabTo('button', 'Add skill', 40, 'Add skill');
    await k('Enter');
    const sheet = page.getByRole('dialog').first();
    await assert.visible(sheet, 'Enter opens the Add sheet');
    await tabs('Add sheet', 8);
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'));
    assert.ok(inside, 'Tab stays inside the Add sheet');
    await k('Escape');
    await assert.hidden(sheet, 'Escape closes the Add sheet');
  } finally {
    await server.stop();
    fs.writeFileSync(path.join(run.dir, 'keyboard-report.json'), JSON.stringify(report, null, 2));
  }
};
