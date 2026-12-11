import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '09',
  title: 'Spot a lock out of date and a skill with no source',
  who: 'A developer who installed some skills with an installer (which writes a lock file) and later replaced one by hand.',
  goal: 'See which skills their installer\'s lock no longer describes, and which skills have no recorded source.',
  preconditions: 'The sample home: ~/.agents/.skill-lock.json says tdd came from example-org/skills, but tdd on disk is now a link into a local git repo. orphan has no lock entry and no git remote.',
  steps: [
    'Open Skills: tdd is flagged "lock out of date".',
    'Click tdd and read the note under its source.',
    'Open More and switch on No source.',
    'Click orphan: no source line at all.',
  ],
  expected: [
    'The note names what the lock says and why it no longer matches what is on disk.',
    'No source lists skills Skiller can\'t trace to a repo or installer, and says why once.',
  ],
  checks: [
    'The flag is a short word, not an error.',
    'A skill with a known source shows it as one quiet line; one without shows nothing (never "Unknown source").',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  const table = page.getByRole('table', { name: 'Skills' });
  const row = (name) => table.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
  const detail = page.getByRole('complementary', { name: 'Skill detail' });

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(row('tdd').getByText('lock out of date'), 'tdd: lock out of date', 30000);
  await shot('flag');

  await step();
  await row('tdd').click();
  await assert.visible(detail.getByText(/The installer lock says example-org\/skills, but/), 'the note says what the lock says and why it is out of date');
  await say('Reinstalling tdd with the installer, or keeping the local copy, would clear it.');
  await shot('lock-note');
  await page.keyboard.press('Escape');

  await step();
  await page.locator('summary', { hasText: /^More/ }).click();
  await page.getByRole('switch', { name: /^No source/ }).check();
  await assert.visible(page.getByTestId('no-source-note'), 'it says why a skill has no source');
  await assert.visible(row('orphan'), 'orphan is listed');
  await shot('no-source');

  await step();
  await page.locator('summary', { hasText: /^More/ }).click();
  await row('orphan').click();
  await assert.visible(detail.getByRole('heading', { name: 'orphan' }), 'orphan opens');
  assert.equal(await detail.getByTestId('drawer-source').count(), 0, 'no source line at all');
  assert.equal(await detail.getByText(/Unknown source/).count(), 0, 'never "Unknown source"');
});
