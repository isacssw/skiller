// Run the quick test and its automatic re-test against the scripted agent and fixture home.
import fs from 'node:fs';
import path from 'node:path';
import { openSkills } from './nav.mjs';

export default async ({ page, assert, shot, run, log }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  await assert.visible(page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills', exact: true }), 'Skills is in the sidebar');
  await openSkills(page);
  await assert.visible(page.getByTestId('skills-strip'), 'and opens the list, with its strip');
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
  await detail.getByRole('tab', { name: 'Test' }).click();
  const check = detail.getByTestId('check');
  await assert.visible(check.getByRole('heading', { name: 'Does your agent use it?' }), 'the Test tab asks: Does your agent use it?');
  assert.equal(await check.getByTestId('check-intro').innerText(), '6 requests · ~1 min', 'beside Test it: how many requests, and how long, in numbers');
  await assert.visible(check.getByTestId('check-empty'), 'no prompts yet');
  assert.equal(await check.getByTestId('check-run').innerText(), 'Test it · ≤ $1', 'Test it shows the run cap');
  assert.equal(await check.getByTestId('check-run').getAttribute('title'), '≤ 2 min each · ≤ $1', 'Test it shows the time and cost cap on hover');
  assert.equal(await check.getByRole('button', { name: /^About/ }).count(), 0, 'no ⓘ: what the check does is on its heading\'s hover');
  { const said = await check.getByTestId('check-about').getAttribute('title') ?? ''; assert.ok(/It tests the pick, not the answer\.$/.test(said), 'the heading says on hover what the check does', said); }
  assert.equal(await check.getByRole('button', { name: /Approve/ }).count(), 0, 'no Approve step');
  await shot('check-ready');

  await check.getByTestId('check-run').click();
  await assert.visible(check.getByTestId('check-score'), 'a score arrives', 60000);
  assert.equal(await check.getByTestId('check-score').innerText(), '4/6', 'one click drafts and scores the requests');
  assert.equal(await check.getByLabel('Should load it').getByRole('listitem').count(), 3, 'three requests should load it');
  assert.equal((await check.getByTestId('check-group-score').allInnerTexts()).join(' '), '1/3 3/3', 'each list heads with its own count: used it 1 of 3, left it alone 3 of 3');
  // Left alone every time: one row, "Left it alone 3/3", that opens to the three.
  const alone = check.getByTestId('check-alone');
  await assert.visible(alone.getByText('Left it alone'), 'an all-right "leave it alone" list folds to one row');
  await assert.hidden(check.getByLabel("Shouldn't load it"), 'its three requests wait behind it');
  await alone.getByRole('button', { name: /Left it alone/ }).click();
  assert.equal(await check.getByLabel("Shouldn't load it").getByRole('listitem').count(), 3, 'a click opens the three requests that should leave it alone');
  await alone.getByRole('button', { name: /Left it alone/ }).click();
  assert.equal(await check.getByTestId('check-split').count(), 0, 'no sentence restating the counts');
  const runMeta = () => check.getByTestId('check-result').getAttribute('title');
  assert.ok(/^Scripted agent · alone · \$\d+\.\d\d$/.test(await runMeta()), 'and names the agent it ran on, alone, and the cost, on hover', await runMeta());
  await assert.hidden(check.getByText('Scripted agent · alone', { exact: false }), 'the agent and setup are not a line of their own: they are on hover');
  assert.equal(await check.locator('li[data-right="true"] [data-testid="prompt-outcome"]').count(), 0, 'a right prompt carries its ✓ alone; only a miss says what went wrong');
  await assert.hidden(check.getByText(/^Drafted by /), 'no "Drafted by" line: the agent is named on the score');
  assert.equal(await check.locator('li[data-right="false"]').count(), 2, 'two prompts marked wrong');
  assert.equal(await check.locator('li[data-outcome="fired"]').count(), 1, 'one prompt loaded the skill');
  await check.locator('li[data-outcome="fired"] button').first().click();
  await assert.visible(check.getByTestId('check-transcript').getByText('Loaded architect'), 'its transcript shows the load');
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText('4/6'), 'the row\'s Check cell: 4/6');
  assert.equal(fs.readFileSync(skillFile, 'utf8'), skillMd, 'the check wrote nothing to the skill');
  await detail.getByRole('tab', { name: 'Skill' }).click();
  await detail.getByRole('tab', { name: 'Test' }).click();
  await shot('check-4-of-6');

  const fix = page.getByRole('dialog', { name: 'Fix it' });
  await check.getByRole('button', { name: 'Fix it', exact: true }).click();
  await fix.getByRole('button', { name: 'Propose a fix' }).click();
  const panel = check.getByTestId('edit-proposal');
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  assert.equal(await check.locator('li[data-prompt]').count(), 2, 'while the edit waits, only the two misses it answers stay under it');
  assert.equal(await check.getByTestId('check-rerun').count(), 0, 'and Re-check waits until it is applied or discarded');
  assert.equal(await detail.locator('button.bg-bone').count(), 1, 'Review the edit is the one primary in the drawer');
  await panel.getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 10000 });
  await review.getByRole('button', { name: 'Apply & re-test' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="check-score"]')?.textContent === '6/6', null, { timeout: 60000 });
  assert.ok(/4\/6 →\s*6\/6\s*right\s*vs last run ▲ \+2/.test(await check.getByTestId('check-result').innerText()), 'Apply re-tests automatically and the score shows its change');
  await assert.visible(panel.getByRole('button', { name: 'Undo' }), 'the edit still offers Undo');
  assert.equal(await check.getByRole('button', { name: 'Re-check' }).count(), 1, 'the score offers one Re-check');
  // The drawer stays wide after the agent's edit, so the list beside it drops its Check column: close it to read the row.
  await detail.getByRole('button', { name: 'Close detail' }).click();
  await assert.visible(table.getByRole('row', { name: 'architect' }).getByTestId('check-cell').getByText(/6\/6/), 'the row\'s Check cell: 6/6');
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Test' }).click();
  await assert.visible(check.getByTestId('check-score').getByText('6/6'), 'reopened, the Test tab keeps the score');
  assert.equal(await check.getByRole('button', { name: 'Re-check' }).count(), 1, 'one Re-check');
  await shot('check-6-of-6');
  assert.ok(/ · alone · /.test(await runMeta()), 'the run ran alone: only architect installed');

  // With my other skills: a switch, off by default; on, the next run installs your others beside it.
  const more = check.getByRole('group', { name: 'Prompt options' });
  await check.locator('summary').filter({ hasText: 'Prompts' }).click();
  const others = more.getByTestId('check-others').getByRole('switch', { name: 'With my other skills', exact: true });
  await assert.visible(others, 'beside Re-check, one Prompts menu offers: With my other skills');
  assert.equal(await others.isChecked(), false, 'off by default');
  await others.check();
  await shot('check-others');
  await page.keyboard.press('Escape');
  await assert.visible(check.getByTestId('check-others-on'), 'closed, the menu leaves a quiet word that your others are on');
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
  assert.equal(await compare.getByTestId('compare-setup').getAttribute('title'), 'Up to 2 min and $1 each', 'its limits sit in the hover, as on the Test tab');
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
  await check.locator('summary').filter({ hasText: 'Prompts' }).click();
  assert.equal(await check.getByTestId('check-fresh').innerText(), 'More prompts', 'one name: More prompts, in the Prompts menu');
  await check.getByTestId('check-fresh').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="check"] li[data-prompt]').length === 12, null, { timeout: 60000 });
  await assert.visible(check.getByTestId('check-prompts-changed'), 'the score is on the old six: it says so');
  await check.getByTestId('check-rerun').click();
  await page.waitForFunction(() => /\/12$/.test(document.querySelector('[data-testid="check-score"]')?.textContent ?? ''), null, { timeout: 90000 });
  log(`twelve prompts: ${await check.getByTestId('check-score').innerText()}`);
  // A fresh miss after an applied edit: Fix it is offered again, in the same drawer.
  if (!/^12\/12$/.test(await check.getByTestId('check-score').innerText())) {
    await assert.visible(check.getByTestId('check-improve'), 'a new miss after Apply: Fix it again, no reopening');
    await check.getByTestId('check-improve').click();
    await fix.getByRole('button', { name: 'Propose a fix' }).click();
    await assert.visible(check.getByTestId('edit-proposal'), 'the second Fix it opens its own panel', 60000);
  } else log('twelve of twelve: no second Fix it to try');
  await shot('check-fresh');

  // Checks live under .skiller/checks, never in the skill.
  const home = path.join(run.dir, 'home');
  assert.ok(fs.existsSync(path.join(home, '.skiller/checks/architect.json')), 'the check is stored in .skiller/checks');
  await page.getByTestId('strip-checked').click();
  await assert.visible(table.getByRole('row', { name: 'architect' }), 'Checked filters to the skills you checked');
  assert.equal(await table.locator('tbody tr[data-skill]').count(), 1, 'only architect');
};
