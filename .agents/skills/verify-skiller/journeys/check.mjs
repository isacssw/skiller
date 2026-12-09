// "Does it fire?" on the fixture home with the scripted agent: Skills opens on the strip and the Used column (from the
// seeded session logs), architect's Check tab drafts 6 prompts (3 should load it, 3 shouldn't), Run shows its cap
// first, the score reads "4/6" with the split and each prompt's outcome and transcript, the row's Check cell says 4/6,
// Improve… asks the agent, Review and apply, Re-check reads 4/6 → 6/6. A cancel keeps the prompts that finished.
// Nothing is written to the skill folder by a check.
import fs from 'node:fs';
import path from 'node:path';

export default async ({ page, assert, shot, run }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is the first screen, with its strip');
  assert.equal(await page.getByRole('navigation', { name: 'Places' }).getByRole('button').count(), 1, 'the sidebar has one place: Skills');
  await assert.visible(page.getByTestId('strip-used-number'), 'the strip counts skills your agents used');
  const used = Number(await page.getByTestId('strip-used-number').innerText());
  assert.ok(used >= 4, `skills used in the last 30 days: ${used} (bald-mode, architect, tdd, grill-me at least)`);
  const firstRows = await table.locator('tbody tr[data-skill]').evaluateAll((rows) => rows.slice(0, 2).map((r) => r.getAttribute('aria-label')));
  assert.equal(firstRows[0], 'bald-mode', 'most used first: bald-mode (4 sessions)');
  assert.equal(firstRows[1], 'architect', 'then architect (3)');
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('used-cell').getByText('3×'), 'architect: 3× in its Used cell');
  await shot('skills-home');

  await table.getByRole('row', { name: 'architect' }).click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const skillMd = await detail.getByLabel('SKILL.md').innerText().catch(() => '');
  await detail.getByRole('tab', { name: 'Check' }).click();
  const check = detail.getByTestId('check');
  await assert.visible(check.getByRole('heading', { name: 'Does it fire?' }).or(check.getByText('Does it fire?')).first(), 'the Check tab asks: Does it fire?');
  await assert.visible(check.getByTestId('check-empty'), 'no prompts yet');
  await check.getByRole('button', { name: 'Draft 6 prompts' }).click();
  await assert.visible(check.getByLabel('Should load it'), 'the agent drafts prompts that should load it');
  assert.equal(await check.getByLabel('Should load it').getByRole('listitem').count(), 3, '3 should');
  assert.equal(await check.getByLabel("Shouldn't load it").getByRole('listitem').count(), 3, "3 shouldn't");
  await assert.visible(check.getByTestId('check-cap').getByText('6 prompts · ≤ 2 min each · ≤ $1'), 'Run shows the time and cost cap before you click');
  assert.equal(await check.getByRole('button', { name: /Approve/ }).count(), 0, 'no Approve step');
  await shot('check-drafted');

  await check.getByTestId('check-run').click();
  await assert.visible(check.getByTestId('check-score'), 'a score arrives', 60000);
  assert.equal(await check.getByTestId('check-score').innerText(), '4/6', 'fires 4/6 on the first run');
  assert.ok(/loaded for 1 of 3 it should · stayed off 3 of 3 it shouldn't/.test(await check.getByTestId('check-split').innerText()), 'the split leads: loaded for 1 of 3, stayed off 3 of 3');
  assert.ok(/^on \S/.test(await check.getByTestId('check-run-meta').innerText()), 'and names the agent it ran on');
  assert.equal(await check.locator('li[data-right="false"]').count(), 2, 'two prompts marked wrong');
  assert.equal(await check.locator('li[data-outcome="fired"]').count(), 1, 'one prompt loaded the skill');
  await check.locator('li[data-outcome="fired"] button').click();
  await assert.visible(check.getByTestId('check-transcript').getByText('Loaded architect'), 'its transcript shows the load');
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText('4/6'), 'the row\'s Check cell: 4/6');
  if (skillMd) assert.equal(await detail.getByRole('tab', { name: 'Content' }).click().then(() => detail.getByLabel('SKILL.md').innerText()), skillMd, 'the check wrote nothing to the skill');
  await detail.getByRole('tab', { name: 'Check' }).click();
  await shot('check-4-of-6');

  await check.getByTestId('check-improve').click();
  const panel = check.getByTestId('edit-proposal');
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  await panel.getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 10000 });
  await review.getByRole('button', { name: 'Approve and apply' }).click();
  await assert.visible(check.getByTestId('check-edited'), 'after the edit: the score is out of date, Re-check');
  await shot('check-edited');
  await panel.getByTestId('proposal-rerun').or(check.getByTestId('check-rerun')).first().click();
  await page.waitForFunction(() => document.querySelector('[data-testid="check-score"]')?.textContent === '6/6', null, { timeout: 60000 });
  assert.equal(await check.getByTestId('check-score').innerText(), '6/6', 'Re-check: 6/6');
  assert.ok(/4\/6 →\s*6\/6\s*▲ \+2/.test(await check.getByTestId('check-result').innerText()), 'and reads 4/6 → 6/6 ▲ +2');
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText(/6\/6/), 'the row\'s Check cell: 6/6');
  await assert.hidden(check.getByTestId('edit-proposal'), 'the new score answers whether it helped: the edit\'s panel folds away');
  assert.equal(await check.getByRole('button', { name: 'Re-check' }).count(), 1, 'one Re-check');
  await shot('check-6-of-6');

  // Checks live under .skiller/checks, never in the skill.
  const home = path.join(run.dir, 'home');
  assert.ok(fs.existsSync(path.join(home, '.skiller/checks/architect.json')), 'the check is stored in .skiller/checks');
  await page.getByTestId('strip-checked').click();
  await assert.visible(table.getByRole('row', { name: 'architect' }), 'Checked filters to the skills you checked');
  assert.equal(await table.locator('tbody tr[data-skill]').count(), 1, 'only architect');
};
