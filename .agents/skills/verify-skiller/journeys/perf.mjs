// Frame times on a 500-skill library: scroll the Skills list top to bottom, open and close the skill drawer, and switch
// screens. Measured in the renderer with requestAnimationFrame and the Long Tasks API; written to perf.json beside the
// report. Rewrites the scratch home only (never a real one). Compare runs of the same build size and window, before and
// after, on the same machine: the frame video's screenshots (every 250 ms) cost both runs alike.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openSkills } from './nav.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeLargeLibrary } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
const COUNT = Number(process.env.VERIFY_PERF_SKILLS ?? 500);

/** In the page: start sampling frame intervals and long tasks; returns a stop() that hands back the samples. */
const START = () => {
  const frames = []; const longs = [];
  let last = performance.now(); let on = true;
  const tick = (t) => { frames.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
  requestAnimationFrame((t) => { last = t; requestAnimationFrame(tick); });
  const obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) longs.push(e.duration); });
  try { obs.observe({ type: 'longtask', buffered: false }); } catch { /* no Long Tasks API */ }
  window.__perfStop = () => { on = false; obs.disconnect(); return { frames, longs }; };
};

const summarise = ({ frames, longs }) => {
  const s = [...frames].sort((a, b) => a - b);
  const q = (p) => Number((s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0).toFixed(1));
  return {
    frames: s.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1),
    // Dropped frames: an interval over 1.5 of the display's frame (8.3 ms at 120 Hz, 16.7 ms at 60 Hz).
    dropped: Number((100 * s.filter((f) => f > 1.5 * q(0.5)).length / Math.max(1, s.length)).toFixed(1)),
    longTasks: longs.length, longTaskMs: Math.round(longs.reduce((a, b) => a + b, 0)),
  };
};

export default async ({ page, assert, shot, run, outDir }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it rewrites the scratch home');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to touch ${home}`);
  const table = page.getByRole('table', { name: 'Skills' });
  const rows = table.locator('tbody tr[data-skill]');
  await openSkills(page);
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is open');
  for (const entry of fs.readdirSync(home)) if (entry !== '.skiller') fs.rmSync(path.join(home, entry), { recursive: true, force: true });
  makeLargeLibrary(home, COUNT);
  await page.getByRole('button', { name: 'Rescan' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('table[aria-label="Skills"] tbody tr[data-skill]').length >= n, COUNT * 0.9, { timeout: 30000 });
  assert.ok((await rows.count()) >= COUNT * 0.9, `the list shows the ${COUNT}-skill library`);
  await page.waitForTimeout(800);

  const measure = async (name, act) => {
    await page.evaluate(START);
    await act();
    const raw = await page.evaluate(() => window.__perfStop());
    return [name, summarise(raw)];
  };
  const results = [];
  for (let round = 0; round < 3; round++) {
    // 1. Scroll the list top to bottom and back, one step per frame, like a trackpad fling.
    results.push(await measure(`scroll#${round}`, () => page.evaluate(async () => {
      const box = document.querySelector('table[aria-label="Skills"]').parentElement;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      box.scrollTop = 0;
      const end = box.scrollHeight - box.clientHeight;
      for (let y = 0; y <= end; y += 40) { box.scrollTop = y; await frame(); }
      for (let y = end; y >= 0; y -= 40) { box.scrollTop = y; await frame(); }
    })));
    // 2. Open a skill's drawer, then close it, five times.
    results.push(await measure(`drawer#${round}`, async () => {
      for (let i = 0; i < 5; i++) {
        await rows.nth(3 + i * 7).click();
        await page.getByRole('complementary', { name: 'Skill detail' }).waitFor({ state: 'visible' });
        await page.waitForTimeout(400);
        await page.keyboard.press('Escape');
        await page.getByRole('complementary', { name: 'Skill detail' }).waitFor({ state: 'hidden' });
        await page.waitForTimeout(300);
      }
    }));
    // 3. Skills → Tests → Skills.
    results.push(await measure(`screens#${round}`, async () => {
      const places = page.getByRole('navigation', { name: 'Places' });
      for (let i = 0; i < 2; i++) {
        await places.getByRole('button', { name: 'Tests' }).click();
        await page.getByRole('heading', { name: 'Tests', exact: true }).waitFor();
        await page.waitForTimeout(400);
        await places.getByRole('button', { name: 'Skills' }).click();
        await table.waitFor();
        await page.waitForTimeout(400);
      }
    }));
  }
  // Median of the three rounds, per scenario.
  const by = {};
  for (const [name, r] of results) (by[name.split('#')[0]] ??= []).push(r);
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const out = Object.fromEntries(Object.entries(by).map(([k, rs]) => [k, Object.fromEntries(Object.keys(rs[0]).map((f) => [f, med(rs.map((r) => r[f]))]))]));
  fs.writeFileSync(path.join(outDir, 'perf.json'), JSON.stringify({ skills: COUNT, median: out, rounds: results }, null, 2));
  for (const [k, v] of Object.entries(out)) console.log(`  ${k.padEnd(8)} p50 ${v.p50} ms · p95 ${v.p95} ms · max ${v.max} ms · dropped ${v.dropped}% · long tasks ${v.longTasks} (${v.longTaskMs} ms)`);
  assert.ok(out.scroll.p95 < 34, 'scrolling the list holds frames (p95 under two frames)', `p95 ${out.scroll.p95} ms`);
  await shot('library');
};
