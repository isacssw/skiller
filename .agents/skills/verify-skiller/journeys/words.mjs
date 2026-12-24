// Every word on screen, counted: the tour (VERIFY_TOUR=1) walked by its forward buttons, then every main screen on the
// score-history fixture with a loopback team server. Each screen gets a shot and a row in <run>/words.json: its visible
// text, its word count, and the words kept out of the way (ⓘ tips and title tooltips). Run it before and after a copy
// change with the same seed, and compare the two words.json files. The scripted agent only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openCheck, openTests } from './nav.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
const { connectApp, freshDir, teamServer } = await import(pathToFileURL(path.join(REPO, '.agents/skills/verify-skiller/team/harness.mjs')).href);

/** Runs in the page: the screen's words (main view and any dialog, not the sidebar), the sidebar's, and the hidden tips. */
function collect() {
  const shown = (el) => (el.checkVisibility ? el.checkVisibility() : !!el.offsetParent);
  const text = (els) => els.map((e) => e.innerText.trim()).filter(Boolean).join('\n');
  const screen = text([...document.querySelectorAll('main, [role="dialog"]')].filter(shown).filter((e, _i, all) => !all.some((o) => o !== e && o.contains(e))));
  const sidebar = text([...document.querySelectorAll('aside[aria-label="Sidebar"]')].filter(shown));
  const tips = [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent.trim()).filter(Boolean);
  const titles = [...document.querySelectorAll('[title]')].filter(shown).map((e) => e.getAttribute('title').trim()).filter(Boolean);
  return { screen, sidebar, tips, titles };
}
const count = (s) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’.\/@-]*/gu) ?? []).length;


export default async ({ page, assert, shot, run, log }) => {
  const rows = [];
  const missed = [];
  const settle = () => page.waitForTimeout(600);
  const snap = async (name) => {
    await settle();
    await shot(name);
    const c = await page.evaluate(collect);
    rows.push({ name, words: count(c.screen), tipWords: count([...c.tips, ...c.titles].join(' ')), sidebarWords: count(c.sidebar), ...c });
    log(`${name}: ${count(c.screen)} words on screen, ${count([...c.tips, ...c.titles].join(' '))} in tips`);
  };
  /** One screen; a step that can't be reached is noted, not fatal, so the rest still count. */
  const screen = async (name, fn) => {
    try { await fn(); } catch (error) { missed.push(`${name}: ${String(error.message).split('\n')[0]}`); log(`MISSED ${name}`); await page.keyboard.press('Escape').catch(() => {}); }
  };
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: new RegExp(`^${name}`) });

  // --- The tour, by its forward buttons, one shot per step.
  if (process.env.VERIFY_TOUR === '1') {
    // Read in one evaluate: no locator waits, so a step that changes under us can't hang the drive.
    const state = () => page.evaluate(() => {
      const tour = document.querySelector('[data-testid="tour"]');
      const primary = document.querySelector('[data-testid="tour-primary"]');
      return { step: tour?.getAttribute('data-step') ?? null, text: tour?.innerText ?? '', ready: !!primary && !primary.disabled };
    });
    let last = '';
    for (let i = 1; i <= 60; i++) {
      await page.waitForTimeout(1500);
      const s = await state();
      if (!s.step) break;
      if (s.text !== last) { await snap(`tour-${String(rows.length + 1).padStart(2, '0')}-${s.step}`); last = s.text; }
      if (s.ready) await page.getByTestId('tour-primary').click({ timeout: 3000 }).catch(() => {});
    }
  }

  // --- Every main screen, on the score-history fixture, with a team.
  makeScoreHistory(path.join(run.dir, 'home'));
  const server = teamServer(run, freshDir(run, 'team-server'));
  server.cli('init', '--team', 'acme', '--owner', 'Ana');
  await server.start();
  try {
    await page.getByRole('button', { name: 'Rescan' }).click();
    await screen('sessions', async () => {
      await nav('Sessions').click();
      await page.getByTestId('sessions-answer').waitFor(); await snap('sessions');
      await page.locator('[data-session]').first().click();
      await page.getByRole('complementary', { name: 'Session detail' }).getByRole('region', { name: 'Timeline' }).waitFor(); await snap('session-detail');
      await page.keyboard.press('Escape');
    });
    await nav('Skills').click();
    await assert.visible(page.getByTestId('skills-strip'), 'Skills shows');
    await snap('skills');
    await screen('skills-more', async () => { await page.locator('summary', { hasText: 'Filters' }).click(); await snap('skills-more'); await page.locator('summary', { hasText: 'Filters' }).click(); });
    await screen('quick-jump', async () => { await page.keyboard.press('Meta+k'); await page.getByRole('dialog', { name: 'Quick jump' }).waitFor({ timeout: 5000 }); await snap('quick-jump'); await page.keyboard.press('Escape'); });
    await screen('add-skill', async () => { await page.getByRole('button', { name: /Add skill/ }).first().click(); await snap('add-skill'); await page.keyboard.press('Escape'); });
    await screen('skill-detail', async () => {
      await page.getByRole('table', { name: 'Skills' }).locator('tbody tr').filter({ hasText: 'handoff' }).first().click();
      await snap('skill-detail');
      const detail = page.getByRole('complementary', { name: 'Skill detail' });
      for (const tab of ['Agents']) { await detail.getByRole('tab', { name: tab }).click(); await snap(`skill-${tab.toLowerCase()}`); }
      await page.keyboard.press('Escape');
    });
    await screen('skill-check', async () => {
      const detail = await openCheck(page, 'architect');
      await snap('check-empty');
      await detail.getByRole('button', { name: /^Test it/ }).click();
      await page.getByTestId('check-score').waitFor({ timeout: 60000 }); await snap('check-score');
      await detail.locator('li[data-prompt]').first().locator('button').first().click();
      await snap('check-transcript');
      await page.keyboard.press('Escape');
    });
    await screen('tests', async () => {
      await openTests(page);
      await snap('tests');
      await page.getByRole('region', { name: 'History' }).locator('[data-history^="job:"] [data-row-open]').first().click();
      await page.getByTestId('result-line').waitFor();
      await snap('result');
    });
    await screen('settings', async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      for (const tab of await page.getByRole('tab').allInnerTexts()) { await page.getByRole('tab', { name: tab.trim(), exact: true }).click(); await snap(`settings-${tab.trim().toLowerCase().replace(/\W+/g, '-')}`); }
    });
    await screen('team-connect', async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await connectApp({ page, assert, server, member: 'ana' });
      await nav('Skills').click(); await snap('skills-team');
    });
    await screen('team-offline', async () => {
      await server.stop();
      await page.getByTestId('team-detail').filter({ hasText: /offline/ }).waitFor({ timeout: 30000 });
      await nav('Skills').click(); await snap('skills-team-offline');
    });
  } finally {
    await server.stop();
    const out = path.join(run.dir, 'words.json');
    fs.writeFileSync(out, JSON.stringify({ screens: rows, missed }, null, 2));
    log(`words: ${rows.length} screens, ${rows.reduce((n, r) => n + r.words, 0)} words on screen → ${out}`);
  }
  assert.equal(missed.length, 0, `every screen was reached (${missed.join(' | ')})`);
};
