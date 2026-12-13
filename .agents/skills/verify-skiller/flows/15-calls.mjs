import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '15',
  title: 'See what a skill calls',
  who: 'A developer whose skills call each other: a router skill that hands work to other skills.',
  goal: 'See which skills a skill calls, which of those are not installed, and which skills call a given one.',
  preconditions: 'The sample home: bald-mode calls architect, deslop, tdd, principle-laziness-protocol and why, and two skills nobody has installed (ghost, unslop).',
  steps: [
    'On Skills, open bald-mode: the drawer opens on its Skill tab.',
    'Read the Calls line: the installed skills it calls first, then the ones not installed, marked (missing).',
    'Unfold History in Agents › Details.',
    'Open architect: it calls nothing, so it has no Calls line, and it says which skill calls it.',
  ],
  expected: [
    'bald-mode reads "Calls: architect, deslop, tdd, principle-laziness-protocol, why, ghost (missing), unslop (missing)".',
    'A skill that calls nothing has no Calls line; one that is called says "Called by …".',
  ],
  checks: [
    'Missing calls come after the installed ones and say (missing), not an error colour.',
    'A word in backticks that names no skill is not listed as a call.',
    'There is no map and no workflow graph: the Calls line is the whole view.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.locator(`tbody tr[data-skill="${name}"]`).first();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  const calls = detail.getByTestId('skill-calls');

  await step();
  await nav(page, 'Skills').click();
  await row('bald-mode').click();
  assert.equal((await detail.getByRole('tab').allTextContents()).join(', '), 'Skill, Test, Agents', 'the drawer has three tabs');
  await assert.visible(detail.getByRole('tab', { name: 'Skill', selected: true }), 'it opens on Skill');
  assert.equal(await page.getByRole('button', { name: /Map|Open map/ }).count(), 0, 'no Map anywhere');

  await step();
  await assert.visible(calls, 'bald-mode has a Calls line');
  await calls.scrollIntoViewIfNeeded();
  const said = (await calls.innerText()).trim();
  assert.equal(said, 'Calls: architect, deslop, tdd, principle-laziness-protocol, why, ghost (missing), unslop (missing)', 'the Calls line, word for word');
  const named = said.replace(/^Calls: /, '').split(', ');
  const firstMissing = named.findIndex((n) => / \(missing\)$/.test(n));
  assert.ok(firstMissing > named.indexOf('tdd') && named.slice(firstMissing).every((n) => / \(missing\)$/.test(n)), 'installed calls first, missing ones after', said);
  await say('ghost and unslop are called, but not installed on this Mac.');
  await shot('calls');

  await step();
  await detail.getByRole('tab', { name: 'Agents' }).click();
  await detail.getByTestId('agents-details').locator('summary').click();
  await assert.visible(detail.getByTestId('history-empty'), 'History is in Agents › Details: no changes yet');

  await step();
  await row('architect').click();
  await assert.visible(detail.getByRole('heading', { name: 'architect' }), 'architect opens');
  await assert.visible(detail.getByTestId('drawer-description').getByText(/boundary/), 'architect\'s own detail has loaded');
  await assert.hidden(calls, 'architect calls nothing: no Calls line');
  await assert.visible(detail.getByTestId('called-by').getByText(/^Called by .*bald-mode/), 'it says bald-mode calls it');
  await shot('called-by');
});
