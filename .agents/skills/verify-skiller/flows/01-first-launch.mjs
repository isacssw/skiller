import fs from 'node:fs';
import path from 'node:path';
import { emptyHome } from './demo-home.mjs';
import { exactly, flow, nav } from './lib.mjs';

export const useCase = {
  id: '01',
  title: 'First launch on a Mac with no skills',
  who: 'A developer who has just installed Skiller and has no agent skills yet.',
  goal: 'Understand what Skiller looked at, see honest empty states, and see a first skill appear after installing one.',
  preconditions: 'An empty home folder: no ~/.claude, ~/.agents, ~/.codex, ~/.cursor or ~/.gemini skills folders.',
  steps: [
    'Open Skiller for the first time.',
    'Read "What Skiller looked at" on the Overview.',
    'Open Skills: the list is empty and says so.',
    'Open Workflows: nothing to start a workflow from.',
    'Open Evals: no eval suites yet.',
    'Open the Inbox: nothing to act on.',
    'Install a skill in Claude Code\'s folder (~/.claude/skills), then click Rescan in the sidebar.',
    'Back on the Overview, the new skill is counted.',
  ],
  expected: [
    'The Overview says "No skills found on this Mac yet." and lists how many agent folders it checked, with none existing.',
    'Every screen has a plain empty state; nothing looks broken and no health score shows as 0%.',
    'After Rescan, the Overview counts 1 skill of yours.',
  ],
  checks: [
    'The first screen is the Overview, with the sidebar marking it.',
    'The empty states are plain words, with no error colours.',
    'Rescan updates the "last scanned" time in the sidebar and finds the new skill without a restart.',
    'No real user name, folder or machine name is shown (the home is a sandbox).',
  ],
};

export const seed = ({ home }) => emptyHome(home);

export default flow(useCase, async ({ page, assert, shot, step, say, run }) => {
  const summary = page.getByTestId('overview-summary');

  await step();
  await assert.visible(summary.filter({ hasText: exactly('No skills found on this Mac yet.') }), 'the Overview says no skills were found', 30000);
  await assert.visible(nav(page, 'Overview').and(page.locator('[aria-current="page"]')), 'the sidebar marks Overview');
  await shot('overview-empty');

  await step();
  const first = page.getByTestId('first-launch');
  await assert.visible(first.getByText(/agent skill folders under .*None of them exist yet/), 'it says which folders it checked and that none exist');
  assert.ok(!/later version/.test(await first.innerText()), 'it promises no feature that is already there (Team › Connect works)');
  assert.equal(await page.getByRole('button', { name: 'Add skill' }).count(), 1, 'one Add skill button: the header\'s, primary while it is the next step');
  await say('Skiller only reads these folders: nothing on the Mac changes by opening it.');
  await shot('what-skiller-looked-at');

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(page.getByTestId('skills-empty'), 'Skills: an empty state');
  await shot('skills-empty');

  await step();
  await nav(page, 'Workflows').click();
  await assert.visible(page.getByTestId('workflows-none').getByText('No skills to start a workflow from.'), 'Workflows: nothing to start from');

  await step();
  await nav(page, 'Evals').click();
  await assert.visible(page.getByTestId('evals-summary').filter({ hasText: exactly('No eval suites yet.') }), 'Evals: no suites yet');

  await step();
  await nav(page, 'Inbox').click();
  await assert.visible(page.getByTestId('inbox-summary').filter({ hasText: exactly('Nothing to act on') }), 'Inbox: nothing to act on');
  await shot('inbox-empty');

  await step('Done outside Skiller, as any installer would: a SKILL.md in ~/.claude/skills/code-review/');
  const home = path.join(run.dir, 'home');
  const dir = path.join(home, '.claude/skills/code-review');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: code-review\ndescription: "Review a pull request for correctness, tests and naming."\n---\n\n# code-review\n\n1. Read the diff.\n2. Check the tests cover the change.\n3. Leave one comment per issue.\n');
  const before = await page.getByTestId('scanned-at').innerText().catch(() => '');
  await nav(page, 'Overview').click();
  await page.getByRole('button', { name: 'Rescan' }).click();

  await step();
  await assert.visible(summary.getByText(/^1 skill of yours/), 'after Rescan the Overview counts 1 skill of yours', 30000);
  const after = await page.getByTestId('scanned-at').innerText().catch(() => '');
  assert.ok(after.length > 0, `the sidebar shows when it last scanned ("${after}")`, before ? `before: "${before}"` : undefined);
  await shot('first-skill-found');
});
