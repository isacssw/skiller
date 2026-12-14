// Ana publishes a fixture test and runs it on acme. Ben and Cal see their own access limits.
// All homes, the loopback server and the scripted agent belong to this run.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { connectApp, freshDir, peerAt, REPO, teamServer } from '../team/harness.mjs';

const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);

export const seed = async ({ home }) => {
  const { makeScoreHistory } = await load('tests/fixture-home.ts');
  makeScoreHistory(home);
};

export default async ({ page, assert, shot, run, log }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it pairs the app with a team server in the run folder');
  const { withFakeAgent } = await load('tests/fixture-home.ts');
  const { workspaceOf } = await load('src/server/index.ts');

  const serverHome = freshDir(run, 'evals-server');
  const benHome = freshDir(run, 'evals-ben');
  const server = teamServer(run, serverHome, 'evals-server.log');
  const ben = peerAt(benHome);
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: new RegExp(`^${name}`) });
  const teamEvals = page.getByRole('region', { name: 'Team deep checks' });
  const suiteRow = teamEvals.locator('[data-suite="skill-grill-me"]');
  const runButton = suiteRow.getByRole('button', { name: 'Run on acme' });
  const tile = page.getByTestId('team-tile');

  /** Disconnect this Mac in Settings › Team, then Connect as `member`. */
  const switchTo = async (member) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Team' }).click();
    await page.getByRole('region', { name: 'Team' }).getByRole('button', { name: 'Disconnect this Mac' }).click();
    await assert.hidden(page.getByTestId('team-tile'), `disconnected, before connecting as ${member}: no Team tile`);
    await connectApp({ page, assert, server, member });
  };
  /** Runs grill-me's team suite on acme from Tests and waits for it to finish. */
  const runOnAcme = async (who) => {
    await runButton.click();
    await assert.visible(page.locator('[data-testid="team-run-detail"][data-status="complete"]'), `${who}'s run on acme finishes: complete`, 90000);
    await assert.visible(page.getByTestId('team-run-where').filter({ hasText: /^Ran on acme · Scripted agent/ }), 'the run says where it ran: acme, with the server\'s agent');
  };
  // --- The server: Ana owns acme, Ben is an admin, Cal a member; the eval agent is a subscription login (Claude),
  // here the scripted agent, in the server's own workspace.
  server.cli('init', '--team', 'acme', '--owner', 'Ana');
  server.cli('members', 'add', 'Ben', '--role', 'admin');
  server.cli('members', 'add', 'Cal', '--role', 'member');
  server.cli('agent', '--kind', 'subscription', '--label', 'Claude');
  withFakeAgent(workspaceOf(serverHome));
  await server.start();
  log(`skiller server on ${server.address}, home ${serverHome}`);

  try {
    // --- Ana, the owner.
    await assert.visible(page.getByTestId('skills-strip'), 'the app starts on Skills');
    await connectApp({ page, assert, server, member: 'ana', shot });
    await nav('Skills').click();
    await page.getByRole('table', { name: 'Skills' }).locator('tbody tr').filter({ hasText: 'grill-me' }).first().click();
    await page.getByRole('button', { name: 'Share with acme' }).click();
    await page.getByRole('dialog', { name: 'Share grill-me' }).getByRole('button', { name: 'Share', exact: true }).click();
    await assert.visible(page.getByRole('status').getByText('Published grill-me on acme as v1: you own acme, so it needs no review.'), 'the owner\'s share publishes directly');

    await nav('Tests').click();
    await teamEvals.getByRole('button', { name: 'Propose grill-me to acme' }).click();
    await assert.visible(teamEvals.getByRole('status').getByText('Published grill-me on acme as team suite v1.'), 'the owner\'s team suite publishes directly');
    await assert.visible(suiteRow.getByText('APPROVED'), 'acme has grill-me\'s suite, approved');
    await assert.visible(teamEvals.getByTestId('team-agent-line').filter({ hasText: /subscription login \(Claude\): only the owner runs team deep checks/ }), 'the agent line: a subscription login, only the owner runs');
    assert.ok(await runButton.isEnabled(), 'Run on acme is on for the owner');
    await runOnAcme('Ana');
    await assert.visible(teamEvals.getByTestId('team-run').filter({ hasText: 'Ana' }), 'the team runs list Ana\'s run, by name, with no run number');
    assert.equal(await teamEvals.getByTestId('team-run').count(), 1, 'one team run so far');
    await assert.hidden(teamEvals.getByText(/Run #\d/), 'no run numbers name a team run');
    await shot('owner-ran-on-acme');

    // Settings › Team: with a subscription agent nobody else may run team deep checks, so Cal's switch is off, with why.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Team' }).click();
    const calRow = page.getByRole('region', { name: 'Team' }).locator('[data-testid="member-row"][data-member="cal"]');
    const runsEvals = calRow.getByRole('switch', { name: 'Runs team deep checks' });
    await assert.visible(runsEvals, 'Cal\'s row has Runs team evals');
    assert.ok(await runsEvals.isDisabled(), 'and it is disabled, not a box that ignores the click');
    const why = (await runsEvals.getAttribute('title')) ?? '';
    assert.ok(/subscription/.test(why), 'its tooltip says why: a subscription agent', why);
    await assert.visible(page.getByTestId('eval-access-off').filter({ hasText: /subscription/ }), 'and the reason is written under the members');
    await shot('eval-access-off');

    // --- Ben, an admin, with a subscription agent: Run on acme is off, with the reason.
    await switchTo('ben');
    await nav('Tests').click();
    await assert.visible(suiteRow, 'Ben reads the team suite');
    assert.ok(await runButton.isDisabled(), 'Run on acme is off for an admin');
    await assert.visible(teamEvals.getByTestId('team-run-off').filter({ hasText: /subscription login \(Claude\).*only the owner runs team deep checks, so nobody else uses the owner's subscription/ }), 'the reason: only the owner uses the subscription');
    await assert.visible(teamEvals.getByTestId('team-run').filter({ hasText: 'Ana' }), 'and he reads the owner\'s result');
    await shot('admin-run-off');

    // --- The server's operator switches to an API-key agent. Cal, a member, is off until an admin allows him.
    server.cli('agent', '--kind', 'api-key', '--label', 'pi');
    await switchTo('cal');
    await nav('Tests').click();
    assert.ok(await runButton.isDisabled(), 'Run on acme is off for a member nobody allowed');
    await assert.visible(teamEvals.getByTestId('team-run-off').filter({ hasText: /API key \(pi\).*may allow you/ }), 'the reason: the owner and admins may allow you');
    const benCode = server.cli('pair', '--member', 'ben', '--no-wait');
    assert.equal(ben('pair', server.address, benCode.code).outcome.ok, true, 'Ben\'s own Mac pairs');
    assert.ok(ben('allow', 'cal').settings?.evalRunners.includes('cal'), 'Ben, an admin, allows Cal to run team deep checks');
    await assert.visible(suiteRow.getByRole('button', { name: 'Run on acme', disabled: false }), 'allowed: Run on acme turns on for Cal', 30000);
    await runOnAcme('Cal');
    await assert.visible(teamEvals.getByTestId('team-run').filter({ hasText: 'Cal' }), 'the team runs list Cal\'s run, by name');
    assert.equal(await teamEvals.getByTestId('team-run').count(), 2, 'beside Ana\'s: two team runs');
    await shot('member-ran-on-acme');

    // --- Version mismatch: the server comes back speaking team protocol 2; this app speaks 1.
    await server.stop();
    await server.start({ protocol: 2 });
    log(`restarted on ${server.address} speaking team protocol 2`);
    await assert.visible(page.getByTestId('team-detail').filter({ hasText: /^other version$/ }), 'the Team tile: other version, not offline', 30000);
    await tile.click();
    await nav('Tests').click();
    const mismatch = teamEvals.getByText(/acme runs a newer Skiller server \(team protocol 2, at least 2; this app speaks 1\)\. Update this app\./);
    await assert.visible(mismatch, 'the app names the mismatch and the fix: update this app', 30000);
    assert.equal(await mismatch.count(), 1, 'once, not again under the suites');
    assert.ok(await runButton.isDisabled(), 'team actions wait while the versions differ');
    await shot('version-mismatch');
  } finally {
    await server.stop();
  }
};
