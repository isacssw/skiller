// What a skill calls and where it comes from, on the fixture home. The Skill tab's "Calls:" line names the skills a skill
// calls, installed first and then any that is not installed as "<name> (missing)"; a skill that calls nothing has no
// line; the skill it calls says who calls it. Then the Skills list and the Agents tab: one copy behind two agent
// folders, a stale lock, no source, the one clash, and each agent's built-in skills as its own, read-only and never
// merged (drift with its diff is driven in skills.mjs).
export default async ({ page, assert, shot, log }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  assert.ok(/^\d+ of yours$/.test(await page.getByTestId('skill-summary').innerText()), 'how many of yours, said once and nothing else');
  assert.ok(!/skills of yours/.test(await page.getByTestId('skill-summary').innerText()), 'the summary line does not restate the count');
  assert.ok(/^Sessions in the last 30 days that loaded each skill: Claude Code \(\d+ sessions\), Codex \(\d+\)\. Nothing leaves/.test(await page.getByTestId('usage-note').textContent()), 'the window its uses come from, in the Used tile\'s tip');
  await assert.visible(row('architect'), 'architect is listed');
  await assert.visible(row('tdd').getByText('source differs'), 'tdd is flagged source differs (lock says mattpocock, disk is a repo link)');
  assert.equal(await table.getByText('NO SOURCE').count(), 0, 'no source is not a pill on every row');
  await page.locator('summary', { hasText: /^Filters/ }).click();
  await page.getByRole('switch', { name: /^No source/ }).check();
  await assert.visible(page.getByTestId('no-source-note'), 'Filters › No source filters to skills with no source and says why, once');
  await assert.visible(row('orphan'), 'orphan has no source');
  assert.equal(await row('architect').count(), 0, 'architect has one (its git remote)');
  await page.getByRole('switch', { name: /^No source/ }).uncheck();
  await page.locator('summary', { hasText: /^Filters/ }).click();
  assert.equal(await row('figma-use').count(), 0, 'built-in skills are not listed with yours');
  assert.equal(await row('old-skill').count(), 0, '.trash is never listed');
  await shot('skill-map');

  // --- Calls: bald-mode calls architect and tdd, and a skill nobody has installed.
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await row('bald-mode').click();
  assert.equal((await detail.getByRole('tab').allTextContents()).join(', '), 'Skill, Test, Agents', 'the drawer has three tabs');
  await assert.visible(detail.getByRole('tab', { name: 'Skill', selected: true }), 'it opens on Skill');
  const calls = detail.getByTestId('skill-calls');
  await assert.visible(calls, 'bald-mode\'s Skill tab has a Calls line');
  // Each call is a chip: "Calls" then the skills, word for word.
  const named = await calls.getByRole('listitem').allInnerTexts();
  const said = `Calls: ${named.join(', ')}`;
  log(`calls line: ${said}`);
  assert.equal(said, 'Calls: architect, deslop, tdd, principle-laziness-protocol, why, ghost (missing), unslop (missing)', 'the fixture\'s Calls chips, word for word');
  assert.ok(named.includes('architect') && named.includes('tdd'), 'it names the installed skills it calls: architect and tdd', said);
  const missing = named.filter((n) => / \(missing\)$/.test(n));
  assert.ok(missing.length >= 1, 'and a call to a skill that is not installed, marked "(missing)"', said);
  assert.ok(named.findIndex((n) => / \(missing\)$/.test(n)) > named.indexOf('tdd') && named.findIndex((n) => / \(missing\)$/.test(n)) > named.indexOf('architect'), 'installed calls come first, missing ones after', said);
  assert.ok(!named.some((n) => /not-a-skill/i.test(n)), 'a word in backticks that names no skill is not a call', said);
  assert.equal(await detail.locator('summary').filter({ hasText: /^History$/ }).count(), 0, 'the Skill tab holds no History fold: it sits in Agents › Details');
  await shot('calls-missing');
  await row('architect').click();
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'architect opens');
  await assert.visible(detail.getByTestId('drawer-description').getByText('Shape a change across a boundary.'), 'architect\'s own detail has loaded');
  // Its SKILL.md says "Clean up with **deslop** after": a bold skill name is a call.
  await assert.visible(detail.getByTestId('skill-calls').getByRole('button', { name: 'deslop', exact: true }), 'architect calls deslop, named in bold in its SKILL.md');
  assert.equal((await detail.getByTestId('skill-calls').getByRole('listitem').allInnerTexts()).join(', '), 'deslop', 'and only deslop');
  // A chip opens the skill it names.
  await detail.getByTestId('skill-calls').getByRole('button', { name: 'deslop', exact: true }).click();
  await assert.visible(detail.getByRole('heading', { name: 'deslop' }), 'the deslop chip opens deslop');
  await assert.visible(detail.getByTestId('called-by').getByText('Called by'), 'deslop\'s detail has loaded: who calls it');
  await assert.hidden(detail.getByTestId('skill-calls'), 'a skill that calls nothing has no Calls line');
  await row('architect').click();
  await detail.getByRole('tab', { name: 'Agents' }).click();
  await assert.visible(detail.getByTestId('drawer-source').getByText('example/stack', { exact: true }), 'architect source is the git remote, as owner/repo');
  assert.equal(await detail.getByTestId('copy').count(), 1, 'architect is one copy');
  assert.equal(await detail.getByTestId('install-row').filter({ hasText: '~/.claude/skills' }).count(), 0, 'the rows name each agent and how it loads it; the paths wait in Details');
  await detail.getByTestId('agents-details').locator('summary').click(); // one fold: paths, the copy, History
  await assert.visible(detail.getByTestId('copy').getByText(/^Changed /), 'Details says when the copy changed');
  await assert.visible(detail.getByTestId('agents-details').locator('[data-testid="history-empty"], [data-testid="history-entry"]').first(), 'and holds History');
  await assert.visible(detail.getByText(/Claude Code · user · symlink/), 'with a Claude Code install');
  await assert.visible(detail.getByText(/~\/\.agents · user · symlink/), 'and a ~/.agents install');
  assert.equal(await detail.getByTestId('drawer-source').innerText(), 'example/stack', 'a known source is one quiet line: owner/repo, no label');
  await row('orphan').click();
  await assert.visible(detail.getByRole('heading', { name: 'orphan' }), 'orphan opens');
  assert.equal(await detail.getByTestId('drawer-source').count(), 0, 'no source known: no Source box at all');
  assert.equal(await detail.getByText(/Unknown source/).count(), 0, 'never "Unknown source."');
  assert.equal(await table.getByText('All agents', { exact: true }).count(), 0, '"All agents" is never repeated row by row');
  assert.equal(await table.getByText('untested', { exact: true }).count(), 0, 'nor "untested"');
  await page.keyboard.press('Escape');

  await assert.visible(row('handoff').getByText('duplicate name'), 'two different handoff skills of yours: duplicate name');
  assert.equal(await row('handoff').getByText('DRIFT').count(), 0, 'and not DRIFT');

  // Drift: nothing of yours has drifted in the fixture.
  await page.locator('summary', { hasText: /^Filters/ }).click();
  await page.getByRole('switch', { name: 'Drift', exact: true }).check();
  await assert.visible(page.getByTestId('skills-empty'), 'Drift: none of yours has drifted');
  await page.getByRole('switch', { name: 'Drift', exact: true }).uncheck();
  await page.locator('summary', { hasText: /^Filters/ }).click();
  await assert.hidden(page.getByRole('switch', { name: 'Drift', exact: true }), 'More closes from its summary');

  // Only your skills by default: the tools' own are hidden, with no Whose switch and none in the list.
  const whose = page.getByRole('radiogroup', { name: 'Whose' });
  assert.equal(await whose.count(), 0, 'by default Skills shows only yours: no Whose switch');
  assert.equal(await row('figma-use').count(), 0, 'a skill that came with a tool is not listed by default');
  // Settings › Folders turns each kind of tool skill on; then they show, marked and read-only.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  const shown = page.getByRole('region', { name: 'Skills shown' });
  await assert.visible(shown.getByText(/^Yours · \d+ · always shown$/), 'Settings › Folders: yours, always shown');
  await shot('settings-skills-shown');
  for (const kind of [/^Plugins/, /^Built into the tools/, /^Synced from claude\.ai/]) await shown.getByRole('switch', { name: kind }).check();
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
  assert.equal(await row('skill-creator').getByText('duplicate name').count(), 0, "claude.ai's and Codex's skill-creator never clash");
  assert.equal(await row('access').count(), 0, 'a marketplace catalog is not installed, so not listed');
  await shot('built-in');
  await row('skill-creator').first().click();
  await assert.visible(detail.getByRole('region', { name: 'Built-in skill' }).getByText(/synced from claude\.ai/), 'skill-creator: Claude Code ships it, synced from claude.ai');
  assert.equal(await detail.getByRole('button', { name: /Edit SKILL\.md|Ask (the )?agent/ }).count(), 0, 'a tool\'s skill has no edit and no Ask the agent');
  assert.equal(await detail.getByRole('button', { name: 'Delete…' }).count(), 0, 'a built-in has no Delete');
  assert.equal(await detail.getByRole('tab', { name: 'Test', exact: true }).count(), 0, 'a built-in has no Test tab: Skiller can\'t test a skill it can\'t name or edit');
};
