// Nothing cut off: every main screen on the score-history fixture plus a loopback team server, with a check on each
// view for any control, label, or chart cut by a box that clips (overflow hidden, or scrolling sideways) or
// by the window's right edge. Ellipses that carry the full text in a title are on purpose and allowed. Run it once per
// window size: VERIFY_VIEWPORT=1440x900, 1200x760 and 960x600 (see SKILL.md). The scripted agent only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openCheck, openTests } from './nav.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
const { connectApp, freshDir, peerAt, teamServer } = await import(pathToFileURL(path.join(REPO, '.agents/skills/verify-skiller/team/harness.mjs')).href);

/** Runs in the page: what is cut off, and what is truncated with an ellipsis (on purpose). */
function clipCheck() {
  const cut = [];
  const truncated = [];
  const name = (el) => {
    const t = (el.getAttribute('aria-label') || el.getAttribute('data-node') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50);
    return `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${t}"`;
  };
  const clips = (s) => /(hidden|auto|scroll|clip)/.test(`${s.overflowX} ${s.overflowY}`);
  const sel = 'button, a, input, select, textarea, [role=button], [role=radio], [role=tab], [role=switch], summary, h1, h2, h3, p, td, th, li, dt, dd, label, svg [data-node], svg text, [data-point], [data-testid], span';
  const seen = new Set();
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || (el.checkVisibility && !el.checkVisibility({ opacityProperty: false, visibilityProperty: true, contentVisibilityAuto: true }))) continue;
    if (r.right > innerWidth + 0.5 && r.left < innerWidth) { cut.push(`${name(el)} past the window's right edge (${Math.round(r.left)}–${Math.round(r.right)} of ${innerWidth})`); continue; }
    if (r.bottom > innerHeight + 0.5 && r.top < innerHeight - 0.5) {
      let scrolls = false;
      for (let a = el.parentElement; a; a = a.parentElement) { const as = getComputedStyle(a); if (/(auto|scroll)/.test(as.overflowY) && a.scrollHeight > a.clientHeight) { scrolls = true; break; } }
      if (!scrolls) { cut.push(`${name(el)} cut by the window's bottom edge with nothing to scroll (${Math.round(r.top)}–${Math.round(r.bottom)} of ${innerHeight})`); continue; }
    }
    // An open popover running over a drawer beside its screen.
    if (el.closest('details[open] > div')) {
      for (const aside of document.querySelectorAll('aside')) {
        const p = aside.getBoundingClientRect();
        if (p.width > 0 && r.right > p.left + 1 && r.left < p.right && r.bottom > p.top && r.top < p.bottom && !aside.contains(el)) { cut.push(`${name(el)} (popover) runs over the drawer ${aside.getAttribute('aria-label')}`); break; }
      }
    }
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const as = getComputedStyle(a);
      if (!clips(as)) continue;
      const p = a.getBoundingClientRect();
      const cutX = (r.left < p.left - 0.5 && r.right > p.left + 0.5) || (r.right > p.right + 0.5 && r.left < p.right - 0.5);
      const cutY = (r.top < p.top - 0.5 && r.bottom > p.top + 0.5) || (r.bottom > p.bottom + 0.5 && r.top < p.bottom - 0.5);
      // A row half scrolled out of a vertical list is scrolling, not clipping.
      const scrollsY = /(auto|scroll)/.test(as.overflowY) && a.scrollHeight > a.clientHeight;
      // A canvas wider than its pane that scrolls sideways (the map at a small size) is scrolling too.
      const scrollsX = /(auto|scroll)/.test(as.overflowX) && a.scrollWidth > a.clientWidth;
      // Scrolled out of view in a box that scrolls that way is not cut; nothing further out decides.
      if ((cutX && scrollsX) || (cutY && scrollsY && !cutX)) break;
      if ((cutX && !scrollsX) || (cutY && !scrollsY)) {
        const key = `${name(el)}|${name(a)}`;
        if (!seen.has(key)) { seen.add(key); cut.push(`${name(el)} cut ${cutX ? 'left/right' : 'top/bottom'} by ${a.tagName.toLowerCase()}.${String(a.className.baseVal ?? a.className).split(' ').slice(0, 3).join('.')} (el ${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)}; box ${Math.round(p.left)},${Math.round(p.top)}–${Math.round(p.right)},${Math.round(p.bottom)})`); }
        break;
      }
    }
    // Spills out of its card: past the left or right edge of the nearest bordered box around it.
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const as = getComputedStyle(a);
      if (parseFloat(as.borderLeftWidth) > 0 && parseFloat(as.borderRightWidth) > 0) {
        const p = a.getBoundingClientRect();
        if (r.left < p.left - 1 || r.right > p.right + 1) cut.push(`${name(el)} spills out of its card ${a.tagName.toLowerCase()} (el ${Math.round(r.left)}–${Math.round(r.right)}; card ${Math.round(p.left)}–${Math.round(p.right)})`);
        break;
      }
    }
    if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && clips(s)) {
      (s.textOverflow === 'ellipsis' ? truncated : cut).push(`${name(el)} text wider than its box (${el.scrollWidth} > ${el.clientWidth})${s.textOverflow === 'ellipsis' ? ' …' : ''}`);
    }
  }
  return { cut, truncated };
}

