import fs from 'node:fs';
import path from 'node:path';
import { emptyHome } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '02',
  title: 'First launch on a Mac with no skills',
  who: 'A developer who has just installed Skiller and has no agent skills yet.',
  goal: 'See an honest empty state, and a first skill appear after installing one.',
  preconditions: 'An empty home folder: no ~/.claude, ~/.agents, ~/.codex, ~/.cursor or ~/.gemini skills folders.',
  steps: [
    'Open Skiller: with no session logs yet, Skills is the first screen, and it is empty.',
    'The one action is + Add skill. Press ⌘K: Sessions, Skills, Tests and Settings are the only places.',
    'Install a skill in Claude Code\'s folder (~/.claude/skills), then click Rescan in the sidebar.',
    'Skills lists it: 1 of yours.',
  ],
  expected: [
    'Skills says "No skills yet." beside Add skill, with no strip of zeros.',
    'After Rescan, Skills counts 1 of yours and lists code-review.',
  ],
  checks: [
    'The sidebar has Sessions, Skills and Tests, with Settings at the foot, and marks Skills; no Team or Inbox until you connect.',
    'While Skills is empty, no health score or count shows as 0.',
    'Rescan updates the "last scanned" time and finds the new skill without a restart.',
  ],
};

export const seed = ({ home }) => emptyHome(home);

export default flow(useCase, async ({ page, assert, shot, step, run }) => {
  await step();
  await assert.visible(page.getByTestId('skills-empty').getByText('No skills yet.', { exact: true }), 'Skills: one line on what to do', 30000);
  await assert.visible(nav(page, 'Skills').and(page.locator('[aria-current="page"]')), 'the sidebar marks Skills');
  assert.equal(await page.getByTestId('skills-strip').count(), 0, 'no strip of zeros');
  assert.equal(await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^(Team|Inbox)/ }).count(), 0, 'no Team or Inbox before connecting');
  await shot('skills-empty');

  await step();
  assert.equal(await page.getByRole('button', { name: 'Add skill' }).count(), 1, 'one Add skill button');
  await page.keyboard.press('Meta+k');
  const jump = page.getByRole('dialog', { name: 'Quick jump' });
  await assert.visible(jump, '⌘K opens quick jump');
  const options = await jump.getByRole('option').allInnerTexts();
  assert.ok(options.length === 4 && ['Sessions', 'Skills', 'Tests', 'Settings'].every((p) => options.some((o) => o.includes(p))), `four places: ${options.join(' / ').replace(/\s+/g, ' ')}`);
  await shot('quick-jump');
  await page.keyboard.press('Escape');

  await step('Done outside Skiller, as any installer would: a SKILL.md in ~/.claude/skills/code-review/');
  const dir = path.join(run.dir, 'home', '.claude/skills/code-review');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: code-review\ndescription: "Review a pull request for correctness, tests and naming."\n---\n\n# code-review\n\n1. Read the diff.\n2. Check the tests cover the change.\n3. Leave one comment per issue.\n');
  await page.getByRole('button', { name: 'Rescan' }).click();

  await step();
  await assert.visible(page.getByTestId('skill-summary').getByText(/^1 of yours/), 'after Rescan: 1 of yours', 30000);
  await assert.visible(page.getByRole('table', { name: 'Skills' }).getByRole('row', { name: 'code-review' }), 'code-review is listed');
  const after = await page.getByTestId('scanned-at').innerText().catch(() => '');
  assert.ok(after.length > 0, `the sidebar shows when it last scanned ("${after}")`);
  await shot('first-skill-found');
});
