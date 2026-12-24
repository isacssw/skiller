// Real data, read-only: run with VERIFY_REAL_HOME=1. The app scans your real home; the journey only reads.
// Checks what holds on any Mac with bald-mode (from the public isacstack skills) installed; a missing bald-mode is INCONCLUSIVE, not a failure.

import { openSkills } from './nav.mjs';

export default async ({ page, assert, shot }) => {
  if (process.env.VERIFY_REAL_HOME !== '1') return assert.inconclusive('needs VERIFY_REAL_HOME=1');
  const table = page.getByRole('table', { name: 'Skills' });
  await openSkills(page);
  await assert.visible(table, 'the Skills table shows for the real home');
  await shot('real-skills');
  if ((await table.getByText('bald-mode', { exact: true }).count()) === 0) return assert.inconclusive('bald-mode is not installed in this home');

  // Built-in skills stay each agent's own: grouped by agent, read-only, never a clash or drift. They show only when
  // Settings › Folders turns them on, which writes a setting: the journey never does that in a real home.
  const whose = page.getByRole('radiogroup', { name: 'Whose' });
  if ((await whose.count()) === 0) {
    assert.inconclusive('skills that came with your tools are off in Settings › Folders; turn them on by hand to check them here');
  } else {
    await whose.getByRole('radio', { name: /^From tools/ }).click();
    await assert.visible(page.getByTestId('harness-heading').first(), 'built-in skills are grouped by agent');
    const headings = await page.getByTestId('harness-heading').allTextContents();
    assert.ok(headings.every((h) => /^Came with .+ · \d+$/i.test(h.trim())), 'every group names the agent its skills came with', headings.join(' | '));
    await shot('real-built-in');
    await table.locator('tr[aria-label]').first().click();
    const builtIn = page.getByRole('complementary', { name: 'Skill detail' });
    await assert.visible(builtIn.getByText(/read-only/i).first(), 'a built-in skill says it is read-only');
    // Its SKILL.md shows, read-only (or, when Skiller can't read it, one line says why).
    await assert.visible(builtIn.getByLabel('SKILL.md', { exact: true }).or(builtIn.getByTestId('content-unreadable')), 'a built-in skill shows its SKILL.md on its Skill tab');
    const md = await builtIn.getByLabel('SKILL.md', { exact: true }).innerText().catch(() => '');
    assert.ok(md.startsWith('---'), 'the content is the SKILL.md itself', md.slice(0, 60));
    await shot('real-built-in-detail');
    await page.keyboard.press('Escape');
    await whose.getByRole('radio', { name: /^Yours/ }).click();
  }
  const more = page.locator('summary', { hasText: /^Filters/ });
  await more.click();
  await page.getByRole('switch', { name: 'Drift', exact: true }).check();
  const drifted = await table.locator('tr[aria-label]').count();
  assert.equal(drifted, 0, 'none of your real skills is flagged as drift');
  await page.getByRole('switch', { name: 'Drift', exact: true }).uncheck();
  await more.click();

  await table.getByRole('row', { name: 'bald-mode', exact: true }).click();
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }).getByTestId('skill-calls'), 'the router lists its calls on its Skill tab');
};
