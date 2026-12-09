import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';
import { back, openMap } from '../journeys/nav.mjs';

const BUG_FIX = 'doc:bald-mode/playbooks/bug-fix.md';
const OPENING = 'doc:bald-mode/playbooks/opening-a-pr.md';
const BABYSIT = 'doc:bald-mode/playbooks/babysit.md';

export const useCase = {
  id: '15',
  title: 'Explore a workflow map',
  who: 'A developer whose skills call each other: a router skill runs playbooks, which call other skills.',
  goal: 'See the whole chain a playbook runs, and exactly where and how each step is called.',
  preconditions: 'The sample home: the bald-mode router skill with its bug-fix playbook, which runs opening-a-pr, which hands off to babysit. One referenced skill, unslop, is not on disk.',
  steps: [
    'On Skills, open bald-mode, its Map tab, then Open map: its whole map.',
    'Pick bug-fix in the Map picker: its stages in order and the skills it calls.',
    'Click the opening-a-pr stage: its detail shows the file and line that run it.',
    'Click unslop, marked MISSING.',
    'Click the arrow from opening-a-pr to babysit: every line that makes that call.',
    'Click Find, type "slop" and press Enter.',
    'Select opening-a-pr and click Focus: only one hop around it stays.',
    'Click Fit, then switch to List.',
    'Click back to return to Skills.',
  ],
  expected: [
    'The map reads left to right: Entry, Stages (in the order they run), Called skills, Docs.',
    'Every node and arrow shows its source line as file:line with the line itself.',
    'A reference to a file that is not on disk stays on the map, marked MISSING.',
    'Find counts matches and dims the rest; Focus hides what is more than one hop away; List shows the same nodes as text.',
  ],
  checks: [
    'Nothing is selected when the map opens.',
    'Escape closes Find; clicking Focus again shows everything.',
    'The picker lists bald-mode\'s playbooks and its whole map.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, raw, assert, shot, step, say }) => {
  const node = (id) => page.locator(`[data-node="${id}"]`);
  const summary = page.getByTestId('workflow-summary');
  const nodePanel = page.getByRole('complementary', { name: 'Node detail' });
  const callPanel = page.getByRole('complementary', { name: 'Call detail' });

  await step();
  await openMap(page);
  await assert.visible(page.getByRole('heading', { name: 'bald-mode', level: 1 }), 'bald-mode\'s whole map opens', 30000);
  await assert.visible(summary.getByText(/\d+ skills · \d+ docs? · \d+ calls/), 'the summary counts skills, docs and calls');
  await shot('router-map');

  await step();
  await page.getByRole('combobox', { name: 'Map' }).selectOption('bald-mode/playbooks/bug-fix.md');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'bug-fix opens');
  await assert.visible(summary.getByText(/^6 skills · 1 doc/), 'the summary counts what the map shows');
  for (const id of ['doc:bald-mode/playbooks/opening-a-pr.md', 'doc:bald-mode/playbooks/babysit.md']) await assert.visible(page.locator(`[data-node="${id}"]`), `the stage ${id.split('/').pop()} is on the map`);
  for (const title of ['ENTRY', 'STAGES', 'CALLED SKILLS', 'DOCS']) await assert.visible(page.locator('svg text', { hasText: title }).first(), `column ${title}`);
  await shot('map');

  await step();
  await node(OPENING).click();
  await assert.visible(nodePanel.getByText('bald-mode/playbooks/bug-fix.md:10'), 'the file and line that run it');
  await assert.visible(nodePanel.getByText('Run Opening a PR (opening-a-pr.md).'), 'and the line itself');
  await shot('stage-detail');

  await step();
  await node('skill:unslop').click();
  await assert.visible(nodePanel.getByText('Referenced, but not on disk.'), 'unslop: referenced, but not on disk');
  await shot('missing');

  await step();
  const edge = `${OPENING}>${BABYSIT}`;
  await node(BABYSIT).click();
  const point = await raw().locator(`[data-edge="${edge}"] path`).nth(1).evaluate((p, key) => {
    const m = p.getScreenCTM();
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      const at = p.getPointAtLength(p.getTotalLength() * t);
      const x = at.x * m.a + at.y * m.c + m.e;
      const y = at.x * m.b + at.y * m.d + m.f;
      if (document.elementFromPoint(x, y)?.closest('[data-edge]')?.getAttribute('data-edge') === key) return { x, y };
    }
    return null;
  }, edge);
  assert.ok(point, 'the arrow can be clicked');
  if (point) await raw().mouse.click(point.x, point.y);
  await assert.visible(callPanel.getByRole('heading', { name: 'opening-a-pr → babysit' }), 'the call opens');
  await assert.visible(callPanel.getByText('PR status → the Babysit playbook.'), 'with the line that makes it');
  await shot('call');

  await step();
  await page.getByRole('button', { name: 'Find' }).click();
  await page.getByLabel('Find in map').fill('slop');
  await assert.visible(page.getByTestId('find-count').getByText('2 found'), 'Find: 2 found (deslop, unslop)');
  await shot('find');
  await page.getByLabel('Find in map').press('Enter');
  await assert.visible(nodePanel.getByRole('heading', { name: 'deslop' }), 'Enter selects the first');
  await page.getByLabel('Find in map').press('Escape');

  await step();
  await node(OPENING).click();
  await page.getByRole('button', { name: 'Focus' }).click();
  await assert.visible(page.getByTestId('focus-note').getByText('One hop around opening-a-pr'), 'Focus: one hop around opening-a-pr');
  assert.equal(await node('skill:architect').count(), 0, 'architect, two hops away, is hidden');
  await shot('focus');
  await page.getByRole('button', { name: 'Focus' }).click();

  await step();
  await page.getByRole('button', { name: 'Fit' }).click();
  await page.getByRole('radio', { name: 'List' }).click();
  const list = page.getByRole('group', { name: /List of the bug-fix workflow/ });
  await assert.visible(list.locator('[data-row="skill:unslop"]').getByText('MISSING'), 'the List shows MISSING too');
  await shot('list');
  await page.getByRole('radio', { name: 'Map' }).click();

  await step();
  await back(page);
  await assert.visible(page.getByTestId('skills-strip'), 'back on Skills');
  await say('bug-fix runs opening-a-pr, then babysit. unslop is missing.');
});
