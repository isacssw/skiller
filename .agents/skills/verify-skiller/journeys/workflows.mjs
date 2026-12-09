// The first workflow map: bald-mode's bug-fix playbook on the fixture home, followed into opening-a-pr and babysit.
// Picker, Map, List, Find, Focus, Fit, source lines, a MISSING reference, the empty score strip, then the same screen
// driven by keyboard only (Tab, arrows, Enter, Escape; no mouse) with the focus visible at every stop.
const BUG_FIX = 'doc:bald-mode/playbooks/bug-fix.md';
const OPENING = 'doc:bald-mode/playbooks/opening-a-pr.md';
const BABYSIT = 'doc:bald-mode/playbooks/babysit.md';

/** What has the keyboard focus, and whether the user can see it (an outline, or the map's own ring). */
const ACTIVE = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const svg = el instanceof SVGElement;
  return {
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute('role') ?? '',
    label: el.getAttribute('aria-label') ?? '',
    text: (el.textContent ?? '').trim().slice(0, 60),
    node: el.getAttribute('data-node'),
    row: el.getAttribute('data-row'),
    // The map draws a ring; a field draws a focus ring (box-shadow); everything else gets an outline.
    visible: svg ? !!el.querySelector('[data-focus-ring]')
      : getComputedStyle(el).outlineStyle !== 'none' || getComputedStyle(el).boxShadow !== 'none',
  };
};

import { openMap } from './nav.mjs';

