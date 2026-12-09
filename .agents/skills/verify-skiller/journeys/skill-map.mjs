// Skill map on the fixture home: one copy behind two agent folders, a stale lock, no source, the one clash, and each
// agent's built-in skills as its own, read-only and never merged (drift with its diff is driven in skills.mjs).
export default async ({ page, assert, shot }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  await assert.visible(page.getByTestId('skill-summary').getByText(/^\d+ of yours · /), 'how many of yours, said once');
  assert.ok(!/skills of yours/.test(await page.getByTestId('skill-summary').innerText()), 'the summary line does not restate the count');
  await assert.visible(page.getByTestId('skill-summary').getByText(/ · last 30 days of Claude Code and Codex logs$/), 'and the window its uses come from');
  await assert.visible(row('architect'), 'architect is listed');
  await assert.visible(row('tdd').getByText('lock out of date'), 'tdd is flagged lock out of date (lock says mattpocock, disk is a repo link)');
  assert.equal(await table.getByText('NO SOURCE').count(), 0, 'no source is not a pill on every row');
  await page.locator('summary', { hasText: /^More/ }).click();
  await page.getByLabel(/^No source only/).check();
  await assert.visible(page.getByTestId('no-source-note'), 'More › No source only filters to skills with no source and says why, once');
  await assert.visible(row('orphan'), 'orphan has no source');
  assert.equal(await row('architect').count(), 0, 'architect has one (its git remote)');
  await page.getByLabel(/^No source only/).uncheck();
  await page.locator('summary', { hasText: /^More/ }).click();
  assert.equal(await row('figma-use').count(), 0, 'built-in skills are not listed with yours');
  assert.equal(await row('old-skill').count(), 0, '.trash is never listed');
  await shot('skill-map');

  await row('architect').click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await detail.getByRole('tab', { name: 'Installs' }).click();
  await assert.visible(detail.getByText('https://github.com/example/stack'), 'architect source is the git remote');
  assert.equal(await detail.getByTestId('copy').count(), 1, 'architect is one copy');
  await detail.getByTestId('copy').getByText(/^Changed /).click(); // one copy folds to when it changed
  await assert.visible(detail.getByText(/Claude Code · user · symlink/), 'with a Claude Code install');
  await assert.visible(detail.getByText(/~\/\.agents · user · symlink/), 'and a ~/.agents install');
  assert.ok(/^Source · /.test(await detail.getByTestId('drawer-source').innerText()), 'a known source is one quiet line');
  await row('orphan').click();
  await assert.visible(detail.getByRole('heading', { name: 'orphan' }), 'orphan opens');
  assert.equal(await detail.getByTestId('drawer-source').count(), 0, 'no source known: no Source box at all');
  assert.equal(await detail.getByText(/Unknown source/).count(), 0, 'never "Unknown source."');
  assert.equal(await table.getByText('All agents', { exact: true }).count(), 0, '"All agents" is never repeated row by row');
  assert.equal(await table.getByText('untested', { exact: true }).count(), 0, 'nor "untested"');
  await page.keyboard.press('Escape');

  await assert.visible(row('handoff').getByText('same name ×2'), 'two different handoff skills of yours: same name ×2');
  assert.equal(await row('handoff').getByText('DRIFT').count(), 0, 'and not DRIFT');

  // Drift only: nothing of yours has drifted in the fixture.
  await page.locator('summary', { hasText: /^More/ }).click();
  await page.getByLabel('Drift only').check();
  await assert.visible(page.getByTestId('skills-empty'), 'Drift only: none of yours has drifted');
  await page.getByLabel('Drift only').uncheck();
  await page.locator('summary', { hasText: /^More/ }).click();
  await assert.hidden(page.getByLabel('Drift only'), 'More closes from its summary');

  // Only your skills by default: the tools' own are hidden, with no Whose switch and none in the list.
  const whose = page.getByRole('radiogroup', { name: 'Whose' });
  assert.equal(await whose.count(), 0, 'by default Skills shows only yours: no Whose switch');
  assert.equal(await row('figma-use').count(), 0, 'a skill that came with a tool is not listed by default');
  // Settings › Folders turns each kind of tool skill on; then they show, marked and read-only.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  const shown = page.getByRole('region', { name: 'Skills shown' });
  await assert.visible(shown.getByLabel(/^Yours/), 'Settings › Folders: yours, always on');
  await shot('settings-skills-shown');
  for (const kind of [/^Plugins/, /^Built into the tools/, /^Synced from claude\.ai/]) await shown.getByLabel(kind).check();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  await assert.visible(whose.getByRole('radio', { name: 'Yours 8' }), 'Whose: Yours 8');
  await whose.getByRole('radio', { name: 'From tools 6' }).click();
  await assert.visible(page.getByTestId('skill-summary').getByText(/^6 came with your tools/), 'From tools: 6, read-only');
  const headings = page.getByTestId('harness-heading');
  assert.equal(await headings.count(), 3, 'one heading per agent: Claude Code, Codex, Cursor');
  await assert.visible(headings.filter({ hasText: /Came with Claude Code · 2/ }), 'Claude Code: figma-use and skill-creator');
  await assert.visible(headings.filter({ hasText: /Came with Codex · 3/ }), 'Codex: figma-use, pdf and skill-creator');
  await assert.visible(headings.filter({ hasText: /Came with Cursor · 1/ }), 'Cursor: figma-use');
  await assert.visible(row('pdf').getByTestId('state-mark'), 'each row carries the read-only lock');
  assert.equal(await row('pdf').getByTestId('state-mark').getAttribute('title'), 'Came with Codex · read-only', 'the lock names the tool');
  assert.equal(await row('figma-use').count(), 3, 'figma-use is three skills, one per agent (.staging skipped)');
  assert.equal(await row('figma-use').getByText('DRIFT').count(), 0, 'built-ins never drift');
  assert.equal(await row('skill-creator').getByText('same name ×2').count(), 0, "claude.ai's and Codex's skill-creator never clash");
  assert.equal(await row('access').count(), 0, 'a marketplace catalog is not installed, so not listed');
  await shot('built-in');
  await row('skill-creator').first().click();
  await assert.visible(detail.getByRole('region', { name: 'Built-in skill' }).getByText(/synced from claude\.ai/), 'skill-creator: Claude Code ships it, synced from claude.ai');
  assert.equal(await detail.getByRole('button', { name: /Edit SKILL\.md|Ask the agent/ }).count(), 0, 'a tool\'s skill has no edit and no Ask the agent');
  assert.equal(await detail.getByRole('button', { name: 'Delete…' }).count(), 0, 'a built-in has no Delete');
};
