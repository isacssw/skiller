import fs from 'node:fs';
import path from 'node:path';
import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '09',
  title: 'Resolve a skill that drifted between agents',
  who: 'A developer who copied a skill into two agents\' folders and then edited only one copy.',
  goal: 'See the two versions side by side, keep one, and link every agent to it.',
  preconditions: 'The sample home plus code-review in ~/.agents/skills ("Read the diff twice.") and a different copy in ~/.claude/skills ("Read the diff once.").',
  steps: [
    'On the Overview, Needs you lists code-review: 2 versions on disk. Click Diff.',
    'Read the drift diff between the two versions.',
    'In Installs, click Resolve on the drifted Claude Code copy.',
    'Keep the ~/.agents copy and click Preview.',
    'Read the plan (the other copy goes to the Trash), then click Resolve and Done.',
    'Check that code-review no longer shows DRIFT.',
  ],
  expected: [
    'The diff shows exactly which lines differ.',
    'After resolving, Claude Code links to the kept copy, and the other copy is in the Trash (not deleted).',
    'The DRIFT flag and the Needs you row are gone.',
  ],
  checks: [
    'Drift only (under More) lists only drifted skills.',
    'The preview says where the losing copy goes before anything moves.',
    'Undo is offered after resolving.',
  ],
};

export const seed = ({ home }) => {
  reseedDemo(home);
  for (const [dir, line] of [['.agents/skills/code-review', 'Read the diff twice.'], ['.claude/skills/code-review', 'Read the diff once.']]) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
    fs.writeFileSync(path.join(home, dir, 'SKILL.md'), `---\nname: code-review\ndescription: "Review a pull request for correctness and tests."\n---\n\n# code-review\n\n${line}\nLeave one comment per issue.\n`);
  }
};

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const dialog = page.getByRole('dialog');
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  const installRow = (dest) => detail.locator(`[data-testid="install-row"][data-dest="${dest}"]`);

  await step();
  const need = page.getByRole('region', { name: 'Needs you' }).getByTestId('need-row').filter({ hasText: 'code-review' });
  await assert.visible(need.getByText('2 versions on disk'), 'Needs you: code-review, 2 versions on disk', 30000);
  await shot('needs-you');
  await need.getByRole('button', { name: 'Diff' }).click();

  await step();
  await assert.visible(row('code-review').getByText('DRIFT'), 'code-review shows DRIFT');
  await assert.visible(page.getByLabel('Drift diff').getByText(/^[-+] Read the diff twice\.$/), 'the diff shows one version');
  await assert.visible(page.getByLabel('Drift diff').getByText(/^[-+] Read the diff once\.$/), 'and the other');
  await shot('drift-diff');

  await step();
  await assert.visible(installRow('claude-code').getByTestId('install-state').getByText('drifted'), 'Claude Code: drifted');
  await installRow('claude-code').getByRole('button', { name: 'Resolve' }).click();

  await step();
  const drift = page.getByRole('dialog', { name: 'Resolve drift' });
  await drift.getByRole('radio', { name: /Keep ~\/\.agents\/skills\/code-review/ }).check();
  await drift.getByRole('button', { name: 'Preview' }).click();

  await step();
  await assert.visible(dialog.getByText('Move ~/.claude/skills/code-review to the Trash'), 'the other copy goes to the Trash');
  await shot('plan');
  await dialog.getByRole('button', { name: 'Resolve' }).click();
  await assert.visible(dialog.locator('[data-target="Claude Code"][data-status="done"]'), 'resolved');
  await dialog.getByRole('button', { name: 'Done' }).click();

  await step();
  await nav(page, 'Skills').click();
  await assert.hidden(row('code-review').getByText('DRIFT'), 'no more DRIFT');
  await page.locator('summary', { hasText: /^More/ }).click();
  await page.getByLabel('Drift only').check();
  await assert.visible(page.getByTestId('skills-empty'), 'Drift only: nothing drifted any more');
  await say('Claude Code now links to the kept copy; the other is in the Trash, and Undo can bring it back.');
  await shot('resolved');
});
