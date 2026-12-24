// The motion, recorded at its real frame rate (a CDP screencast, not the drive's 250 ms frames): the first launch's
// list arriving, the drawer gliding in and swapping, the sidebar mark gliding, a theme crossfade, and the cut when a
// quick test lands. Each clip goes to <outDir>/clips/<name>.mp4, timed from the frames' own timestamps. With
// VERIFY_THEME=<id> the clips are shot in that theme. Asserts the motion's end states; the clips are for a viewer.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openSkills } from './nav.mjs';

export default async ({ page, assert, outDir }) => {
  const clipsDir = path.join(outDir, 'clips');
  fs.mkdirSync(clipsDir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const { W, H } = await page.evaluate(() => ({ W: innerWidth, H: innerHeight }));

  /** A JPEG's pixel size, from its start-of-frame marker. */
  const jpegSize = (buf) => {
    for (let i = 2; i < buf.length - 9;) {
      if (buf[i] !== 0xff) return undefined;
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xc3) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return undefined;
  };

  /** Records `act` into clips/<name>.mp4 with a CDP screencast, timed by the frames' own timestamps, scaled to 2x. */
  const clip = async (name, act, { pad = 500 } = {}) => {
    const dir = path.join(clipsDir, `${name}-frames`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const frames = [];
    const onFrame = async ({ data, metadata, sessionId }) => {
      const file = path.join(dir, `${String(frames.length).padStart(4, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({ file, t: metadata.timestamp });
      await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    };
    cdp.on('Page.screencastFrame', onFrame);
    const start = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, everyNthFrame: 1 });
    await start();
    await page.waitForTimeout(250);
    let from = 0;
    // fresh(): drops the frames so far; restart(): a reload ends the screencast, so start it again.
    await act({ fresh: () => { from = frames.length; }, restart: start, stop: () => cdp.send('Page.stopScreencast') });
    await page.waitForTimeout(pad);
    await cdp.send('Page.stopScreencast');
    cdp.off('Page.screencastFrame', onFrame);
    frames.splice(0, from);
    // A frame of another size can be the window drawn at half scale in one corner (same shape, so the shape can't
    // tell): keep only the clip's own size, the one most frames have, and let the frames around a dropped one cover it.
    const shapes = new Map();
    for (const f of frames) {
      const size = jpegSize(fs.readFileSync(f.file));
      f.key = size ? `${size.w}x${size.h}` : '?';
      shapes.set(f.key, (shapes.get(f.key) ?? 0) + 1);
    }
    const [main] = [...shapes].sort((a, b) => b[1] - a[1])[0] ?? ['?'];
    const [mw, mh] = main.split('x').map(Number);
    const whole = Math.abs(mw / mh - W / H) < 0.01 ? frames.filter((f) => f.key === main) : [];
    if (whole.length < 2) return assert.inconclusive(`${name}: the window painted no whole frames`);
    if (whole.length < frames.length * 0.6) return assert.inconclusive(`${name}: only ${whole.length} of ${frames.length} frames show the whole window (${[...shapes].map(([k, n]) => `${k}×${n}`).join(', ')})`);
    const list = [];
    whole.forEach((f, i) => {
      const next = whole[i + 1];
      list.push(`file '${f.file}'`, `duration ${Math.max(1 / 120, (next ? next.t - f.t : 0.5)).toFixed(4)}`);
    });
    list.push(`file '${whole.at(-1).file}'`);
    fs.writeFileSync(path.join(dir, 'list.txt'), list.join('\n'));
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', `fps=60,scale=${W * 2}:${H * 2},format=yuv420p`, '-c:v', 'libx264', '-crf', '18', path.join(clipsDir, `${name}.mp4`)]);
    // The window paints only while something changes: judge the pace by the gaps while it moves (under 100 ms).
    const gaps = whole.slice(1).map((f, i) => f.t - whole[i].t).filter((g) => g < 0.1).sort((x, y) => x - y);
    const fps = gaps.length ? 1 / gaps[Math.floor(gaps.length / 2)] : 0;
    assert.ok(fps >= 40, `${name}: ${whole.length} frames, ${fps.toFixed(0)} fps while moving`);
  };

  const table = page.getByRole('table', { name: 'Skills' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const places = page.getByRole('navigation', { name: 'Places' });
  await openSkills(page);
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is open');

  const theme = process.env.VERIFY_THEME;
  if (theme) {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByTestId('theme-picker').locator(`[data-theme-id="${theme}"]`).click();
    await places.getByRole('button', { name: 'Skills' }).click();
  }

  // 1. A launch, then Skills: its first rows arrive one after another and the strip counts up (a reload is a fresh launch).
  await clip('01-launch', async ({ fresh, restart, stop }) => {
    await stop();
    await page.reload({ waitUntil: 'commit' });
    fresh(); // frames of the old page, still arriving, would show it twice
    await restart();
    await places.getByRole('button', { name: 'Skills' }).click();
    await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Skills"] tbody tr').length > 0, null, { timeout: 20000 });
    await page.waitForTimeout(900);
  });
  assert.equal(await page.getByTestId('strip-used-number').innerText(), '4', 'the count lands on the true number');

  // 2. The drawer glides in, a second skill only crossfades, Escape closes it and it slips out (a still copy plays the
  // exit, useExitGhost); the sidebar's mark glides between places.
  await page.evaluate(() => {
    window.__ghosts = 0;
    new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.classList.contains('exit-out')) { window.__ghosts++; window.__exit = getComputedStyle(n).animationName; } })
      .observe(document.body, { childList: true, subtree: true });
  });
  const ghosts = () => page.evaluate(() => window.__ghosts);
  await clip('02-drawer', async () => {
    await table.getByRole('row', { name: 'bald-mode' }).click();
    await detail.waitFor();
    await page.waitForTimeout(700);
    // The header (name, actions, tabs, close) stays solid through a switch; only the body fades.
    const header = page.evaluate(() => new Promise((done) => {
      const seen = [];
      const look = () => {
        const h = document.querySelector('[data-testid="drawer-header"]');
        if (h) seen.push(Number(getComputedStyle(h).opacity) * Number(getComputedStyle(h.parentElement).opacity));
        if (seen.length < 24) requestAnimationFrame(look); else done(Math.min(...seen));
      };
      requestAnimationFrame(look);
    }));
    await table.getByRole('row', { name: 'tdd' }).click();
    assert.ok(await header >= 0.99, 'the drawer header never fades while switching skills');
    await page.waitForTimeout(600);
    assert.equal(await ghosts(), 0, 'switching skills keeps the drawer: no exit plays');
    // The list renders again (a search typed and cleared): the open drawer must not glide in again.
    const search = page.getByRole('textbox', { name: 'Search skills' });
    await search.fill('t');
    await search.fill('');
    const still = await page.evaluate(() => new Promise((done) => {
      const aside = document.querySelector('aside[aria-label="Skill detail"]');
      const lefts = [];
      let n = 0;
      const look = () => {
        lefts.push(aside.getBoundingClientRect().left);
        if (++n < 20) requestAnimationFrame(look);
        else done({ moved: Math.max(...lefts) - Math.min(...lefts), running: aside.getAnimations().filter((a) => a.effect?.target === aside).length });
      };
      look();
    }));
    assert.ok(still.moved < 0.5 && still.running === 0, `the open drawer holds still when the list renders again (moved ${still.moved}px, ${still.running} animations)`);
    await detail.getByRole('tab', { name: 'Test' }).click();
    await page.waitForTimeout(500);
    await detail.getByRole('tab', { name: 'Agents' }).click();
    await page.waitForTimeout(500);
    // While it slips out, the list beside it keeps its width: nothing slides under the leaving drawer.
    const list = page.evaluate(() => new Promise((done) => {
      const beside = document.querySelector('aside[aria-label="Skill detail"]').previousElementSibling;
      const start = beside.getBoundingClientRect().width;
      let worst = 0;
      const look = () => {
        if (!document.querySelector('aside[aria-label="Skill detail"]') && !document.querySelector('.exit-out')) return done(worst);
        if (document.querySelector('.exit-out')) worst = Math.max(worst, Math.abs(beside.getBoundingClientRect().width - start));
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }));
    await page.keyboard.press('Escape');
    assert.ok(await list < 0.5, `the list holds its width while the drawer leaves (moved ${await list}px)`);
    await page.waitForTimeout(400);
    assert.equal(await ghosts(), 1, 'closing the drawer plays its exit once');
    assert.equal(await page.evaluate(() => window.__exit), 'skiller-exit', 'and that exit is the slide out');
    assert.equal(await page.locator('.exit-out').count(), 0, 'the exit copy is gone when it ends');
    await places.getByRole('button', { name: 'Tests' }).click();
    await page.waitForTimeout(600);
    await places.getByRole('button', { name: 'Skills' }).click();
    await page.waitForTimeout(400);
  });
  await assert.hidden(detail, 'Escape closed the drawer');

  // 3. The cut: a quick test you watch run lands its score.
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Test' }).click();
  const check = detail.getByTestId('check');
  await check.getByTestId('check-run').waitFor();
  await clip('03-the-cut', async () => {
    await check.getByTestId('check-run').click();
    await check.getByTestId('check-score').waitFor({ timeout: 60000 });
    await page.waitForTimeout(1600);
  });
  await assert.visible(check.locator('[data-testid="check-result"][data-cut]'), 'the score landed with the cut');
  const card = await check.getByTestId('check-result').boundingBox();
  assert.ok(card && card.x >= 0 && card.y >= 0 && card.x + card.width <= W && card.y + card.height <= H, 'the score card is inside the window (and the clip)');
  assert.equal(await check.getByTestId('check-score').innerText(), '4/6', 'and reads its true score');

  // 3b. Cancel a re-check: the older score stays, quietly, with no cut.
  await clip('03b-cancel', async () => {
    await check.getByTestId('check-rerun').click();
    await check.getByTestId('check-running').waitFor();
    await page.waitForTimeout(500);
    await check.getByRole('button', { name: 'Cancel' }).click();
    await check.getByTestId('check-cancelled').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1200);
  });
  assert.equal(await check.locator('[data-testid="check-result"][data-cut]').count(), 0, 'a cancelled re-check shows the older score without the cut');

  // 3c. A pass: Fix it, Apply & re-test, and 6/6 lands with the bone ring.
  await check.getByRole('button', { name: 'Fix it', exact: true }).click();
  await page.getByRole('dialog', { name: 'Fix it' }).getByRole('button', { name: 'Propose a fix' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  await check.getByTestId('edit-proposal').getByRole('button', { name: 'Review the edit' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 10000 });
  await clip('03c-pass', async () => {
    await page.getByRole('dialog', { name: "Review the agent's edit" }).getByRole('button', { name: 'Apply & re-test' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="check-score"]')?.textContent === '6/6', null, { timeout: 60000 });
    await page.waitForTimeout(1800);
  });
  await assert.visible(check.locator('[data-testid="check-result"][data-cut][data-tone="pass"]'), 'the 6/6 landed with the cut, as a pass');
  // Closing the drawer right after: its exit copy is a still picture, the cut doesn't play again in it.
  await page.keyboard.press('Escape');
  const replay = await page.evaluate(() => new Promise((done) => {
    let worst = 0;
    let n = 0;
    const look = () => {
      for (const g of document.querySelectorAll('.exit-out')) worst = Math.max(worst, g.querySelectorAll('[data-cut], [data-enter]').length + g.getAnimations({ subtree: true }).filter((a) => a.effect?.target !== g).length);
      if (++n < 12) requestAnimationFrame(look); else done(worst);
    };
    look();
  }));
  assert.equal(replay, 0, 'closing the drawer after the cut: nothing inside the exit plays again');
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Test' }).click();
  await check.getByTestId('check-score').waitFor();

  // 4. A theme change crossfades the whole window.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).click();
  const picker = page.getByTestId('theme-picker');
  await picker.waitFor();
  await clip('04-theme', async () => {
    for (const id of ['final-girl', 'creature', 'midnight', theme ?? 'slasher']) {
      await picker.locator(`[data-theme-id="${id}"]`).click();
      await page.waitForTimeout(900);
    }
  });
  assert.equal(await picker.locator(`[data-theme-id="${theme ?? 'slasher'}"]`).getAttribute('aria-checked'), 'true', 'the picker ends on the theme it started with');
  // Quick arrow presses each step on, even while a crossfade is still applying the last one.
  if (!theme) {
    await picker.locator('[data-theme-id="slasher"]').focus();
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) await page.keyboard.press(key);
    await page.waitForTimeout(600);
    const state = await page.evaluate(() => ({
      checked: document.querySelector('[data-testid="theme-picker"] [aria-checked="true"]')?.getAttribute('data-theme-id'),
      focused: document.activeElement?.getAttribute('data-theme-id'),
      applied: document.documentElement.dataset.theme,
      saved: localStorage.getItem('skiller.theme'),
    }));
    assert.equal(JSON.stringify(state), JSON.stringify({ checked: 'creature', focused: 'creature', applied: 'creature', saved: 'creature' }), 'right ×3 then left lands on Creature: checked, focused, applied and saved');
    await picker.locator('[data-theme-id="slasher"]').click();
    await page.waitForTimeout(500);
  }

  // 5. ⌘K from the keyboard is there at once; Jump to… from the sidebar pops.
  await clip('05-quick-jump', async () => {
    await page.keyboard.press('Meta+k');
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Quick jump' }).click();
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
  });

  // 6. Reduce motion (the Mac's setting, emulated): the drawer is simply there, from its first frame, at its place and
  // fully opaque; it leaves with no exit copy; a count shows its own number, not a painted one.
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    await places.getByRole('button', { name: 'Skills' }).click();
    await table.waitFor();
    await page.waitForTimeout(300);
    const before = await ghosts();
    const arrive = page.evaluate(() => new Promise((done) => {
      const seen = [];
      const look = () => {
        const aside = document.querySelector('aside[aria-label="Skill detail"]');
        if (aside) seen.push({ left: aside.getBoundingClientRect().left, opacity: Number(getComputedStyle(aside).opacity) });
        if (seen.length < 12) requestAnimationFrame(look);
        else done({ moved: Math.max(...seen.map((s) => s.left)) - Math.min(...seen.map((s) => s.left)), faint: Math.min(...seen.map((s) => s.opacity)) });
      };
      requestAnimationFrame(look);
    }));
    await table.getByRole('row', { name: 'bald-mode' }).click();
    const { moved, faint } = await arrive;
    assert.ok(moved < 0.5 && faint >= 0.99, `with Reduce motion the drawer is there at once (moved ${moved}px, opacity from ${faint})`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.equal(await ghosts(), before, 'with Reduce motion closing the drawer plays no exit');
    assert.equal(await page.evaluate(() => { const v = document.querySelector('.count > .count-value'); return v ? getComputedStyle(v).opacity : 'no count on screen'; }), '1', 'with Reduce motion a count shows its own number');
  } finally {
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  }
};
