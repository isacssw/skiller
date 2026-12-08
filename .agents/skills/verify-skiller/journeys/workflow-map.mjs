// The whole bald-mode router map on the fixture home: nodes, missing files, and when and how each one is called.
export default async ({ page, assert, shot }) => {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Workflows' }).click();
  // bug-fix opens first (journeys/workflows.mjs); this journey is the whole router map.
  await page.getByRole('combobox', { name: 'Workflow' }).selectOption('bald-mode');
  await assert.visible(page.getByTestId('workflow-summary').getByText(/\d+ skills · \d+ docs · \d+ calls/), 'summary names the bald-mode workflow');
  const node = (id) => page.locator(`[data-node="${id}"]`);
  for (const id of ['skill:bald-mode', 'skill:architect', 'skill:deslop', 'skill:tdd', 'skill:principle-laziness-protocol', 'doc:bald-mode/worker.md', 'doc:bald-mode/playbooks/feature.md']) {
    await assert.visible(node(id), `node ${id} is on the map`);
  }
  assert.equal(await node('skill:verifier').count(), 0, 'a plain word in a list is not a node');
  await assert.visible(page.getByTestId('workflow-summary').getByText('· 2 missing'), 'the missing ghost skill and unslop (via opening-a-pr) are reported');
  await assert.visible(node('skill:ghost').getByText('MISSING'), 'the ghost node is marked MISSING');

  const panel = page.getByRole('complementary', { name: 'Node detail' });
  assert.equal(await panel.count(), 0, 'nothing is selected on load: the map leads');
  await node('skill:bald-mode').click();
  await assert.visible(panel.getByRole('heading', { name: 'bald-mode' }), 'the entry\'s detail is one click away');
  await shot('workflow-map');

  await node('doc:bald-mode/playbooks/feature.md').click();
  await assert.visible(panel.getByRole('heading', { name: 'feature' }), 'clicking a playbook selects it');
  await assert.visible(panel.getByText('listed title').first(), 'it is called from bald-mode as a listed title');
  await assert.visible(panel.getByText(/^· Playbooks · /).first(), 'from the Playbooks section');
  await assert.visible(panel.getByText('Shape it with the architect skill.'), 'and it calls architect, with the line that says when');
  await shot('playbook-selected');
};
