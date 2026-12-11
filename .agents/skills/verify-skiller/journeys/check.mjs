// "Does your agent use it?" (the quick check) on the fixture home with the scripted agent: Skills opens on the strip and the Used column (from the
// seeded session logs), architect's Check tab drafts 6 prompts (3 should load it, 3 shouldn't), Run shows its cap
// first (its cap one ⓘ away and on the button's hover), the score reads "4/6" with the split and each prompt's outcome and transcript, the row's Check cell says 4/6,
// Improve… asks the agent, Review and apply, Re-check reads 4/6 → 6/6. A cancel keeps the prompts that finished.
// Nothing is written to the skill folder by a check.
import fs from 'node:fs';
import path from 'node:path';

export default async ({ page, assert, shot, run, log }) => {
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

  const skillFile = path.join(run.dir, 'home/src/stack/skills/architect/SKILL.md');
  const skillMd = fs.readFileSync(skillFile, 'utf8');
  await table.getByRole('row', { name: 'architect' }).click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await detail.getByRole('tab', { name: 'Check' }).click();
  const check = detail.getByTestId('check');
  await assert.visible(check.getByRole('heading', { name: 'Does your agent use it?' }), 'the Check tab asks: Does your agent use it?');
  await assert.visible(check.getByTestId('check-intro').getByText('Test architect: your agent gets three requests it\'s for and three it isn\'t. About a minute.'), 'it says what the test does, and how long');
  await assert.visible(check.getByTestId('check-empty'), 'no prompts yet');
  await check.getByRole('button', { name: 'Draft 6 prompts' }).click();
  await assert.visible(check.getByLabel('Should load it'), 'the agent drafts prompts that should load it');
  assert.equal(await check.getByLabel('Should load it').getByRole('listitem').count(), 3, '3 should');
  assert.equal(await check.getByLabel("Shouldn't load it").getByRole('listitem').count(), 3, "3 shouldn't");
  await assert.visible(check.getByText('Should use it', { exact: true }), 'the lists are headed: Should use it');
  await assert.visible(check.getByText('Should leave it alone', { exact: true }), 'and Should leave it alone');
  assert.equal(await check.getByTestId('check-run').innerText(), 'Run the test', 'one button: Run the test');
  assert.equal(await check.getByTestId('check-run').getAttribute('title'), '≤ 2 min each · ≤ $1', 'Run shows the time and cost cap on hover, before you click');
  await assert.hidden(check.getByTestId('check-cap'), 'the cap is not a line of its own');
  await check.getByRole('button', { name: 'About the check' }).hover();
  await assert.visible(check.getByTestId('check-cap').getByText('≤ 2 min each · ≤ $1.'), 'the cap is one ⓘ away, with what the check does');
  await page.mouse.move(0, 0);
  assert.equal(await check.getByRole('button', { name: /Approve/ }).count(), 0, 'no Approve step');
  await shot('check-drafted');

  await check.getByTestId('check-run').click();
  await assert.visible(check.getByTestId('check-score'), 'a score arrives', 60000);
  assert.equal(await check.getByTestId('check-score').innerText(), '4/6', 'fires 4/6 on the first run');
  assert.equal(await check.getByTestId('check-split').innerText(), "Used it 1 of 3 times it should · left it alone 3 of 3 times it shouldn't.", 'the split, in a sentence: used it 1 of 3, left it alone 3 of 3');
  const runMeta = () => check.getByTestId('check-result').getAttribute('title');
  assert.ok(/^Scripted agent · alone · \$\d+\.\d\d$/.test(await runMeta()), 'and names the agent it ran on, alone, and the cost, on hover', await runMeta());
  assert.equal(await check.getByTestId('check-run-meta').count(), 0, 'not as a line of its own');
  await assert.hidden(check.getByText(/^Drafted by /), 'no "Drafted by" line: the agent is named on the score');
  assert.equal(await check.locator('li[data-right="false"]').count(), 2, 'two prompts marked wrong');
  assert.equal(await check.locator('li[data-outcome="fired"]').count(), 1, 'one prompt loaded the skill');
  await check.locator('li[data-outcome="fired"] button').first().click();
  await assert.visible(check.getByTestId('check-transcript').getByText('Loaded architect'), 'its transcript shows the load');
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText('4/6'), 'the row\'s Check cell: 4/6');
  assert.equal(fs.readFileSync(skillFile, 'utf8'), skillMd, 'the check wrote nothing to the skill');
  await detail.getByRole('tab', { name: 'Content' }).click();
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
  assert.equal(await check.getByRole('button', { name: 'Re-check' }).count(), 1, 'after Apply: one Re-check, in the edit\'s panel, not a second under the prompts');
  await panel.getByTestId('proposal-rerun').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="check-score"]')?.textContent === '6/6', null, { timeout: 60000 });
  assert.equal(await check.getByTestId('check-score').innerText(), '6/6', 'Re-check: 6/6');
  assert.ok(/4\/6 →\s*6\/6\s*▲ \+2/.test(await check.getByTestId('check-result').innerText()), 'and reads 4/6 → 6/6 ▲ +2');
  await assert.hidden(check.getByTestId('edit-proposal'), 'the new score answers whether it helped: the edit\'s panel folds away');
  // The drawer stays wide after the agent's edit, so the list beside it drops its Check column: close it to read the row.
  await detail.getByRole('button', { name: 'Close detail' }).click();
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText(/6\/6/), 'the row\'s Check cell: 6/6');
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Check' }).click();
  await assert.visible(check.getByTestId('check-score').getByText('6/6'), 'reopened, the Check tab keeps the score');
  assert.equal(await check.getByRole('button', { name: 'Re-check' }).count(), 1, 'one Re-check');
  await shot('check-6-of-6');
  assert.ok(/ · alone · /.test(await runMeta()), 'the run ran alone: only architect installed');

  // With my other skills: a switch, off by default; on, the next run installs your others beside it.
  const others = check.getByTestId('check-others').getByRole('switch', { name: 'With my other skills', exact: true });
  await assert.visible(others, 'Re-check offers: With my other skills');
  assert.equal(await others.isChecked(), false, 'off by default');
  await others.check();
  await shot('check-others');
  await check.getByTestId('check-rerun').click();
  await page.waitForFunction(() => /with your \d+ skills/.test(document.querySelector('[data-testid="check-result"]')?.getAttribute('title') ?? ''), null, { timeout: 60000 });
  const meta = await runMeta();
  assert.ok(/with your \d+ skills/.test(meta), `the run says your others were installed (${meta})`);
  assert.equal(await check.getByTestId('check-before').count(), 0, 'alone → with others is no before → after');

  // Compare answers: a should-load prompt answered with architect and without, side by side; you pick the better.
  // It is one step in: open the prompt's transcript, and Compare is there.
  const row = check.getByLabel('Should load it').getByRole('listitem').first();
  assert.equal(await row.getByTestId('compare-open').count(), 0, 'the row itself carries no Compare');
  await row.locator('button').first().click();
  await assert.visible(row.getByTestId('check-transcript'), 'a click opens the prompt\'s transcript');
  assert.equal(await row.getByTestId('compare-open').innerText(), 'Compare answers with and without it', 'and Compare under it says what it does');
  await row.getByTestId('compare-open').click();
  const compare = row.getByTestId('check-compare');
  // Ticked, both sides get your others: it says so, with its limits.
  await assert.visible(compare.getByTestId('compare-setup').getByText(/^Your \d+ other skills on both sides · empty folder, read and search only$/), 'it says what it compares');
  assert.equal(await compare.getByTestId('compare-setup').getAttribute('title'), 'Up to 2 min and $1 each', 'its limits sit in the hover, as on the Check tab');
  await assert.visible(compare.getByTestId('compare-pick'), 'both answers arrive, then: Which is better?', 60000);
  const answers = await compare.getByTestId('answer-text').allInnerTexts();
  assert.equal(answers.length, 2, 'two answers, side by side');
  assert.ok(answers.every((a) => a.trim().length > 0), 'each side has an answer');
  assert.ok(answers[0] !== answers[1], `with and without answer differently (${answers.join(' | ')})`);
  await assert.visible(compare.locator('[data-answer="with"]').getByTestId('answer-meta').getByText(/^used it/), 'the with side says the agent used it');
  await compare.getByTestId('compare-pick').getByRole('button', { name: 'With', exact: true }).click();
  await assert.visible(row.getByTestId('prompt-pick').getByText(/helps/), 'the pick marks the row: helps');
  await shot('check-compare');

  // More prompts: six new ones the edit never saw, beside the old six; Re-check runs all twelve.
  assert.equal(await check.getByTestId('check-fresh').innerText(), 'More prompts', 'one name: More prompts');
  await check.getByTestId('check-fresh').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="check"] li[data-prompt]').length === 12, null, { timeout: 60000 });
  await assert.visible(check.getByTestId('check-prompts-changed'), 'the score is on the old six: it says so');
  await check.getByTestId('check-rerun').click();
  await page.waitForFunction(() => /\/12$/.test(document.querySelector('[data-testid="check-score"]')?.textContent ?? ''), null, { timeout: 90000 });
  log(`twelve prompts: ${await check.getByTestId('check-score').innerText()}`);
  // A fresh miss after an applied edit: Improve… is offered again, in the same drawer.
  if (!/^12\/12$/.test(await check.getByTestId('check-score').innerText())) {
    await assert.visible(check.getByTestId('check-improve'), 'a new miss after Apply: Improve… again, no reopening');
    await check.getByTestId('check-improve').click();
    await assert.visible(check.getByTestId('edit-proposal'), 'the second Improve… opens its own panel', 60000);
  } else log('twelve of twelve: no second Improve… to try');
  await shot('check-fresh');

  // Checks live under .skiller/checks, never in the skill.
  const home = path.join(run.dir, 'home');
  assert.ok(fs.existsSync(path.join(home, '.skiller/checks/architect.json')), 'the check is stored in .skiller/checks');
  await page.getByTestId('strip-checked').click();
  await assert.visible(table.getByRole('row', { name: 'architect' }), 'Checked filters to the skills you checked');
  assert.equal(await table.locator('tbody tr[data-skill]').count(), 1, 'only architect');
};