/**
 * Runs in the page: every visible control a pointer aims at (button, link, summary, tab, radio, checkbox, select) that is
 * smaller than 24 x 24 px (WCAG 2.5.8), or whose middle sits in a window drag region with no no-drag over it (the
 * window takes the click, so it can't be clicked). A link inside a sentence is exempt, as WCAG allows.
 */
function hitCheck() {
  const small = [];
  const dragged = [];
  const name = (el) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const region = (el) => {
    const s = getComputedStyle(el);
    return s.webkitAppRegion || s.getPropertyValue('-webkit-app-region') || s.getPropertyValue('app-region') || '';
  };
  const all = [...document.querySelectorAll('body *')];
  const rects = (want) => all.filter((e) => region(e) === want).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  const drags = rects('drag');
  const noDrags = rects('no-drag');
  const at = (list, x, y) => list.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  for (const el of document.querySelectorAll('button, a[href], summary, [role=button], [role=tab], [role=radio], [role=switch], input[type=checkbox], input[type=radio], select')) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    // The map and the score plots are drawn in SVG: they zoom, and every node and point takes the keyboard too.
    if (el.closest('svg')) continue;
    // A real radio or checkbox inside its label: the label is the target.
    const target = el.matches('input') && el.closest('label') ? el.closest('label').getBoundingClientRect() : r;
    // A link in running text (a sentence around it) is exempt.
    const inline = el.matches('a') && getComputedStyle(el).display === 'inline' && (el.parentElement?.textContent ?? '').trim().length > (el.textContent ?? '').trim().length + 8;
    if (!inline && (target.width < 23.5 || target.height < 23.5)) small.push(`${name(el)} ${Math.round(target.width)}x${Math.round(target.height)}`);
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (at(drags, x, y) && !at(noDrags, x, y)) dragged.push(`${name(el)} at ${Math.round(x)},${Math.round(y)}`);
  }
  return { small, dragged, drags: drags.length };
}

