// Before / after on the fixture home's score history (makeScoreHistory): Show metrics with Trials passed,
// the rubric row and a failing row's why and run link; Edit a skill lists the workflow's skills; a changed skill opens
// its History; then, with one complete run left, the banner's Ask the agent as the one bone button, which
// opens the ask dialog on that run: the skill is picked by clicking its row, each row with its role. Asked from there
// and again from the run page (the scripted agent), the proposal in the skill drawer leads with "← Back to run #N",
// which opens that run.
import { appendFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
export default async ({ page, assert, shot, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes runs to the scratch home');
  const home = path.join(run.dir, 'home');
  if (!home.startsWith(run.dir)) throw new Error(`refusing to seed ${home}`);
  const h = makeScoreHistory(home);
  await page.getByRole('button', { name: 'Rescan' }).click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows', exact: true }).click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'bug-fix opens');
  const toggle = page.getByRole('button', { name: /^Show metrics · #\d+ → #\d+$/ });
  await assert.visible(toggle, 'the toggle says what it opens: the metrics of run #N → #M');
  await toggle.click();
  // The verdict: a bold headline with the shared word and glyph, then one line per group; only Dropped is red.
  const head = page.getByTestId('compare-verdict-head');
  await assert.visible(head, 'the verdict has a headline');
  const headline = await head.innerText();
  assert.ok(/^(▲ Better|▼ Worse|◆ Mixed|= Same) · /.test(headline), 'the headline is the shared verdict word and glyph, then what moved', headline);
  assert.ok(!/thresholds met (\d+) → \1 /.test(headline) && !/was \d+/.test(headline), 'it never names a count that did not move beside Better or Worse', headline);
  assert.ok(Number(await head.evaluate((e) => getComputedStyle(e).fontWeight)) >= 600, 'the headline is bold');
  const lines = page.getByTestId('compare-verdict-line');
  assert.ok(await lines.count() >= 1, 'what changed sits on its own lines under the headline');
  const lineTones = await lines.evaluateAll((ls) => ls.map((l) => [l.dataset.word, getComputedStyle(l).color]));
  for (const [word, color] of lineTones) {
    assert.ok(['Improved', 'Dropped', 'Still failing'].includes(word), `a line is Improved, Dropped or Still failing, never the verdict's own words (${word})`);
    assert.equal(color === 'rgb(242, 89, 108)', word === 'Dropped', `only Dropped is red (${word}: ${color})`);
  }
  assert.ok(await head.evaluate((e) => getComputedStyle(e).color !== 'rgb(242, 89, 108)'), 'the headline is never red');
  await assert.visible(page.getByRole('table', { name: 'Before / after metrics' }), 'metrics open');
  await assert.visible(page.getByRole('button', { name: 'Hide metrics' }), 'and it says Hide metrics');
  await assert.visible(page.locator('[data-metric="rubric"]'), 'the rubric row shows');
  const work = page.locator('[data-metric="completion"]');
  await assert.visible(work.getByText('Work done', { exact: true }), 'Work done, with no parenthesis');
  await work.getByRole('button', { name: 'About Work done' }).focus();
  await assert.visible(work.getByRole('tooltip').getByText(/every check but QA proof/), 'what it counts is one ⓘ away');
  await page.keyboard.press('Escape');
  const all = page.locator('[data-metric="allChecks"]');
  await assert.visible(all.getByText('Trials passed', { exact: true }), 'Trials passed has its own row, one name');
  await assert.visible(all.getByText(/^≥ 70% · pass policy$/), 'its bar is the suite\'s pass policy');
  assert.equal(await all.locator('[data-check]').count(), 2, 'each side shows its run\'s PASS / FAIL');
  const sides = await all.locator('[data-check]').evaluateAll((cs) => cs.map((c) => [c.getAttribute('data-check'), c.querySelector('[role=img]')?.textContent ?? '', c.querySelector('[role=img]')?.getAttribute('aria-label') ?? c.textContent]));
  for (const [check, glyph, said] of sides) {
    if (check === 'pass' || check === 'fail') assert.ok(glyph === (check === 'pass' ? '✓' : '✗') && said === check, `${check} shows as ${glyph}, read as "${said}"`);
  }
  assert.equal(await page.locator('table[aria-label="Before / after metrics"] .lowercase.rounded-md').count(), 0, 'no pass / fail pills');
  assert.equal(await page.getByText(/^Completion/).count(), 0, 'no number on Before / after is called Completion');
  const failing = page.locator('[data-metric="requiredCriteria"]');
  await assert.visible(failing.getByTestId('metric-why'), 'a failing row says why');
  await assert.visible(failing.getByRole('button', { name: 'Open run #6' }), 'and links to its run');
  const minutes = await page.locator('[data-metric="minutesPerTrial"] td').nth(1).innerText();
  assert.ok(/^(\d\.\d|\d{2,}) min/.test(minutes), 'minutes under 10 show one decimal, so before and after line up', minutes);
  assert.equal(await page.locator('table[aria-label="Before / after metrics"] tbody tr').first().getAttribute('data-metric'), 'allChecks', 'Trials passed heads the table, so it is never cut off');
  assert.equal(await page.locator('[data-metric="passes"]').count(), 0, 'no Thresholds passed row restating the headline');
  const why = failing.getByTestId('metric-why').locator('span').first();
  assert.ok(await why.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && getComputedStyle(e).webkitLineClamp === 'none'), 'a failing row\'s reason wraps, never cut mid-sentence');
  const link = failing.getByRole('button', { name: /Open run #6/ });
  assert.equal(await link.evaluate((e) => getComputedStyle(e).textDecorationLine), 'underline', 'Open run #N reads as a link');
  // Two runs, thresholds still failing, no skill changed since the latest: Ask the agent leads, not Run eval.
  const boneOf = async () => (await page.locator('header button, [aria-label="Before / after"] button').evaluateAll((bs) => bs.map((b) => `${b.textContent?.trim()}:${getComputedStyle(b).backgroundColor}`)))
    .filter((t) => t.endsWith('rgb(236, 236, 239)')).map((t) => t.split(':')[0]);
  assert.equal(JSON.stringify(await boneOf()), '["Ask the agent to propose a fix…"]', 'still failing after a comparison: Ask the agent to propose a fix is the one bone button');
  await page.getByRole('button', { name: 'Expand' }).click();
  await shot('compare-details');
  // Round 3: a change is red only when it is worse; the thresholds say where they come from; headers never wrap.
  await assert.hidden(page.getByTestId('thresholds-note'), 'the thresholds note is not an inline paragraph');
  await page.getByRole('button', { name: 'About the thresholds' }).focus();
  await assert.visible(page.getByTestId('thresholds-note').getByText(/^Only the pass policy \(70% of trials pass every check\) decides a run's PASS or FAIL\. The rest are Skiller's proposal/), 'one ⓘ away, it says which bar is the pass policy and which are a proposal');
  await page.keyboard.press('Escape');
  const headers = await page.locator('table[aria-label="Before / after metrics"] th').evaluateAll((ths) => ths.map((t) => `${t.textContent}:${Math.round(t.getBoundingClientRect().height)}`));
  assert.ok(headers.every((h) => Number(h.split(':').at(-1)) < 34), 'column headers sit on one line', headers.join(' | '));
  assert.equal(await page.getByTestId('compare-before').innerText(), 'Before', 'Before, the run already named by its picker');
  for (const row of ['minutesPerTrial', 'costPerTrialUsd']) {
    const cell = page.locator(`[data-metric="${row}"] td`).nth(3);
    const [text, tone, after] = [await cell.innerText(), await cell.getAttribute('data-tone'), await page.locator(`[data-metric="${row}"] td`).nth(2).innerText()];
    assert.ok(tone !== 'blood' || /✗/.test(after), `${row}: red only when it crossed into fail`, `${text} ${tone} ${after}`);
  }

  // Edit a skill: every skill of the workflow, the entry first, each with its role.
  await page.getByTestId('edit-menu').locator('summary').click();
  const menu = page.getByRole('group', { name: 'Edit a skill of the workflow' });
  await assert.visible(menu, 'Edit a skill opens a menu');
  const listed = await menu.locator('[data-skill]').evaluateAll((bs) => bs.map((b) => b.getAttribute('data-skill')));
  assert.ok(listed.length >= 2 && listed[0] === 'bald-mode', 'the entry first, then the rest', listed.join(', '));
  await assert.visible(menu.getByText('Starts the workflow', { exact: false }).first(), 'each skill says its role');
  await shot('compare-edit-menu');
  await page.keyboard.press('Escape');
  // A changed skill reads as a link to what changed, no hashes, and opens its History. tdd changed from run #2 to #3.
  await page.getByLabel('Before run').selectOption(h.runs[1].id);
  await page.getByLabel('After run').selectOption(h.runs[2].id);
  const changed = page.getByTestId('compare-skills').getByRole('button', { name: /^[\w-]+ · View change$/ }).first();
  await assert.visible(changed, 'a changed skill reads "<skill> · View change"');
  assert.equal(await page.getByTestId('compare-skills').getByText(/[0-9a-f]{7} → [0-9a-f]{7}/).count(), 0, 'no raw hashes in view');
  const name = (await changed.innerText()).split(' · ')[0];
  await changed.click();
  const drawer = page.getByRole('complementary', { name: 'Skill detail' });
  await assert.visible(drawer.getByRole('tab', { name: 'History', selected: true }), `View change opens ${name} on History`);
  await shot('view-change');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows', exact: true }).click();

  // --- From a run's Compare before / after: Before / after first, under the header, with no drawer over it.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Evals', exact: true }).click();
  await page.getByRole('region', { name: 'Runs' }).locator(`[data-run="${h.runs[5].id}"]`).getByRole('button', { name: 'Run #6' }).click();
  await page.getByRole('button', { name: 'Compare before / after' }).click();
  await assert.visible(page.getByRole('table', { name: 'Before / after metrics' }), 'Compare before / after opens Before / after with its metrics');
  await page.waitForTimeout(400);
  assert.equal(await page.getByRole('complementary', { name: 'Node detail' }).count(), 0, 'no skill drawer over it');
  const place = await page.evaluate(() => {
    const head = document.querySelector('h1')?.getBoundingClientRect();
    const panel = document.querySelector('[aria-label="Before / after"]')?.getBoundingClientRect();
    const strip = document.querySelector('[aria-label="Score over time"]')?.getBoundingClientRect();
    return { head: head?.top, panelTop: panel?.top, panelBottom: panel?.bottom, strip: strip?.top, view: window.innerHeight };
  });
  assert.ok(place.head >= 0 && place.panelTop < place.strip && place.panelBottom <= place.view + 1, 'the header and the whole Before / after panel are in view, above the score plots', JSON.stringify(place));
  await shot('compare-arrival');
  // One complete run left: bug-fix after its baseline.
  for (const n of [1, 2, 3, 5, 6]) rmSync(path.join(home, '.skiller/evals/runs', h.runs[n - 1].id), { recursive: true, force: true });
  await page.getByRole('button', { name: 'Rescan' }).click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows', exact: true }).click();
  await assert.visible(page.getByTestId('compare-ask'), 'one run: Ask the agent to propose a fix shows');
  await assert.visible(page.getByRole('button', { name: /^Show metrics · run #\d+$/ }), 'one run: the toggle names the run it shows');
  const tones = await page.locator('header button, [aria-label="Before / after"] button').evaluateAll((bs) => bs.map((b) => `${b.textContent?.trim()}:${getComputedStyle(b).backgroundColor}`));
  const bone = tones.filter((t) => t.endsWith('rgb(236, 236, 239)')).map((t) => t.split(':')[0]);
  assert.equal(JSON.stringify(bone), '["Ask the agent to propose a fix…"]', 'the banner action is the one bone button', tones.join(' | '));
  await shot('after-baseline');
  await page.getByTestId('compare-ask').click();
  const dialog = page.getByRole('dialog', { name: 'Ask the agent' });
  await assert.visible(dialog, 'it opens the ask dialog');
  const picker = dialog.getByRole('radiogroup', { name: 'Skill' });
  await assert.visible(picker, 'the skill is picked from one list of rows');
  assert.equal(await dialog.getByRole('combobox').count(), 0, 'no separate dropdown');
  assert.equal(await dialog.getByTestId('skill-roles').count(), 0, 'and no separate legend');
  assert.ok(await picker.getByRole('radio').count() > 1, 'a row for each skill of the run');
  await assert.visible(picker.locator('[data-skill="tdd"]').getByText(/^Called in bug-fix: /), 'each row says the skill\'s role');
  assert.equal(await picker.locator('[data-chosen]').count(), 1, 'one row is chosen');
  await shot('ask-dialog');
  await page.keyboard.press('Escape');
  // A skill changed since the latest run: running again is the next step, so Run eval leads.
  appendFileSync(path.join(home, '.agents/skills/tdd/SKILL.md'), '\nWrite the failing test before the fix.\n');
  await page.getByRole('button', { name: 'Rescan' }).click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows', exact: true }).click();
  await assert.visible(page.getByTestId('compare-ask'), 'Ask the agent still shows');
  await page.waitForTimeout(500);
  assert.equal(JSON.stringify(await boneOf()), '["Run eval"]', 'a skill changed since the latest run: Run eval is the one bone button');
  await shot('skill-changed');

  // Ask the agent from Before / after, picking tdd by clicking its row: the proposal links back to the run.
  await page.getByTestId('compare-ask').click();
  const ask = page.getByRole('dialog', { name: 'Ask the agent' });
  const tddRow = ask.getByRole('radiogroup', { name: 'Skill' }).locator('[data-skill="tdd"]');
  await tddRow.click();
  assert.equal(await ask.getByRole('radio', { name: 'tdd', exact: true }).isChecked(), true, 'clicking the tdd row picks it');
  assert.equal(await tddRow.getAttribute('data-chosen'), 'true', 'and marks it chosen');
  await shot('ask-dialog-picked');
  await ask.getByRole('button', { name: 'Ask the agent' }).click();
  const backToRun = async (skill, label) => {
    const drawer = page.getByRole('complementary', { name: 'Skill detail' });
    await assert.visible(drawer.getByRole('heading', { name: skill, exact: true }), `asking opens ${skill}'s drawer`);
    const back = drawer.getByTestId('edit-proposal').getByTestId('proposal-run');
    await assert.visible(back, 'the proposal says where it came from', 15000);
    const text = (await back.innerText()).trim();
    const n = /^← Back to run #(\d+)$/.exec(text)?.[1];
    assert.ok(n, `it reads "← Back to run #N": "${text}"`);
    await shot(`proposal-back-${label}`);
    await back.click();
    await assert.visible(page.getByRole('heading', { name: new RegExp(`^Run #${n} · `) }), `it opens run #${n}`);
    return n;
  };
  const n = await backToRun('tdd', 'compare');
  await shot('back-on-run');

  // And from the run page: pick bald-mode by its row, ask, and back to the same run.
  await page.getByRole('button', { name: 'Ask the agent to propose a fix…' }).click();
  const again = page.getByRole('dialog', { name: 'Ask the agent' });
  await again.getByRole('radiogroup', { name: 'Skill' }).locator('[data-skill="bald-mode"]').click();
  assert.equal(await again.getByRole('radio', { name: 'bald-mode', exact: true }).isChecked(), true, 'clicking the bald-mode row picks it');
  await again.getByRole('button', { name: 'Ask the agent' }).click();
  assert.equal(await backToRun('bald-mode', 'run-page'), n, 'from the run page: back to that same run');
};
