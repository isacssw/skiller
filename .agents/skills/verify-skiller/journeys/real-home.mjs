// Real data, read-only: run with VERIFY_REAL_HOME=1. The app scans your real home; the journey only reads.
// Checks what holds on any Mac with bald-mode (from the public isacstack skills) installed; a missing bald-mode is INCONCLUSIVE, not a failure.

export default async ({ page, assert, shot }) => {
  if (process.env.VERIFY_REAL_HOME !== '1') return assert.inconclusive('needs VERIFY_REAL_HOME=1');
  const table = page.getByRole('table', { name: 'Skills' });
  await assert.visible(table, 'the Skills table shows for the real home');
  await shot('real-skills');
  if ((await table.getByText('bald-mode', { exact: true }).count()) === 0) return assert.inconclusive('bald-mode is not installed in this home');
  await shot('real-skill-map');

  // Built-in skills stay each agent's own: grouped by agent, read-only, never a clash or drift.
  await page.getByRole('radiogroup', { name: 'Whose' }).getByRole('radio', { name: /^Built-in/ }).click();
  await assert.visible(page.getByTestId('harness-heading').first(), 'built-in skills are grouped by agent');
  const headings = await page.getByTestId('harness-heading').allTextContents();
  assert.ok(headings.every((h) => /read-only/i.test(h)), 'every agent group is read-only', headings.join(' | '));
  await shot('real-built-in');
  await table.locator('tr[aria-label]').first().click();
  const builtIn = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.visible(builtIn.getByText(/read-only/i).first(), 'a built-in skill says it is read-only');
  // Its SKILL.md shows, read-only (or, when Skiller can't read it, one line says why).
  await assert.visible(builtIn.getByLabel('SKILL.md', { exact: true }).or(builtIn.getByTestId('content-unreadable')), 'a built-in skill shows its SKILL.md under Content');
  const md = await builtIn.getByLabel('SKILL.md', { exact: true }).innerText().catch(() => '');
  assert.ok(md.startsWith('---'), 'the content is the SKILL.md itself', md.slice(0, 60));
  await shot('real-built-in-detail');
  await page.keyboard.press('Escape');
  await page.getByRole('radiogroup', { name: 'Whose' }).getByRole('radio', { name: /^Yours/ }).click();
  const more = page.locator('summary', { hasText: /^More/ });
  await more.click();
  await page.getByRole('switch', { name: 'Drift', exact: true }).check();
  const drifted = await table.locator('tr[aria-label]').count();
  assert.equal(drifted, 0, 'none of your real skills is flagged as drift');
  await page.getByRole('switch', { name: 'Drift', exact: true }).uncheck();
  await more.click();

  await table.getByRole('row', { name: 'bald-mode', exact: true }).click();
  await assert.visible(page.getByText(/^Calls:/).first(), 'the router lists its calls');
};