export default async ({ page, assert, shot, run, log }) => {
  const home = path.join(run.dir, 'home');
  makeScoreHistory(home);
  const report = [];
  const hits = [];
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: new RegExp(`^${name}`) });
  const step = async (_n, fn) => fn();
  const settle = () => page.waitForTimeout(500);
  let size = '';
  const snap = async (n) => {
    await settle();
    const file = `${size}-${n}`;
    await shot(file);
    const { cut, truncated } = await page.evaluate(clipCheck);
    report.push({ shot: file, cut, truncated });
    const { small, dragged, drags } = await page.evaluate(hitCheck);
    hits.push({ shot: file, small, dragged, drags });
    log(`${file}: ${cut.length} cut, ${truncated.length} truncated, ${small.length} small targets, ${dragged.length} under a drag region`);
  };
  const [w, h] = (process.env.VERIFY_VIEWPORT ?? '1440x900').split('x').map(Number);
  size = `${w}x${h}`;
  assert.equal((await page.evaluate(() => [innerWidth, innerHeight])).join('x'), size, `the window really is ${size}`);


  const server = teamServer(run, freshDir(run, 'team-server'));
  const peer = peerAt(freshDir(run, 'team-ben'));
  const benHome = path.join(run.dir, 'team-ben');
  server.cli('init', '--team', 'acme', '--owner', 'Ana');
  server.cli('members', 'add', 'Ben', '--role', 'admin');
  await server.start();
  try {
    await page.getByRole('button', { name: 'Rescan' }).click();
    await nav('Sessions').click();
    await assert.visible(page.getByTestId('sessions-answer'), 'Sessions shows');
    await snap('00-sessions');
    await page.locator('summary', { hasText: 'Find missed skills' }).click(); await snap('00b-find-missed'); await page.keyboard.press('Escape');
    await page.locator('[data-session]').first().click();
    await page.getByRole('complementary', { name: 'Session detail' }).getByRole('region', { name: 'Timeline' }).waitFor(); await snap('00c-session');
    await page.keyboard.press('Escape');
    await nav('Skills').click();
    await assert.visible(page.getByTestId('skills-strip'), 'Skills shows');
    await snap('01-solo');
    await openCheck(page, 'bald-mode');
    await snap('01-test');
    await page.getByRole('button', { name: 'Test the work' }).click();
    await page.getByTestId('work-test').locator('[data-field="done"]').first().waitFor({ timeout: 30000 });
    await snap('01-tasks');
    await page.keyboard.press('Escape');

    fs.mkdirSync(path.join(benHome, '.agents/skills/review-guide'), { recursive: true });
    fs.writeFileSync(path.join(benHome, '.agents/skills/review-guide/SKILL.md'), '---\nname: review-guide\ndescription: "How we review pull requests."\n---\n\n# review-guide\n\nRead the diff twice.\n');
    const benCode = server.cli('pair', '--member', 'ben', '--no-wait');
    peer('pair', server.address, benCode.code);
    peer('share', 'review-guide');
    await step('connect', async () => { await connectApp({ page, assert, server, member: 'ana' }); await page.getByRole('status', { name: 'Toast' }).waitFor({ state: 'hidden', timeout: 10000 }); });

    {
      await step('skills', async () => {
        await nav('Skills').click(); await snap('02-skills');
        await page.locator('summary', { hasText: 'Filters' }).click(); await snap('02b-skills-more'); await page.locator('summary', { hasText: 'Filters' }).click();
        await page.getByRole('table', { name: 'Skills' }).locator('tbody tr').filter({ hasText: 'handoff' }).first().click();
        await snap('03-skills-drawer');
        await page.keyboard.press('Escape');
        await openCheck(page, 'architect'); await snap('03d-check-empty');
        await page.getByRole('button', { name: /^Test it/ }).click();
        await page.getByTestId('check-score').waitFor({ timeout: 60000 }); await snap('03f-check-score');
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('tab', { name: 'Folders' }).click();
        for (const kind of [/^Plugins/, /^Built into the tools/, /^Synced from claude\.ai/]) await page.getByRole('region', { name: 'Skills shown' }).getByRole('switch', { name: kind }).check();
        await snap('02c-settings-skills-shown');
        await nav('Skills').click();
        await page.getByRole('radiogroup', { name: 'Whose' }).getByRole('radio', { name: /^From tools/ }).click(); await snap('03b-skills-built-in');
        await page.getByRole('table', { name: 'Skills' }).locator('tbody tr').filter({ hasText: 'skill-creator' }).first().click();
        await snap('03c-skills-built-in-drawer');
        await page.keyboard.press('Escape');
        await page.getByRole('radiogroup', { name: 'Whose' }).getByRole('radio', { name: /^Yours/ }).click();
      });
      await step('add', async () => { await page.getByRole('button', { name: /Add skill/ }).first().click(); await snap('04-add-sheet'); await page.keyboard.press('Escape'); });
      await step('tests', async () => {
        await openTests(page);
        await snap('06-tests');
        await page.getByRole('region', { name: 'History' }).locator('[data-history^="job:"] [data-row-open]').first().click();
        await page.getByTestId('result-line').waitFor();
        await snap('07-result');
        // A try's transcript opens like the app's drawers: beside the result when there is room, the whole view under
        // 1100 px. It closes with ✕ or Esc at every width: the breadcrumb is the one way back, so no second ← Back.
        const result = page.getByRole('region', { name: 'Test result' });
        await result.locator('[data-task] button[title]').first().click();
        const transcript = page.getByRole('complementary', { name: 'Transcript' });
        await transcript.waitFor();
        await snap('07b-transcript');
        const narrow = w < 1100;
        if (narrow) {
          await assert.hidden(result, `at ${size} the transcript is the whole view, the result behind it`);
          await assert.visible(transcript.getByRole('button', { name: 'Close transcript' }), `with ✕ at ${size}`);
          assert.equal(await transcript.getByRole('button', { name: '← Back' }).count(), 0, `and no second ← Back beside the breadcrumb at ${size}`);
        } else {
          await assert.visible(result, `at ${size} the transcript opens beside the result`);
          const crowd = await page.evaluate(() => [...document.querySelectorAll('[aria-label="Test result"] [data-task]')].filter((row) => {
            const title = row.querySelector('button')?.getBoundingClientRect();
            const tries = row.querySelector('[aria-label^="Tries of"]')?.getBoundingClientRect();
            return title && tries && title.right > tries.left + 0.5;
          }).length);
          assert.equal(crowd, 0, `at ${size} no task title runs into its tries beside the transcript`);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth), false, `at ${size} the page never scrolls sideways with the transcript open`);
        await transcript.getByRole('button', { name: 'Close transcript' }).click();
        await assert.hidden(transcript, `the transcript closes at ${size}`);
        await assert.visible(result, 'back on the result');
      });
      await step('inbox', async () => { await nav('Skills').click(); await page.getByTestId('inbox-strip').click(); await settle(); await page.getByTestId('inbox-item').first().click(); await snap('08-inbox'); });
      await step('settings', async () => {
        await page.getByRole('button', { name: 'Settings', exact: true }).click(); await snap('09-settings');
        // Every theme reads by its whole name at every size: the picker drops to two across before a name ellipsizes.
        const names = await page.getByTestId('theme-picker').getByRole('radio').evaluateAll((cards) => cards.map((c) => {
          const n = c.querySelector('.truncate');
          return { name: n?.textContent ?? '', whole: !!n && n.scrollWidth <= n.clientWidth };
        }));
        assert.ok(names.length === 4 && names.every((n) => n.name && n.whole), `theme names read whole (${names.map((n) => `${n.name}${n.whole ? '' : '…'}`).join(', ')})`);
        const tab = page.getByRole('tab', { name: 'Team' });
        if (await tab.count()) { await tab.click(); await snap('10-settings-team'); }
      });
      // Closing a skill at this size: while its copy slips out, the copy keeps the drawer's width and the list is at its
      // width from before the close or at its final one, never squeezed in between (a 50/50 split at 960).
      await step('drawer-exit', async () => {
        await nav('Skills').click();
        await page.getByRole('table', { name: 'Skills' }).getByRole('row', { name: 'bald-mode' }).click();
        await page.getByRole('complementary', { name: 'Skill detail' }).waitFor();
        await page.waitForTimeout(700);
        const frames = page.evaluate(() => new Promise((done) => {
          const list = document.querySelector('section[aria-label="Skills"]');
          const aside = document.querySelector('aside[aria-label="Skill detail"]');
          const before = { list: list.getBoundingClientRect().width, aside: aside.getBoundingClientRect().width };
          const seen = [];
          let quiet = 0;
          const look = () => {
            const ghost = document.querySelector('.exit-out');
            if (ghost) seen.push({ list: list.getBoundingClientRect().width, ghost: ghost.getBoundingClientRect().width });
            if (!ghost && seen.length) quiet++;
            if (quiet > 2 || (seen.length === 0 && quiet === 0 && performance.now() - t0 > 1500)) return done({ before, after: list.getBoundingClientRect().width, seen });
            requestAnimationFrame(look);
          };
          const t0 = performance.now();
          requestAnimationFrame(look);
        }));
        await page.keyboard.press('Escape');
        const { before, after, seen } = await frames;
        const near = (a, b) => Math.abs(a - b) < 1;
        const odd = seen.filter((f) => !near(f.ghost, before.aside) || !(near(f.list, before.list) || near(f.list, after)));
        assert.ok(seen.length > 0 && odd.length === 0, `${size}: closing a skill, the list is never squeezed beside its exit (${seen.length} exit frames, list ${Math.round(before.list)}→${Math.round(after)} px${odd.length ? `, odd: ${JSON.stringify(odd.slice(0, 3))}` : ''})`);
      });
    }
  } finally {
    await server.stop();
    fs.writeFileSync(path.join(run.dir, 'clip-report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(run.dir, 'hit-report.json'), JSON.stringify(hits, null, 2));
  }
  const all = report.flatMap((r) => r.cut.map((c) => `${r.shot}: ${c}`));
  assert.equal(all.length, 0, `nothing is cut on any screen at any size (${all.length}: ${all.slice(0, 4).join(' | ')})`);
  const small = [...new Set(hits.flatMap((h) => h.small))];
  assert.equal(small.length, 0, `every button and link is at least 24 x 24 px (${small.length}: ${small.slice(0, 6).join(' | ')})`);
  assert.ok(hits.some((h) => h.drags > 0), 'the drag check sees the window\'s drag regions (the sidebar\'s top, each title row)');
  const dragged = [...new Set(hits.flatMap((h) => h.dragged))];
  assert.equal(dragged.length, 0, `no button or link sits in a window drag region (${dragged.length}: ${dragged.slice(0, 6).join(' | ')})`);
};
