// Real data, read-only: run with VERIFY_REAL_HOME=1. The app scans your real home; the journey only reads.
// Checks what holds on any Mac with bald-mode (from the public isacstack skills) installed; a missing bald-mode is INCONCLUSIVE, not a failure.
export default async ({ page, assert, shot }) => {
  if (process.env.VERIFY_REAL_HOME !== '1') return assert.inconclusive('needs VERIFY_REAL_HOME=1');
  const table = page.getByRole('table', { name: 'Skills' });
  await assert.visible(page.getByTestId('overview-summary'), 'Overview shows for the real home');
  await shot('real-overview');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  await assert.visible(table, 'the Skills table shows');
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
  await page.getByLabel('Drift only').check();
  const drifted = await table.locator('tr[aria-label]').count();
  assert.equal(drifted, 0, 'none of your real skills is flagged as drift');
  await page.getByLabel('Drift only').uncheck();
  await more.click();

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows', exact: true }).click();
  // The first workflow: bug-fix → opening-a-pr → babysit, read from the real playbooks.
  const summary = page.getByTestId('workflow-summary');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'the real bug-fix playbook opens first');
  await assert.visible(summary.getByText(/bug-fix → opening-a-pr → babysit/), 'the real chain bug-fix → opening-a-pr → babysit is found');
  for (const id of ['doc:bald-mode/playbooks/opening-a-pr.md', 'doc:bald-mode/playbooks/babysit.md', 'skill:tdd', 'skill:architect']) {
    await assert.visible(page.locator(`[data-node="${id}"]`), `real bug-fix map has ${id}`);
  }
  await page.locator('[data-node="doc:bald-mode/playbooks/opening-a-pr.md"]').click();
  const panel = page.getByRole('complementary', { name: 'Node detail' });
  await assert.visible(panel.getByText(/bald-mode\/playbooks\/bug-fix\.md:\d+/).first(), 'opening-a-pr shows the bug-fix line that runs it');
  await shot('real-bug-fix');
  await page.getByRole('combobox', { name: 'Workflow' }).selectOption('bald-mode');
  await assert.visible(summary.getByText(/\d+ skills · \d+ docs · \d+ calls/), 'bald-mode workflow is parsed');
  // A map this big (over 40 nodes) opens in List: a wall of names otherwise.
  await assert.visible(page.locator('[data-row="skill:architect"]'), 'bald-mode, a big map, opens in List');
  await shot('real-workflow-map');
  await page.locator('[data-row="skill:architect"]').click();
  await assert.visible(panel.getByText(/Across a function boundary/).first(), 'architect shows the bald-mode line that calls it');
  await shot('real-architect');
};
