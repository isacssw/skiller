import fs from 'node:fs';
import path from 'node:path';
import { freshDir, peerAt, teamServer } from '../team/harness.mjs';
import { reseedDemo } from './demo-home.mjs';
import { flow, nav } from './lib.mjs';

export const useCase = {
  id: '21',
  title: 'Connect to a team and share skills',
  who: 'Ana, who runs a small team ("acme") with its own Skiller team server; Ben is an admin on another Mac.',
  goal: 'Pair this Mac with the team, review a teammate\'s skill, share one of her own, get a copy of the team\'s, and take an update.',
  preconditions: 'A `skiller server` for the team acme runs on this machine (loopback only). Ana is the owner; Ben has already paired his Mac and proposed his review-guide skill.',
  steps: [
    'Open Settings › Team and click Connect to a team….',
    'Enter the server address and the one-time pairing code, then Continue.',
    'Check that the three words match the ones the server shows, and click They match.',
    'On Skills, open the Inbox: Ben\'s share of review-guide waits for review. Click it to read its files, then Approve.',
    'Open grill-me in Skills and click Share with acme: read exactly which files leave the Mac, then Share.',
    'Switch Skills to Team: review-guide is available. Click it, then Get a copy.',
    'Ben suggests a change; approve it in the Inbox, then open the update and Apply it.',
    'Open Settings › Team: members, roles and devices.',
    'The server goes offline: the Team tile says so and team actions say why they wait. Then it comes back.',
  ],
  expected: [
    'Connecting shares nothing from the Mac (the toast says so).',
    'Share lists every file by its path inside the skill, never a full path on the Mac; as the owner, Ana\'s share publishes directly.',
    'Team rows show AVAILABLE, SHARED BY YOU, INSTALLED vN or UPDATE vN.',
    'An approved suggestion arrives as an update with its diff; Apply moves the copy here to the new version.',
    'Offline, the team still reads from the cache; when the server is back, the tile says up again.',
  ],
  checks: [
    'The three words are the only way to pair: a wrong code never connects.',
    'You can never approve your own proposal.',
    'Settings › Team lists this Mac as a device (here "tester on demo-mac").',
  ],
};

export const seed = ({ home }) => { reseedDemo(home); };

