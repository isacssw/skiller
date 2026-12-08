// Overview and the shell on three homes: the fixture, a 400-skill library and an empty home. Between homes the
// journey rewrites the scratch home (never a real one) and clicks Rescan, so Rescan is driven too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { makeLargeLibrary, makeScoreHistory } = await import(pathToFileURL(path.join(REPO, 'tests/fixture-home.ts')).href);
const { writeSuite } = await import(pathToFileURL(path.join(REPO, 'src/engine/evals/suite.ts')).href);

export default async ({ page, assert, shot, run }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it rewrites the scratch home');
  const home = path.join(run.dir, 'home');
  const is = (testid, text) => page.getByTestId(testid).filter({ hasText: typeof text === 'string' ? new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : text });
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name });
  const summary = page.getByTestId('overview-summary');
  const needs = page.getByRole('region', { name: 'Needs you' });
  const coverage = page.getByRole('region', { name: 'Agent coverage' });
  const table = page.getByRole('table', { name: 'Skills' });
  const rows = table.locator('tbody tr');

  /** Empties the scratch home, refills it, and rescans. Only ever the run folder's home. */
  const reseed = async (fill) => {
    if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to touch ${home}`);
    for (const entry of fs.readdirSync(home)) fs.rmSync(path.join(home, entry), { recursive: true, force: true });
    fill?.();
    await nav('Overview').click();
    await page.getByRole('button', { name: 'Rescan' }).click();
  };

  // --- The fixture home: Overview is the first screen.
  await assert.visible(is('overview-summary', '8 skills of yours'), 'Overview is the first screen: 8 skills of yours');
  await assert.visible(is('answer-needs-big', '1'), 'Needs you answers 1 (the clash; untested is not bad health)');
  await assert.visible(is('answer-needs-line', '1 name used twice'), 'and says what kind, in plain words');
  await assert.visible(is('answer-improving-big', 'Not compared yet'), 'Improving: honest before any run');
  await assert.visible(is('answer-running-big', 'Nothing running'), 'Running now: nothing running');
  assert.equal((await page.getByTestId('answer-running-line').innerText()).trim(), '', 'and nothing more: no eval yet is said once, under Needs you');
  for (const id of ['answer-improving', 'answer-running', 'answer-needs']) {
    const box = await page.getByTestId(id).boundingBox();
    assert.ok(box && box.y + box.height <= (page.viewportSize()?.height ?? 900), `${id} sits above the fold`, JSON.stringify(box));
  }
  await assert.visible(nav('Overview').and(page.locator('[aria-current="page"]')), 'the sidebar marks Overview');
  for (const place of ['Skills', 'Workflows', 'Evals', 'Inbox']) await assert.visible(nav(place), `the sidebar has ${place}`);
  assert.equal(await page.getByTestId('tile-skills').count(), 0, 'no Skills tile: the line under the title already counts them');
  assert.equal(await page.getByTestId('tile-evidence').count(), 0, 'no Evals tile before any eval: the untested line says it once');
  await assert.visible(is('tile-reach-number', '8'), 'Reach tile: 8 of 8, every agent loads all of yours');
  await assert.visible(is('tile-reach-line', 'Claude Code, Codex and Cursor load every skill'), 'Reach tile: no gap, naming each agent (built-in skill-creator is Claude\'s and Codex\'s own, not a gap; Cursor reads ~/.cursor/skills and the folders it shares)');
  assert.equal(await coverage.count(), 0, 'no per-agent bars when none has a gap: Reach says it');
  const stepper = page.getByTestId('next-step').getByTestId('loop-stepper');
  await assert.visible(stepper.locator('[data-step="workflow"][aria-current="step"]'), 'Next step: skills found, so pick a workflow, shown as the current step of the named stepper');
  await assert.visible(stepper.locator('[data-step="skills"][data-state="done"]'), 'and how far along: Skills ticked, the rest named ahead');
  assert.equal(await page.getByTestId('next-step-progress').textContent(), '1 of 7 steps done; next: Pick or build a workflow', 'screen readers hear how far along: 1 of 7');
  await assert.visible(is('next-step-action', 'Open Workflows'), 'Next step: its one action opens Workflows');
  assert.equal(await needs.getByTestId('need-row').count(), 1, 'Needs you: one row (the untested line sits under the list, not in it)');
  await assert.visible(needs.getByTestId('need-row').nth(0).getByText('handoff'), 'first row: the handoff clash (two different copies of yours)');
  await assert.visible(needs.getByTestId('untested-row').getByText('8 skills have no eval yet'), 'under the list: one grouped untested line, not counted as needing you');
  assert.equal(await page.getByRole('region', { name: 'Workflows' }).count(), 0, 'no Workflows strip before any run: the stepper leads there');
  assert.equal(await page.getByText(/no evals? yet/i).count(), 1, '"no eval yet" is said once on the Overview');
  await assert.visible(page.getByTestId('scanned-at'), 'the sidebar shows the last-scanned time');
  await shot('overview-fixture');

  // A Needs you row opens Skills on that skill.
  await needs.getByTestId('need-row').nth(0).getByRole('button', { name: 'Show' }).click();
  await assert.visible(page.getByTestId('skills-focus').getByText(/handoff/), 'the clash row opens Skills focused on handoff');
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }).getByRole('heading', { name: 'handoff' }), 'with its detail open');
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }).getByText(/look like different skills/), 'which explains the clash');
  await shot('need-row-to-skills');

  // The untested line opens Skills on the untested skills, where drafting an eval starts.
  await nav('Overview').click();
  await needs.getByTestId('untested-row').getByRole('button', { name: 'Show them' }).click();
  await assert.visible(page.getByTestId('skills-focus').getByText('Showing: No eval yet'), 'the untested line opens Skills on the untested skills');
  assert.equal(await rows.count(), 8, 'all 8, none has an eval');

  // With no gap, a coverage bar has nothing to open (the large library below drives a bar with gaps).
  await nav('Overview').click();
  assert.equal(await coverage.count(), 0, 'with no gap there is no coverage bar to click');
  assert.equal(await page.getByRole('button', { name: 'Open Loaded by your agents' }).count(), 0, 'and Reach has nothing to open');

  // The Next step action goes where it says.
  await page.getByTestId('next-step-action').click();
  await assert.visible(page.getByTestId('workflow-summary'), 'Next step: Open Workflows opens Workflows');

  // ⌘K jumps to a skill and to a workflow.
  await page.keyboard.press('Meta+k');
  const jump = page.getByRole('dialog', { name: 'Quick jump' });
  await assert.visible(jump, '⌘K opens quick jump');
  await jump.getByLabel('Jump to').fill('archi');
  await shot('quick-jump');
  await page.keyboard.press('Enter');
  await assert.hidden(jump, 'Enter closes it');
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }).getByRole('heading', { name: 'architect' }), 'and opens architect in Skills');
  await page.getByRole('button', { name: 'Quick jump' }).click();
  await jump.getByLabel('Jump to').fill('bald');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await assert.visible(page.getByTestId('workflow-summary').getByText(/\d+ skills · \d+ docs · \d+ calls/), 'the second result, the bald-mode workflow, opens its map');
  await page.keyboard.press('Meta+k');
  await jump.getByLabel('Jump to').fill('inbox');
  await page.keyboard.press('Enter');
  await assert.visible(is('inbox-summary', 'Nothing to act on'), '⌘K reaches a screen: Inbox, empty and honest');
  assert.equal(await page.getByTestId('inbox-count').count(), 0, 'no Inbox count when there is nothing to act on');

  await nav('Evals').click();
  await assert.visible(is('evals-summary', 'No eval suites yet.'), 'Evals: an honest empty state');
  await page.getByRole('button', { name: /^Team: not connected/ }).click();
  const connect = page.getByRole('dialog', { name: 'Connect to a team' });
  await assert.visible(connect.getByText(/Connecting shares nothing from this Mac/), 'Team tile: Connect opens the Connect flow, which says connecting shares nothing');
  await connect.getByRole('button', { name: 'Cancel' }).click();
  await assert.hidden(connect, 'Cancel closes it; nothing was sent');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Folders' }).click();
  await assert.visible(page.getByRole('region', { name: 'Agent folders' }).getByText('~/.agents/skills'), 'Settings lists the agent folders it reads');
  await shot('settings');

  // --- Old drafts never hold the next step: bug-fix has an approved suite and runs to compare, then a newer draft v3 of
  // it lands, and a draft for the bald-mode skill waits. The guide stays on comparing; bald-mode's draft is a quiet line.
  if (!home.startsWith(run.dir) || !home.includes('skiller')) throw new Error(`refusing to seed ${home}`);
  makeScoreHistory(home);
  const v2 = JSON.parse(fs.readFileSync(path.join(home, '.skiller/evals/suites/bug-fix/v2.json'), 'utf8'));
  const soon = (min) => new Date(Date.now() - min * 60_000).toISOString();
  writeSuite(home, { ...v2, version: 3, parent: 2, status: 'draft', approval: null, createdAt: soon(5) });
  writeSuite(home, { ...v2, id: 'skill-bald-mode', version: 1, parent: null, status: 'draft', approval: null, createdAt: soon(30),
    target: { kind: 'skill', id: 'bald-mode', title: 'bald-mode', revisions: { 'bald-mode': 'seeded' } } });
  await nav('Overview').click();
  await page.getByRole('button', { name: 'Rescan' }).click();
  await assert.visible(is('next-step-action', 'See before / after'), 'a new draft of a suite that has run does not undo its approval: the next step compares', 30000);
  // The guide follows bug-fix, the workflow the Improving answer names right above it; it names another one only when they differ.
  await assert.visible(is('answer-improving-line', 'bug-fix'), 'Improving names bug-fix, the latest comparison');
  await assert.visible(page.getByTestId('next-step').getByText('Where you are', { exact: true }), 'the guide follows that same workflow, so it doesn\'t name it twice');
  await assert.visible(page.getByTestId('next-step').getByTestId('loop-stepper').locator('[data-step="compare"][aria-current="step"]'), 'the stepper stands on Better?');
  await assert.visible(is('next-step-drafts', 'Draft to review: bald-mode'), 'the leftover bald-mode draft is a quiet line under the stepper, not the main action');
  await shot('overview-drafts-quiet');
  await page.getByTestId('next-step-drafts').getByRole('button', { name: 'bald-mode' }).click();
  await assert.visible(page.getByRole('heading', { name: 'Eval Studio · bald-mode' }), 'the draft link opens it in Eval Studio');
  await shot('overview-draft-opened');

  // --- A large library: 400 skills, 40 gaps in Claude Code, 16 drifted.
  await reseed(() => makeLargeLibrary(home, 400));
  await assert.visible(is('overview-summary', '400 skills of yours'), 'large library: 400 skills of yours', 30000);
  await assert.visible(is('answer-needs-big', '16'), 'large library: 16 drifted need you');

  assert.equal(await page.getByTestId('tile-evidence').count(), 0, 'Evidence: no tile before any eval');
  await assert.visible(is('tile-reach-number', '360'), 'Reach: 360 of 400');
  await assert.visible(is('tile-reach-line', '40 skills not loaded by every agent'), 'Reach: 40 gaps');
  await assert.visible(coverage.getByTestId('coverage-claude-code').getByText('360/400'), 'Claude Code loads 360/400');
  await assert.visible(coverage.getByTestId('coverage-codex').getByText('400/400'), 'Codex loads 400/400 through ~/.agents');
  assert.equal(await needs.getByTestId('need-row').count(), 5, 'Needs you stops at 5 rows');
  await assert.visible(needs.getByText(/and 12 more/), 'and counts the 12 left out (11 drifted, 1 untested)');
  await assert.visible(needs.getByTestId('need-row').first().getByText('2 versions on disk'), 'drift rows first');
  await shot('overview-large');
  await coverage.getByRole('button', { name: /^Claude Code 360 of 400/ }).click();
  assert.equal(await rows.count(), 40, 'the Claude Code bar lists its 40 gaps');
  await shot('large-gaps');

  // --- An empty home: first launch.
  await reseed();
  await assert.visible(is('overview-summary', 'No skills found on this Mac yet.'), 'empty home: says nothing was found', 30000);
  await assert.visible(is('overview-summary', 'No skills found on this Mac yet.'), 'empty home: the line under the title says none');
  await assert.visible(is('tile-reach-line', 'No agent skill folders found on this Mac.'), 'Reach says no agent folders, not 0% health');
  await assert.visible(page.getByTestId('first-launch').getByText(/None of them exist yet/), 'first launch says what was scanned');
  await assert.visible(needs.getByText('All clear.'), 'Needs you is empty');
  await shot('overview-empty');
};