export default async ({ page, assert, shot, eventually }) => {
  const node = (id) => page.locator(`[data-node="${id}"]`);
  const summary = page.getByTestId('workflow-summary');
  const nodePanel = page.getByRole('complementary', { name: 'Node detail' });
  const callPanel = page.getByRole('complementary', { name: 'Call detail' });
  const picker = page.getByRole('combobox', { name: 'Map' });

  // --- Picker: bald-mode's Map tab opens its whole map; its bug-fix playbook is one pick away.
  await openMap(page);
  await assert.visible(page.getByRole('heading', { name: 'bald-mode', level: 1 }), 'Open map opens bald-mode\'s map');
  const options = await picker.locator('option').allTextContents();
  assert.ok(options.includes('bug-fix · bald-mode') && options.includes('bald-mode'), 'the picker lists its playbooks and the whole map', options.slice(0, 4).join(' | '));
  assert.ok(!options.includes('orphan') && !options.includes('grill-me'), 'and no skill that calls nothing: a skill is not a workflow', options.join(' | '));
  await picker.selectOption('bald-mode/playbooks/bug-fix.md');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'bug-fix opens');
  await assert.visible(summary.getByText(/^6 skills · 1 doc/), 'the summary counts; the map itself shows the stages in order');
  assert.equal(await summary.getByText(/→/).count(), 0, 'no stage path repeated above the map');

  // --- Score strip: honest empty state; Deep check is the action (journeys/evals.mjs follows it).
  await assert.visible(page.getByTestId('score-empty').getByText('No deep check runs yet'), 'the score strip says there are no deep check runs yet');
  const draft = page.getByRole('button', { name: 'Deep check' });
  assert.ok(await draft.isEnabled(), 'Deep check is the action, enabled');

  // --- Map: stages left to right, called skills, the doc, and the missing unslop.
  for (const id of [BUG_FIX, OPENING, BABYSIT, 'skill:architect', 'skill:tdd', 'skill:why', 'skill:deslop', 'skill:bald-mode', 'doc:bald-mode/references/triage.md']) {
    await assert.visible(node(id), `node ${id} is on the map`);
  }
  const [b0, b1, b2, bs] = await Promise.all([BUG_FIX, OPENING, BABYSIT, 'skill:tdd'].map(async (id) => (await node(id).boundingBox()) ?? { x: 0, y: 0 }));
  assert.ok(b0.x < b1.x && b1.x === b2.x && b2.x < bs.x, 'entry, then the stages, then called skills, left to right', `${b0.x} < ${b1.x} = ${b2.x} < ${bs.x}`);
  assert.ok(b1.y < b2.y, 'the stages read top to bottom in the order they run: opening-a-pr above babysit', `${b1.y} < ${b2.y}`);
  for (const title of ['ENTRY', 'STAGES', 'CALLED SKILLS', 'DOCS']) await assert.visible(page.locator('svg text', { hasText: title }).first(), `column ${title}`);
  await assert.visible(node('skill:unslop').getByText('MISSING'), 'unslop, referenced but not on disk, is marked MISSING');
  await assert.visible(summary.getByText('· 1 missing'), 'the summary counts the missing reference');
  assert.equal(await node('doc:bald-mode/playbooks/feature.md').count(), 0, 'playbooks the chain never runs stay off the map');
  assert.equal(await nodePanel.count(), 0, 'nothing is selected on load: the map leads, with no detail drawer over it');
  await node(BUG_FIX).click();
  await assert.visible(nodePanel.getByRole('heading', { name: 'bug-fix' }), 'the entry\'s detail is one click away');
  // Layout: the last column isn't clipped by the pane, and a dimmed node hides the edges passing behind it.
  const fits = await page.evaluate(() => {
    const svg = document.querySelector('svg[aria-label^="Map of"]');
    const pane = svg?.parentElement?.getBoundingClientRect();
    const triage = document.querySelector('[data-node="doc:bald-mode/references/triage.md"]')?.getBoundingClientRect();
    return pane && triage ? { right: Math.round(triage.right), pane: Math.round(pane.right), scroll: (svg?.parentElement?.scrollWidth ?? 0) - (svg?.parentElement?.clientWidth ?? 0) } : null;
  });
  assert.ok(fits && fits.right <= fits.pane && fits.scroll <= 0, 'the triage doc, in the last column, fits in the pane with no sideways scroll', JSON.stringify(fits));
  assert.equal(await node(BABYSIT).getAttribute('data-dim'), 'true', 'babysit, not a neighbour of the entry, is dimmed');
  const backing = await node(BABYSIT).evaluate((g) => { const r = g.querySelector(':scope > rect'); return r ? { fill: r.getAttribute('fill'), opacity: getComputedStyle(r).opacity } : null; });
  assert.ok(backing?.fill === '#09090b' && backing.opacity === '1', 'and keeps an opaque black backing, so the edges behind it do not run over its label', JSON.stringify(backing));
  await shot('bug-fix-map');

  // --- Source lines: a node shows who calls it, with file:line and the line, from the files.
  await node(OPENING).click();
  await assert.visible(nodePanel.getByRole('heading', { name: 'opening-a-pr' }), 'clicking a stage selects it');
  await assert.visible(nodePanel.getByText('Called from · 1'), 'its callers are counted');
  await assert.visible(nodePanel.getByText('bald-mode/playbooks/bug-fix.md:10'), 'with the file and line that runs it');
  await assert.visible(nodePanel.getByText('Run Opening a PR (opening-a-pr.md).'), 'and the line itself');
  await node('skill:unslop').click();
  await assert.visible(nodePanel.getByText('Referenced, but not on disk.'), 'the missing node says so in the detail');
  await assert.visible(nodePanel.getByText('bald-mode/playbooks/opening-a-pr.md:5'), 'with the line that names it');
  await shot('missing-unslop');

  // --- An edge: clicked on the map, then from the detail.
  const edge = `${OPENING}>${BABYSIT}`;
  // Select babysit first so its edges draw on top, then click a point on the drawn edge that hit-tests to this edge
  // and no other, so the click is the user's click.
  await node(BABYSIT).click();
  const point = await page.locator(`[data-edge="${edge}"] path`).nth(1).evaluate((p, key) => {
    const m = p.getScreenCTM();
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
      const at = p.getPointAtLength(p.getTotalLength() * t);
      const x = at.x * m.a + at.y * m.c + m.e;
      const y = at.x * m.b + at.y * m.d + m.f;
      if (document.elementFromPoint(x, y)?.closest('[data-edge]')?.getAttribute('data-edge') === key) return { x, y };
    }
    return null;
  }, edge);
  assert.ok(point, 'the opening-a-pr → babysit edge can be clicked on the map');
  if (point) await page.mouse.click(point.x, point.y);
  await assert.visible(callPanel.getByRole('heading', { name: 'opening-a-pr → babysit' }), 'clicking an edge selects that call');
  await assert.visible(callPanel.getByText(/^When and how · \d/), 'with each line that makes the call');
  await assert.visible(callPanel.getByText('PR status → the Babysit playbook.'), '"the Babysit playbook" is a call');
  await assert.visible(callPanel.getByText('bald-mode/playbooks/opening-a-pr.md:8'), 'and so is babysit.md, on the next line');
  await shot('edge-selected');
  await callPanel.getByRole('button', { name: 'opening-a-pr' }).click();
  await nodePanel.getByRole('button', { name: 'The call bug-fix → opening-a-pr' }).click();
  await assert.visible(callPanel.getByRole('heading', { name: 'bug-fix → opening-a-pr' }), 'a call is reachable from the node detail too');

  // --- Find.
  await page.getByRole('button', { name: 'Find' }).click();
  await page.getByLabel('Find in map').fill('slop');
  await assert.visible(page.getByTestId('find-count').getByText('2 found'), 'Find counts deslop and unslop');
  assert.equal(await node('skill:tdd').getAttribute('data-dim'), 'true', 'and dims what does not match');
  await shot('find-slop');
  await page.getByLabel('Find in map').press('Enter');
  await assert.visible(nodePanel.getByRole('heading', { name: 'deslop' }), 'Enter selects the first match');
  await page.getByLabel('Find in map').press('Escape');
  await assert.hidden(page.getByLabel('Find in map'), 'Escape closes Find');

  // --- Focus: one hop around opening-a-pr.
  await node(OPENING).click();
  await page.getByRole('button', { name: 'Focus' }).click();
  await assert.visible(page.getByTestId('focus-note').getByText('One hop around opening-a-pr'), 'Focus names its node');
  assert.equal(await node('skill:architect').count(), 0, 'two hops away (architect) is hidden');
  for (const id of [BUG_FIX, BABYSIT, 'skill:deslop', 'skill:unslop']) await assert.visible(node(id), `one hop: ${id} stays`);
  await shot('focus-opening-a-pr');
  await page.getByRole('button', { name: 'Focus' }).click();
  await assert.visible(node('skill:architect'), 'Focus off shows everything again');

  // --- Fit.
  await page.getByRole('button', { name: 'Fit' }).click();
  assert.equal(await page.locator('svg[aria-label^="Map of the bug-fix"]').getAttribute('width'), '100%', 'Fit scales the map to the window');
  await shot('fit');
  await page.getByRole('button', { name: 'Fit' }).click();

  // --- List twin: Entry → playbooks → skills → docs.
  await page.getByRole('radio', { name: 'List' }).click();
  const list = page.getByRole('group', { name: /List of the bug-fix workflow/ });
  const sections = await list.getByRole('region').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  assert.equal(sections.join(' → '), 'Entry → Playbooks, in order → Called skills → Docs', 'the List reads Entry → playbooks → skills → docs');
  const stages = await list.getByRole('region', { name: 'Playbooks, in order' }).locator('[data-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-row')));
  assert.equal(stages.join(' '), `${OPENING} ${BABYSIT}`, 'playbooks listed in the order they run');
  await assert.visible(list.locator('[data-row="skill:unslop"]').getByText('MISSING'), 'MISSING shows in the List too');
  await list.locator('[data-row="skill:tdd"]').click();
  await assert.visible(nodePanel.getByText('bald-mode/playbooks/bug-fix.md:9'), 'a List row shows the same source lines');
  await shot('list');
  await page.getByRole('radio', { name: 'Map' }).click();

  // --- The whole router map from slice 1 is still one pick away.
  await picker.selectOption('bald-mode');
  await assert.visible(summary.getByText(/\d+ skills · \d+ docs · \d+ calls/), 'the whole bald-mode map still opens');
  await shot('router-map');

  // --- Keyboard only from here: no mouse. Reload to start on Skills.
  await page.reload();
  await assert.visible(page.getByTestId('skills-strip'), 'reloaded on Skills');
  const active = () => page.evaluate(ACTIVE);
  const seen = [];
  const invisible = [];
  /** Presses Tab until `want` matches what has focus, recording every stop and whether its focus is visible. */
  const tabTo = async (want, max = 40) => {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press('Tab');
      const a = await eventually(async () => { const x = await active(); return x && (x.visible || x.tag !== 'g') ? x : null; }, { timeout: 1000, every: 50 }) ?? await active();
      if (!a) continue;
      seen.push(a);
      if (!a.visible) invisible.push(`${a.tag} ${a.label || a.text}`);
      if (want(a)) return a;
    }
    return null;
  };
  // ⌘K to bald-mode, its Map tab by the arrow keys, Open map, then the picker to bug-fix.
  await page.keyboard.press('Meta+k');
  await page.keyboard.type('bald-mode');
  await page.keyboard.press('Enter');
  await assert.visible(page.getByRole('complementary', { name: 'Skill detail' }).getByRole('heading', { name: 'bald-mode' }), '⌘K and Enter open bald-mode');
  const tabs = await tabTo((a) => a.role === 'tab');
  assert.ok(tabs, 'Tab reaches the skill\'s tabs');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await assert.visible(page.getByRole('tab', { name: 'Map', selected: true }), 'the arrow keys pick Map');
  const open = await tabTo((a) => a.text === 'Open map');
  assert.ok(open, 'Tab reaches Open map');
  await page.keyboard.press('Enter');
  await assert.visible(page.getByRole('heading', { name: 'bald-mode', level: 1 }), 'Enter opens the map');
  const pick = await tabTo((a) => a.tag === 'select' && a.label === 'Map');
  assert.ok(pick, 'Tab reaches the Map picker');
  await picker.selectOption('bald-mode/playbooks/bug-fix.md');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'and it picks bug-fix');

  const first = await tabTo((a) => a.node !== null);
  assert.equal(first?.node, BUG_FIX, 'Tab lands on the map at the entry');
  for (const [name, test] of [
    ['Deep check', (a) => a.text === 'Deep check'],
    ['Map', (a) => a.role === 'radio' && a.text === 'Map'],
    ['Find', (a) => a.text === 'Find'],
    ['Focus', (a) => a.text === 'Focus'],
    ['Fit', (a) => a.text === 'Fit'],
  ]) assert.ok(seen.some(test), `Tab reaches ${name}`);
  await shot('keyboard-map-focus');

  /** Presses a key and returns the node or row that has focus once it moved (or the same one after 1.5 s). */
  const press = async (key) => {
    const where = async () => { const a = await active(); return a?.node ?? a?.row ?? null; };
    const was = await where();
    await page.keyboard.press(key);
    return (await eventually(async () => { const now = await where(); return now !== was ? now : null; }, { timeout: 1500, every: 50 })) ?? was;
  };
  assert.equal(await press('ArrowRight'), OPENING, 'ArrowRight moves from the entry to the first stage, opening-a-pr');
  assert.equal(await press('ArrowDown'), BABYSIT, 'ArrowDown moves to the next stage, babysit');
  const skill = await press('ArrowRight');
  assert.ok(skill?.startsWith('skill:'), 'ArrowRight moves on to a called skill', skill);
  const above = await press('ArrowUp');
  assert.ok(above?.startsWith('skill:') && above !== skill, 'ArrowUp walks the skills column', above);
  const back = await press('ArrowLeft');
  assert.ok(back === OPENING || back === BABYSIT, 'ArrowLeft goes back to a stage', back);
  if (back === OPENING) await press('ArrowDown');
  const ring = await active();
  assert.ok(ring?.visible, 'the focused map node shows its focus ring');
  await page.keyboard.press('Enter');
  await assert.visible(nodePanel.getByRole('heading', { name: 'babysit' }), 'Enter selects babysit');
  await assert.visible(nodePanel.getByText('bald-mode/playbooks/opening-a-pr.md:7'), 'its detail shows the line that hands off to it');
  await shot('keyboard-enter-babysit');
  await page.keyboard.press('Escape');
  await assert.hidden(nodePanel, 'Escape clears the selection');

  // Find by keyboard: ⌘F, type, Enter, Escape.
  await page.keyboard.press('Meta+f');
  await assert.visible(page.getByLabel('Find in map'), '⌘F opens Find');
  await page.keyboard.type('tdd');
  await page.keyboard.press('Enter');
  await assert.visible(nodePanel.getByRole('heading', { name: 'tdd' }), 'Enter in Find selects tdd');
  await page.keyboard.press('Escape');
  await assert.hidden(page.getByLabel('Find in map'), 'Escape closes Find');

  // Focus and the List by keyboard.
  await page.keyboard.press('Shift+Tab');
  const focusButton = await tabTo((a) => a.text === 'Focus');
  assert.ok(focusButton, 'Tab reaches Focus');
  await page.keyboard.press('Enter');
  assert.equal(await node('skill:deslop').count(), 0, 'Focus on tdd by keyboard hides what is not one hop away');
  await page.keyboard.press('Enter');
  await assert.visible(node('skill:deslop'), 'Enter again turns Focus off');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+Tab');
  // Map and List are one Tab stop (a radio group): the arrow keys move the choice.
  const mapRadio = await tabTo((a) => a.role === 'radio' && a.text === 'Map');
  assert.ok(mapRadio, 'Tab reaches the Map / List switch');
  await page.keyboard.press('ArrowRight');
  await assert.visible(page.getByRole('group', { name: /List of the bug-fix workflow/ }), 'ArrowRight shows the List');
  const row = await tabTo((a) => a.row !== null);
  assert.ok(row, 'Tab lands on a List row', row?.row);
  assert.ok(row?.visible, 'the focused row shows its outline');
  const next = await press('ArrowDown');
  assert.ok(next && next !== row?.row, 'ArrowDown moves to the next row', next);
  await page.keyboard.press('Enter');
  await assert.visible(nodePanel, 'Enter selects the row');
  await shot('keyboard-list');
  await page.keyboard.press('Escape');
  await assert.hidden(nodePanel, 'Escape clears it');

  assert.equal(invisible.length, 0, 'every Tab stop showed a visible focus', invisible.join(', '));
};