export default flow(useCase, async ({ page, assert, shot, step, say, run, atEnd }) => {
  const serverHome = freshDir(run, 'team-server');
  const benHome = freshDir(run, 'team-ben');
  const server = teamServer(run, serverHome);
  const peer = peerAt(benHome);
  const tile = page.getByTestId('team-tile');
  const teamRow = (name) => page.getByTestId('team-row').filter({ hasText: name });

  server.cli('init', '--team', 'acme', '--owner', 'Ana');
  server.cli('members', 'add', 'Ben', '--role', 'admin');
  await server.start();
  atEnd(() => server.stop());
  fs.mkdirSync(path.join(benHome, '.agents/skills/review-guide'), { recursive: true });
  fs.writeFileSync(path.join(benHome, '.agents/skills/review-guide/SKILL.md'), '---\nname: review-guide\ndescription: "How we review pull requests at acme."\n---\n\n# review-guide\n\nRead the diff twice.\n');
  const benCode = server.cli('pair', '--member', 'ben', '--no-wait');
  peer('pair', server.address, benCode.code);
  peer('share', 'review-guide');

  await step();
  await nav(page, 'Skills').click();
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is ready', 30000);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Team' }).click();
  await page.getByRole('region', { name: 'Team' }).getByRole('button', { name: 'Connect to a team…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect to a team' });
  await assert.visible(dialog.getByText(/Connecting shares nothing from this Mac/), 'it says connecting shares nothing');
  await shot('connect');

  await step();
  const code = server.cli('pair', '--member', 'ana', '--no-wait');
  await dialog.getByLabel('Server address').fill(server.address);
  await dialog.getByLabel('Pairing code').fill(code.code);
  await dialog.getByRole('button', { name: 'Continue' }).click();

  await step();
  await assert.visible(dialog.getByTestId('pair-words').filter({ hasText: code.words.join(' · ') }), `the Mac shows the server's three words: ${code.words.join(' · ')}`);
  await say(`The server shows the same three words: ${code.words.join(' · ')}`);
  await shot('three-words');
  await dialog.getByRole('button', { name: 'They match' }).click();
  await assert.visible(page.getByRole('status', { name: 'Toast' }).getByText('Connected. Nothing on this Mac was shared.'), 'connected; nothing was shared');

  await step();
  await nav(page, 'Skills').click();
  await page.getByTestId('inbox-strip').click();
  const item = page.getByTestId('inbox-item').filter({ hasText: '#1 Share' });
  await item.click();
  const detail = page.getByTestId('proposal-detail');
  await assert.visible(detail.locator('[data-path="SKILL.md"]').getByText('Read the diff twice.'), 'the files Ben shares');
  await shot('inbox-review');
  await detail.getByRole('button', { name: 'Approve' }).click();
  await assert.hidden(item, 'approved, it leaves the Inbox', 15000);

  await step();
  await nav(page, 'Skills').click();
  await page.getByRole('table', { name: 'Skills' }).locator('tbody tr').filter({ hasText: 'grill-me' }).first().click();
  await page.getByRole('button', { name: 'Share with acme' }).click();
  const share = page.getByRole('dialog', { name: 'Share grill-me' });
  await assert.visible(share.getByTestId('share-file').filter({ hasText: 'SKILL.md' }), 'the share lists SKILL.md by its path in the skill');
  await shot('share');
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  await assert.visible(page.getByRole('status').getByText(/Published grill-me on acme as v1/), 'the owner\'s share publishes directly');

  await step();
  await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
  await assert.visible(teamRow('grill-me').getByText('SHARED BY YOU'), 'grill-me: SHARED BY YOU', 15000);
  await assert.visible(teamRow('review-guide').getByText('AVAILABLE'), 'review-guide: AVAILABLE');
  await shot('team-rows');
  await teamRow('review-guide').click();
  await page.getByRole('complementary', { name: 'Team skill detail' }).getByRole('button', { name: 'Get a copy' }).click();
  const plan = page.getByRole('dialog', { name: /Get a copy of review-guide/ });
  await plan.getByRole('button', { name: 'Get a copy' }).click();
  await assert.hidden(plan, 'it ran cleanly: the dialog closes at once, no result screen');
  await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');
  await assert.visible(teamRow('review-guide').getByText('INSTALLED V1'), 'installed v1', 15000);

  await step('Ben, on his Mac: "Check the tests too."');
  peer('suggest', 'review-guide', 'Check the tests too.');
  await nav(page, 'Skills').click();
  await page.getByTestId('inbox-strip').click();
  const suggestion = page.getByTestId('inbox-item').filter({ hasText: 'a change to review-guide' });
  await suggestion.click();
  await page.getByTestId('proposal-detail').getByRole('button', { name: 'Approve' }).click();
  const updateItem = page.getByTestId('inbox-item').filter({ hasText: 'The team updated review-guide' });
  await assert.visible(updateItem.getByText('The team updated review-guide to v2. You have v1.'), 'an update arrives: the team has v2, you have v1', 15000);
  await updateItem.click();
  const update = page.getByTestId('update-detail');
  await assert.visible(update.getByText('Check the tests too.'), 'the update\'s diff');
  await shot('update');
  await update.getByRole('button', { name: 'Apply' }).click();
  const apply = page.getByRole('dialog', { name: /Apply acme v2 of review-guide/ });
  await apply.getByRole('button', { name: 'Apply' }).click();
  await assert.hidden(apply, 'it ran cleanly: the dialog closes at once, no result screen');
  await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');

  await step();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Team' }).click();
  const team = page.getByRole('region', { name: 'Team' });
  await assert.visible(team.getByRole('table', { name: 'Members' }).getByText('Ben'), 'members: Ben');
  await assert.visible(team.getByRole('list', { name: 'Devices' }).getByText(/tester on demo-mac/).first(), 'devices: this Mac, as tester on demo-mac');
  await shot('settings-team');

  await step();
  await server.stop();
  await assert.visible(page.getByTestId('team-detail').filter({ hasText: /^offline · synced/ }), 'the Team tile: offline', 30000);
  await nav(page, 'Skills').click();
  await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
  await teamRow('review-guide').click();
  await assert.visible(page.getByRole('complementary', { name: 'Team skill detail' }).getByTestId('team-offline'), 'team actions say why they wait');
  await shot('offline');
  await server.start();
  await tile.click();
  await assert.visible(page.getByTestId('team-detail').filter({ hasText: /^up$/ }), 'back up', 30000);
  await say('Connected, shared, updated. The server is back up.');
  await shot('back-up');
});
