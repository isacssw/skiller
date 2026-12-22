import path from 'node:path';
import { fixture, reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '06',
  title: 'Add skills from a GitHub repository',
  who: 'A developer who found a public repository of skills they want to use.',
  goal: 'Install one skill for all their agents, and a second one whose name they already use, under a new name.',
  preconditions: 'The sample home. The repository github.com/example/skills (served from a local mirror, so no network is used) holds write-a-prd, grill-me and tdd; the last two share names with skills already on the Mac.',
  steps: [
    'On Skills, click + Add skill.',
    'Paste github.com/example/skills and click Fetch.',
    'Read what was found: nothing is ticked in a repository of several; tick write-a-prd. grill-me and tdd share names with skills you have.',
    'Click Compare on tdd to see how it differs from yours.',
    'Click Preview SKILL.md on write-a-prd.',
    'Tick grill-me and give it a new name: grill-harder.',
    'Open What it writes: every file and link it will write, per agent.',
    'Click Install 2 skills: the sheet closes and a toast says what was added, with Undo.',
    'The new skill opens in Skills.',
  ],
  expected: [
    'Fetch pins the repository to one commit and says nothing in the repo was run.',
    'Clashing names start unticked, with Compare and a field for a new name.',
    'A clean install closes the sheet at once into a toast with Undo; the new skills are listed in Skills with their source.',
  ],
  checks: [
    'Nothing is written before Install is clicked.',
    'The repo\'s install script is never run, and links pointing outside the repo are not copied.',
    'grill-harder is installed under its new name (folder and frontmatter).',
  ],
};

export const seed = ({ home }) => {
  reseedDemo(home);
  const repo = path.join(home, 'remote/skills');
  fixture.makeSkillRepo(repo);
  fixture.mirrorRepo(home, 'https://github.com/example/skills', repo);
};

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const add = page.getByRole('dialog', { name: 'Add skill' });
  const found = (name) => add.locator(`[data-testid="found-skill"][data-name="${name}"]`);
  const detail = page.getByRole('complementary', { name: 'Skill detail' });

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(page.getByTestId('skill-summary').getByText(/^14 of yours/), 'Skills is ready', 30000);
  await page.getByRole('button', { name: 'Add skill' }).first().click();
  await assert.visible(add, 'the Add skill dialog opens');

  await step();
  await add.getByLabel('Repository URL').fill('github.com/example/skills');
  await add.getByRole('button', { name: 'Fetch' }).click();
  await assert.visible(add.getByTestId('fetched-at').getByText(/^Fetched example\/skills at [0-9a-f]{7}\. Nothing in the repo was run\.$/), 'fetched at a pinned commit; nothing ran', 20000);

  await step();
  assert.equal(await add.getByTestId('found-skill').count(), 3, 'three skills found');
  assert.ok(!(await found('write-a-prd').getByRole('checkbox').isChecked()), 'a repository of many: nothing starts ticked');
  await assert.visible(add.getByRole('button', { name: 'Pick a skill' }), 'the button asks you to pick');
  await found('write-a-prd').getByRole('checkbox').check();
  assert.ok(!(await found('tdd').getByRole('checkbox').isChecked()), 'tdd starts unticked');
  assert.ok(!(await found('grill-me').getByRole('checkbox').isChecked()), 'grill-me starts unticked');
  await assert.visible(found('grill-me').getByText(/You already have grill-me from example-org\/skills/), 'the clash says where yours came from');
  await shot('found');

  await step();
  await found('tdd').getByRole('button', { name: 'Compare' }).click();
  await assert.visible(found('tdd').getByText('+ Write the failing test first.'), 'Compare shows the difference');

  await step();
  await found('write-a-prd').getByRole('button', { name: 'Preview SKILL.md' }).click();
  await assert.visible(found('write-a-prd').getByLabel('SKILL.md of write-a-prd').getByTestId('frontmatter').getByText('Turn an idea into a PRD.'), 'a read-only SKILL.md preview, rendered: its description in the frontmatter card');
  await shot('preview');

  await step();
  await found('grill-me').getByRole('checkbox').check();
  await add.getByLabel('New name for grill-me').fill('grill-harder');

  await step();
  await add.getByTestId('add-plan').getByText('What it writes').click();
  await assert.visible(add.getByText(/Link ~\/\.claude\/skills\/write-a-prd → ~\/\.skiller\/sources\/write-a-prd/).first(), 'the plan names each destination');
  await assert.visible(add.getByText(/grill-harder/).first(), 'and the new name');
  await say('Each line is one file or link Skiller will write. Nothing is written yet.');
  await shot('plan');

  await step();
  await add.getByRole('button', { name: 'Install 2 skills' }).click();
  await assert.hidden(add, 'a clean install closes the sheet at once', 20000);
  const toast = page.getByRole('status', { name: 'Toast' });
  await assert.visible(toast.getByRole('button', { name: 'Undo' }), 'the toast says what was added, with Undo');
  await shot('result');

  await step();
  await assert.visible(detail.getByRole('heading', { name: /write-a-prd|grill-harder/ }), 'the new skill opens');
  await nav(page, 'Skills').click();
  const table = page.getByRole('table', { name: 'Skills' });
  await assert.visible(table.getByRole('row', { name: 'write-a-prd' }), 'write-a-prd is in Skills');
  await assert.visible(table.getByRole('row', { name: 'grill-harder' }), 'grill-harder is in Skills');
  await shot('installed');
});
