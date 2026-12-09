import { reseedDemo } from './demo-home.mjs';
import { flow } from './lib.mjs';

export const useCase = {
  id: '24',
  title: 'Check the home folder, new-skill folder, version and team settings',
  who: 'A developer checking how Skiller is set up on their Mac.',
  goal: 'See which home folder Skiller reads, set where new skills go, see the app version and update state, and the team settings before connecting.',
  preconditions: 'The sample home; no team connected; no network.',
  steps: [
    'Open Settings: the General tab.',
    'Read Home: the folder Skiller reads skills under.',
    'Set the folder for new skills to ~/skills and save it.',
    'Read About: the version and the update state.',
    'Open the Team tab before connecting.',
  ],
  expected: [
    'Home shows the folder being scanned.',
    'The new-skill folder is saved and used by + Add skill › New skill.',
    'About names the version and how this copy updates (run from source: pull the repository; the installed app checks GitHub).',
    'Team says it is not connected and how to connect; connecting shares nothing; a link opens the server set-up page on GitHub.',
  ],
  checks: [
    'Nothing in Settings changes your skills.',
    'The update line never claims an update was found when offline.',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say }) => {
  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General' }).click();

  await step();
  await assert.visible(page.getByRole('region', { name: 'Home' }).getByTestId('settings-summary'), 'Home shows the folder it reads', 20000);
  await shot('general');

  await step();
  const folder = page.getByLabel('Folder for new skills');
  await folder.fill('~/skills');
  await page.getByRole('region', { name: 'New skills' }).getByRole('button').first().click();
  await assert.visible(page.getByTestId('new-skill-setting').getByText(/New skills live in ~\/skills\./), 'new skills live in ~/skills');

  await step();
  const about = page.getByRole('region', { name: 'About' }).getByLabel('App updates');
  await assert.visible(about.getByText(/^Skiller \d+\.\d+\.\d+/), 'About names the version');
  const line = (await about.innerText()).split('\n').slice(1).join(' ').trim();
  await say(`The update line says: ${line || '(nothing)'}`);
  await shot('about');

  await step();
  await page.getByRole('tab', { name: 'Team' }).click();
  await assert.visible(page.getByRole('region', { name: 'Team' }).getByText(/Not connected\. Connecting shares nothing\./), 'Team: not connected; connecting shares nothing');
  await assert.visible(page.getByRole('region', { name: 'Team' }).getByRole('button', { name: 'Connect to a team…' }), 'and Connect to a team… is right there');
  const docs = page.getByTestId('server-docs-link');
  await assert.visible(docs, 'a link to set up a server with skiller server');
  const href = await docs.getAttribute('href');
  assert.ok(href === 'https://github.com/isacssw/skiller/blob/main/docs/server.md', `it opens the server docs on GitHub, not a path in a checkout (${href})`);
  await say('Not connected. Connect to a team… is one click away.');
  await shot('team-not-connected');
});
