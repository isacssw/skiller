// Building a workflow from your own skills on the fixture home: New workflow (an everyday button beside Draft eval,
// the one bone button while the workflow has no eval), the builder's checks, entry and steps picked from your skills, reorder, Save; the map shows the entry and
// steps with each step's when and how; Edit; Delete with Undo; Draft eval on it. Keyboard only for the builder.
export default async ({ page, assert, shot, eventually }) => {
  const builder = page.getByRole('dialog', { name: 'New workflow' });
  const picker = page.getByRole('combobox', { name: 'Workflow' });
  const node = (id) => page.locator(`[data-node="${id}"]`);

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows' }).click();
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'with no workflow of your own, bug-fix from the files opens first');
  const group = await picker.evaluate((sel) => sel.selectedOptions[0]?.parentElement?.getAttribute('label') ?? '');
  assert.equal(group, 'Playbooks · from files', 'the picker says it comes from files, once, in its group');
  const tones = await page.locator('header button').evaluateAll((bs) => bs.map((b) => `${b.textContent?.trim()}:${getComputedStyle(b).backgroundColor}`));
  const bone = tones.filter((t) => t.endsWith('rgb(236, 236, 239)')).map((t) => t.split(':')[0]);
  assert.equal(JSON.stringify(bone), '["Draft eval"]', 'with no eval yet, Draft eval is the one bone button, even before you build a workflow', tones.join(' | '));

  // --- The builder, by keyboard: Save on an empty draft says what is missing.
  await page.getByRole('button', { name: 'New workflow' }).click();
  await assert.visible(builder, 'New workflow opens the builder');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('placeholder')), 'Ship a feature', 'focus starts in the title');
  await page.keyboard.press('Enter');
  await assert.visible(builder.getByText('Give it a title.'), 'Save on an empty draft: the title is asked for');
  await assert.visible(builder.getByText('Pick the skill that starts it.'), 'and the entry');
  await page.keyboard.type('Ship a feature');
  await page.keyboard.press('Tab');
  await page.keyboard.type('architect');
  await builder.getByLabel('Step 1 skill', { exact: true }).fill('deslop');
  await builder.getByLabel('Step 1: when the entry calls it', { exact: true }).fill('before the PR');
  await builder.getByLabel('Step 1: how it is called', { exact: true }).fill('on the diff');
  await builder.getByRole('button', { name: 'Add step' }).click();
  // The builder moves focus on the next frame: wait for it (up to 2 s), then check where it landed.
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Step 2 skill', null, { timeout: 2000 }).catch(() => {});
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Step 2 skill', 'Add step puts focus in the new step');
  await page.keyboard.type('deslop');
  await builder.getByRole('button', { name: 'Create workflow' }).click();
  await assert.visible(builder.getByText('deslop is already a step.'), 'a skill twice is flagged on the second step');
  await builder.getByLabel('Step 2 skill', { exact: true }).fill('figma-use');
  await builder.getByRole('button', { name: 'Create workflow' }).click();
  await assert.visible(builder.getByText('figma-use is not one of your skills.'), 'a built-in skill is not one of yours');
  await builder.getByLabel('Step 2 skill', { exact: true }).fill('tdd');
  await builder.getByLabel('Step 2: when the entry calls it', { exact: true }).fill('once the change is shaped');
  await builder.getByLabel('Step 2: how it is called', { exact: true }).fill('with the acceptance criteria');
  await builder.getByRole('button', { name: 'Move step 2 up' }).click();
  assert.equal(await builder.getByLabel('Step 1 skill', { exact: true }).inputValue(), 'tdd', 'Move up puts tdd first');
  for (const label of ['When it runs', 'How, with what']) await assert.visible(builder.getByText(label, { exact: true }).first(), `each step's ${label} field has a visible label`);
  assert.equal(await builder.getByTestId('builder-title').innerText(), 'Ship a feature', 'the sticky header shows the workflow\'s title');
  // Compact steps: the skill on the step's own row, when and how side by side.
  const rows = await builder.getByRole('listitem', { name: 'Step 1' }).evaluate((li) => {
    const top = (sel) => li.querySelector(sel)?.getBoundingClientRect().top ?? -1;
    return { step: top('span'), skill: top('[aria-label="Step 1 skill"]'), when: top('[aria-label="Step 1: when the entry calls it"]'), how: top('[aria-label="Step 1: how it is called"]') };
  });
  assert.ok(Math.abs(rows.when - rows.how) < 2 && rows.when > rows.skill, 'when and how sit side by side under the skill', JSON.stringify(rows));
  // The title and Create workflow stay in view with the steps scrolled to the end (the dialog itself scrolls).
  const inView = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return 'no dialog';
    d.scrollTop = d.scrollHeight;
    const box = d.getBoundingClientRect();
    const h = d.querySelector('h2')?.getBoundingClientRect();
    const b = [...d.querySelectorAll('button')].find((x) => x.textContent === 'Create workflow')?.getBoundingClientRect();
    const add = [...d.querySelectorAll('button')].find((x) => x.textContent === '+ Add step')?.getBoundingClientRect();
    // Compact steps may all fit: then there is nothing to scroll.
    return (d.scrollTop > 0 || d.scrollHeight <= d.clientHeight) && h && b && add && h.top >= box.top - 1 && b.bottom <= box.bottom + 1 && add.bottom <= box.bottom + 1 ? 'yes' : `scrollTop ${d.scrollTop}, title ${h?.top}, button ${b?.bottom}, add ${add?.bottom}, dialog ${box.top}..${box.bottom}`;
  });
  assert.equal(inView, 'yes', 'scrolled to the last step, the builder title, + Add step and Create workflow stay in view');
  assert.equal(await builder.getByLabel('Step 1 skill', { exact: true }).getAttribute('placeholder'), `Skill: search your ${await page.evaluate(() => document.querySelectorAll('#your-skills option').length)} skills`, 'a skill field says it searches your skills');
  await shot('builder-filled');
  await builder.getByLabel('Step 1 skill', { exact: true }).focus();
  await page.keyboard.press('Enter');
  await assert.hidden(builder, 'Enter saves and closes the builder');

  // --- Its map: the entry, then the steps in order, each edge saying when and how.
  await assert.visible(page.getByRole('heading', { name: 'Ship a feature', level: 1 }), 'the new workflow opens');
  assert.equal((await page.getByTestId('workflow-summary').innerText()).trim(), '', 'no line restating the map: its entry and steps are right below');
  await assert.visible(page.locator('svg text', { hasText: 'Entry' }).first(), 'the map names the entry');
  assert.equal(await picker.inputValue(), 'built:ship-a-feature', 'the picker shows it');
  const first = (await picker.locator('option').allTextContents())[0];
  assert.equal(first, 'Ship a feature', 'yours are listed first, by name');
  assert.equal(await picker.locator('optgroup').first().getAttribute('label'), 'Yours', 'under Yours, said once, not beside the picker again');
  assert.equal(await page.getByTestId('workflow-source').count(), 0, 'no "yours" tag beside the picker');
  for (const id of ['skill:architect', 'skill:tdd', 'skill:deslop']) await assert.visible(node(id), `the map shows ${id}`);
  for (const arrow of ['skill:architect>skill:tdd', 'skill:tdd>skill:deslop']) await assert.visible(page.locator(`[data-step-arrow="${arrow}"]`), `the steps read in order: ${arrow}`);
  const xs = await Promise.all(['skill:architect', 'skill:tdd', 'skill:deslop'].map((id) => node(id).evaluate((n) => n.getBoundingClientRect().x)));
  assert.ok(xs[0] < xs[1] && xs[1] < xs[2], 'entry, step 1, step 2, left to right', xs.join(' < '));
  await node('skill:tdd').click();
  const panel = page.getByRole('complementary', { name: 'Node detail' });
  await assert.visible(panel.getByText('Step 1 · skill'), 'tdd is step 1');
  await assert.visible(panel.getByText(/When: once the change is shaped/), 'its edge says when');
  await assert.visible(panel.getByText(/How: with the acceptance criteria/), 'and how');
  await assert.visible(panel.getByRole('button', { name: 'Open skill' }), 'a selected skill offers Open skill');
  await shot('built-map');
  await page.keyboard.press('Escape');

  // --- Edit keeps the workflow; the change shows.
  // Edit and Delete wait behind More, so the toolbar is one row.
  await page.getByRole('toolbar', { name: 'Workflow controls' }).locator('summary', { hasText: 'More' }).click();
  await page.getByRole('button', { name: 'Edit workflow', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Ship a feature' });
  await assert.visible(editor, 'Edit opens the builder on it');
  assert.equal(await editor.getByLabel('Step 2 skill', { exact: true }).inputValue(), 'deslop', 'with its steps');
  await editor.getByRole('button', { name: 'Remove step 2' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await assert.hidden(editor, 'Save closes it');
  await assert.visible(page.locator('svg text', { hasText: 'Step 1' }).first(), 'one step now: Step 1');
  assert.equal(await page.locator('svg text', { hasText: 'Step 2' }).count(), 0, 'and no Step 2');
  assert.equal(await node('skill:deslop').count(), 0, 'deslop left the map');
  const after = await page.getByRole('button', { name: 'New workflow' }).evaluate((b) => getComputedStyle(b).backgroundColor);
  assert.ok(after !== 'rgb(236, 236, 239)', 'with a workflow of your own, New workflow is an everyday button', after);

  // --- Delete, then Undo.
  await page.getByRole('toolbar', { name: 'Workflow controls' }).locator('summary', { hasText: 'More' }).click();
  await page.getByRole('button', { name: 'Delete workflow', exact: true }).click();
  const toast = page.getByRole('status', { name: 'Toast' });
  await assert.visible(toast.getByText('Deleted Ship a feature. Its evals stay.'), 'Delete says what went, with Undo');
  await assert.visible(page.getByRole('heading', { name: 'bug-fix', level: 1 }), 'and the screen moves to the next workflow');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await assert.visible(page.getByRole('heading', { name: 'Ship a feature', level: 1 }), 'Undo brings it back');

  // --- Draft eval on it, quick: Eval Studio drafts 3 tasks for exactly its skills.
  await page.getByRole('button', { name: 'Draft eval' }).click();
  const sizes = page.getByRole('menu', { name: 'Draft size' });
  await assert.visible(sizes.getByRole('menuitem', { name: 'Quick draft (3 tasks)' }), 'Draft eval on a workflow\'s map offers Quick draft (3 tasks)');
  await assert.visible(sizes.getByRole('menuitem', { name: 'Full draft (6–8 tasks)' }), 'next to Full draft (6–8 tasks)');
  await shot('draft-eval-sizes');
  await sizes.getByRole('menuitem', { name: 'Quick draft (3 tasks)' }).click();
  await assert.visible(page.getByRole('heading', { name: /Ship a feature/ }), 'Draft eval opens Eval Studio on it');
  const read = await eventually(async () => {
    const text = await page.locator('main').innerText();
    return /Read Ship a feature and 2 skills/.test(text) ? text : null;
  }, { timeout: 20000, every: 250 });
  assert.ok(read, 'the agent read the workflow and its 2 skills');
  const question = page.getByRole('group', { name: 'The agent asks' });
  await assert.visible(question, 'the agent asks its one question', 20000);
  await question.getByRole('button', { name: 'Yes' }).click();
  await question.getByRole('button', { name: 'Answer' }).click();
  await assert.visible(page.getByTestId('studio-summary').getByText(/^v1 · 3 tasks/), 'the quick choice drafts 3 tasks', 20000);
  assert.equal(await page.locator('[data-task]').count(), 3, 'three task cards');
  await shot('built-studio');

  // --- Open skill from a workflow's drawer goes to it in Skills.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows' }).click();
  await node('skill:tdd').click();
  await page.getByRole('complementary', { name: 'Node detail' }).getByRole('button', { name: 'Open skill' }).click();
  await assert.visible(page.getByRole('heading', { name: 'tdd' }).first(), 'Open skill shows tdd in Skills');
  await shot('open-skill');
};
