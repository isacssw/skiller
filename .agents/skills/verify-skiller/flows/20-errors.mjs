import fs from 'node:fs';
import path from 'node:path';
import { fixture, reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';
import { openCheck } from '../journeys/nav.mjs';

// One line of an error, short enough for the caption band.
const clip = (text) => { const line = text.split('\n')[0]; return line.length > 110 ? `${line.slice(0, 110)}…` : line; };

export const useCase = {
  id: '20',
  title: 'When things go wrong: unreachable repo, a failed install, an agent that is not installed',
  who: 'A developer hitting the common errors.',
  goal: 'See that each error says what happened and what to do, and that a partial failure can be retried.',
  preconditions: 'The sample home, with no network. github.com/example/skills is served from a local mirror; github.com/example/missing is not reachable.',
  steps: [
    'In Skills, click + Add skill, paste github.com/example/missing and click Fetch.',
    'Fetch github.com/example/skills instead and pick write-a-prd for Claude Code and Codex only.',
    'With Codex\'s skills folder made read-only outside Skiller, click Install: Codex fails, Claude Code succeeds.',
    'Make the folder writable again and click Retry failed: the sheet closes into a toast.',
    'In Settings › Agent, pick Codex (not installed) and Save.',
    'Open architect\'s Test tab: Test it is off and says what is missing, with Agent settings beside it.',
    'Set the agent back to Scripted agent in Settings.',
  ],
  expected: [
    'An unreachable repository gives a plain error in the dialog; nothing is written.',
    'A failed target shows the reason (permission denied); the others still install; Retry failed retries only what failed.',
    'Testing with an agent that is not installed says the agent is missing before anything runs, instead of spinning.',
  ],
  checks: [
    'Errors use the accent colour sparingly and say what to do next.',
    'No error leaves a half-installed skill: each target is done, failed or skipped.',
  ],
};

export const seed = ({ home }) => {
  reseedDemo(home);
  const repo = path.join(home, 'remote/skills');
  fixture.makeSkillRepo(repo);
  fixture.mirrorRepo(home, 'https://github.com/example/skills', repo);
};

export default flow(useCase, async ({ page, assert, shot, step, say, run }) => {
  const add = page.getByRole('dialog', { name: 'Add skill' });
  const found = (name) => add.locator(`[data-testid="found-skill"][data-name="${name}"]`);
  const codexDir = path.join(run.dir, 'home/.codex/skills');
  const card = page.getByRole('region', { name: 'Built-in agent' });

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(page.getByTestId('skill-summary'), 'Skills is ready', 30000);
  await page.getByRole('button', { name: 'Add skill' }).first().click();
  await add.getByLabel('Repository URL').fill('github.com/example/missing');
  await add.getByRole('button', { name: 'Fetch' }).click();
  const err = add.getByRole('alert').first();
  await assert.visible(err, 'Fetch fails with an error in the dialog', 60000);
  const message = (await err.innerText().catch(() => '')).trim();
  assert.ok(/^Couldn't reach github\.com\. Check your connection and try again\.$/.test(message), `the error is a plain sentence, not git's output: "${message}"`);
  await say(`The dialog says: ${clip(message)}`);
  await shot('fetch-error');

  await step();
  await add.getByLabel('Repository URL').fill('github.com/example/skills');
  await add.getByRole('button', { name: 'Fetch' }).click();
  await assert.visible(found('write-a-prd'), 'write-a-prd found', 20000);
  await found('write-a-prd').getByRole('checkbox').check();
  const targets = add.getByRole('group', { name: 'Install for' });
  for (const sw of await targets.getByRole('switch').all()) {
    const on = (await sw.getAttribute('aria-checked')) === 'true';
    const want = /^(Claude Code|Codex)\b/.test(((await sw.textContent()) ?? '').trim());
    if (on !== want) await sw.click();
  }
  await add.getByTestId('add-plan').getByText('What it writes').click();
  await assert.visible(add.getByText(/Link ~\/\.codex\/skills\/write-a-prd/).first(), 'the plan links Codex directly');

  await step('Done outside Skiller: chmod 555 ~/.codex/skills');
  fs.chmodSync(codexDir, 0o555);
  await add.getByRole('button', { name: 'Install 1 skill' }).click();
  await assert.visible(add.locator('[data-target="Codex"][data-status="failed"]'), 'Codex fails', 20000);
  await assert.visible(add.locator('[data-target="Claude Code"][data-status="done"]'), 'Claude Code still installs');
  await assert.visible(add.getByTestId('op-error').getByText(/permission denied|EACCES/i).first(), 'the error says why');
  await shot('partial-failure');

  await step('Done outside Skiller: chmod 755 ~/.codex/skills');
  fs.chmodSync(codexDir, 0o755);
  await add.getByRole('button', { name: 'Retry failed' }).click();
  await assert.hidden(add, 'Retry failed runs cleanly: the sheet closes at once', 20000);
  await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');
  assert.ok(fs.lstatSync(path.join(codexDir, 'write-a-prd')).isSymbolicLink(), 'the Codex link is on disk');
  await shot('retried');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Agent' }).click();
  await card.getByLabel('Agent', { exact: true }).selectOption('codex');
  await card.getByRole('button', { name: 'Save' }).click();
  await assert.visible(card.getByRole('status').getByText(/Saved/), 'saved');

  await step();
  const check = (await openCheck(page, 'architect')).getByTestId('check');
  const alert = check.getByTestId('check-blocked').first();
  await assert.visible(alert, 'the Test tab says the agent can\'t start', 30000);
  assert.ok(await check.getByTestId('check-run').isDisabled(), 'Test it is off');
  await assert.visible(alert.getByRole('button', { name: 'Agent settings' }), 'with Agent settings beside the reason');
  const why = (await alert.innerText().catch(() => '')).trim();
  assert.ok(/Codex|install|can't find|missing/i.test(why), `it names the problem: "${why.split('\n')[0]}"`);
  await say(`It says: ${clip(why)}`);
  await shot('agent-missing');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Agent' }).click();
  await card.getByLabel('Agent', { exact: true }).selectOption('fake');
  await card.getByRole('button', { name: 'Save' }).click();
  await assert.visible(card.getByRole('region', { name: 'Drafts and runs tests' }), 'saved: one agent drafts and runs tests again');
  assert.equal(await card.getByLabel('Agent', { exact: true }).evaluate((s) => s.selectedOptions[0]?.textContent ?? ''), 'Scripted agent', 'back on the Scripted agent');
  await say('Each error said what to do. Nothing was left half-installed.');
});
