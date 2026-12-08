// The first-use walk a cold reader is shown, on one fixture home in one pass, so every screen counts the same skills
// and runs: Overview, Skills, the bug-fix map; Draft eval (the agent asks, then drafts), Test draft, Approve; a first
// run (1 trial a task) as the baseline; the agent improves architect, you review and apply it; Run the eval again from
// the applied edit; Before / after; Settings and the tools' skills; the Evals list. Scripted agent, scratch home.
export default async ({ page, assert, shot }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it writes suites and runs to the scratch home');
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true });
  const summary = page.getByTestId('studio-summary');
  const status = page.getByTestId('run-status');
  const table = page.getByRole('table', { name: 'Skills' });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const VERDICT = /^(Pass|Fail|No verdict)$/;

  // --- 01 Overview, 02 Skills with a drawer open, 03 the bug-fix map.
  await assert.visible(page.getByTestId('overview-summary').getByText('8 skills of yours', { exact: true }), 'Overview: 8 skills of yours');
  await shot('w01-overview');
  await nav('Skills').click();
  await table.getByRole('row', { name: 'architect' }).click();
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'architect opens');
  await shot('w02-skills');
  await page.keyboard.press('Escape');
  await nav('Workflows').click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'Workflows opens on bug-fix');
  await shot('w03-map');

  // --- 04 The agent asks, 05 v1 drafted.
  await page.getByRole('button', { name: 'Draft eval' }).click();
  await page.getByRole('menu', { name: 'Draft size' }).getByRole('menuitem', { name: 'Full draft (6–8 tasks)' }).click();
  const question = page.getByRole('group', { name: 'The agent asks' });
  await assert.visible(question.getByText(/Should QA have to attach proof/), 'the agent asks', 20000);
  await shot('w04-agent-asks');
  await question.getByRole('button', { name: 'Yes' }).click();
  await question.getByRole('button', { name: 'Answer' }).click();
  await assert.visible(summary.getByText(/^v1 · 5 tasks$/), 'v1 drafted: 5 tasks', 20000);
  // A quick baseline: 1 trial a task, as the ⓘ beside the field advises.
  await page.getByLabel('Trials per task').fill('1');
  await page.getByRole('region', { name: 'Trials' }).getByRole('button', { name: 'Save' }).click();
  await assert.visible(page.getByTestId('trials-estimate').getByText(/^= 5 trials/), '1 trial a task: 5 trials');
  await shot('w05-draft-v1');

  // --- 06 Test draft done, 07 Approve.
  await page.getByRole('button', { name: 'Test draft', exact: true }).click();
  await page.getByRole('dialog', { name: 'Test draft' }).getByRole('button', { name: 'Start test' }).click();
  await assert.visible(page.getByRole('region', { name: 'Test draft' }).getByTestId('test-status').getByText('Done.'), 'Test draft finishes', 90000);
  await shot('w06-test-done');
  await page.getByRole('button', { name: 'Approve v1…' }).click();
  const approve = page.getByRole('dialog', { name: 'Approve suite' });
  await assert.visible(approve.getByTestId('approve-does'), 'Approve says what it does');
  await page.waitForTimeout(400);
  await shot('w07-approve');
  await approve.getByTestId('approve-footer').getByRole('button', { name: 'Approve v1' }).click();
  await assert.visible(summary.getByText(/^v1 · approved by /), 'v1 approved');

  // --- 08 Run #1 going, 09 the workflow after the baseline.
  await page.getByRole('button', { name: 'Run all 5 trials' }).click();
  await assert.visible(page.getByRole('heading', { name: /^Run #1 · bug-fix v1$/ }), 'run #1 opens');
  await assert.visible(page.locator('[data-outcome="running"]').first(), 'a trial runs', 60000);
  await shot('w08-run-going');
  await assert.visible(status.getByText(VERDICT), 'run #1 finishes', 300000);
  await nav('Workflows').click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'back on bug-fix');
  await page.waitForTimeout(600);
  await shot('w09-workflow-baseline');

  // --- 10–12 The agent improves architect: ready, review, applied.
  await nav('Skills').click();
  await table.getByRole('row', { name: 'architect' }).click();
  await detail.getByRole('tab', { name: 'Content' }).click();
  await detail.getByRole('button', { name: 'Ask the agent to improve…' }).click();
  const ask = page.getByRole('dialog', { name: 'Ask the agent' });
  await ask.getByLabel('Goal').fill('Say to name the boundary before changing it.');
  await ask.getByRole('button', { name: 'Ask the agent' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="edit-proposal"]')?.getAttribute('data-status') === 'ready', null, { timeout: 60000 });
  const panel = detail.getByTestId('edit-proposal');
  await shot('w10-proposal-ready');
  await panel.getByRole('button', { name: 'Review the edit' }).click();
  const review = page.getByRole('dialog', { name: "Review the agent's edit" });
  await page.waitForFunction(() => !document.querySelector('[data-testid="approve-apply"]')?.hasAttribute('disabled'), null, { timeout: 5000 });
  await page.waitForTimeout(400);
  await shot('w11-proposal-review');
  await review.getByRole('button', { name: 'Approve and apply' }).click();
  const applied = panel.getByTestId('proposal-applied');
  await assert.visible(panel.getByTestId('state-mark').getByText('In your skills'), 'applied', 15000);
  const rerun = applied.getByTestId('proposal-rerun');
  await assert.visible(rerun.getByText('Run the eval again'), 'once applied, the next step is a button: Run the eval again');
  await assert.visible(applied.getByTestId('proposal-next').getByText('See if it helped:'), 'saying why');
  assert.equal(await detail.getByTestId('evidence-stale').count(), 0, 'the stale line does not repeat the re-run');
  await shot('w12-proposal-applied');

  // --- 13 Run #2 from the applied edit, then Before / after.
  await rerun.click();
  await assert.visible(page.getByRole('heading', { name: /^Run #2 · bug-fix v1$/ }), 'Run the eval again starts run #2 and opens it');
  await assert.visible(status.getByText(VERDICT), 'run #2 finishes', 300000);
  await nav('Workflows').click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'back on bug-fix');
  const toggle = page.getByRole('button', { name: /^Show metrics · #1 → #2$/ });
  await assert.visible(toggle, 'Before / after compares run #1 with run #2', 20000);
  await toggle.click();
  await assert.visible(page.getByTestId('compare-verdict-head'), 'with a verdict');
  await shot('w13-compare');

  // --- 14 Settings › Agent, 15 Settings › Folders, 16 the tools' skills, 17 the Evals list.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Agent' }).click();
  await assert.visible(page.getByRole('region', { name: 'Built-in agent' }).getByTestId('agent-setting').getByText(/Scripted agent/).first(), 'Settings › Agent, loaded: it names who drafts', 20000);
  await shot('w14-settings-agent');
  await page.getByRole('tab', { name: 'Folders' }).click();
  const shown = page.getByRole('region', { name: 'Skills shown' });
  await assert.visible(shown.getByLabel(/^Yours/), 'Settings › Folders: yours, always on');
  await shot('w15-settings-folders');
  for (const kind of [/^Plugins/, /^Built into the tools/, /^Synced from claude\.ai/]) await shown.getByLabel(kind).check();
  await nav('Skills').click();
  await page.getByRole('radiogroup', { name: 'Whose' }).getByRole('radio', { name: /^From tools/ }).click();
  await assert.visible(page.getByTestId('harness-heading').first(), 'the tools\' skills, grouped by tool');
  await shot('w16-tool-skills');
  await nav('Evals').click();
  await assert.visible(page.getByRole('region', { name: 'Suites' }).locator('[data-suite="bug-fix"]'), 'the Evals list has bug-fix');
  await shot('w17-evals-list');
};
