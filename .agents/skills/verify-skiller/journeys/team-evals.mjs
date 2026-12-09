// Team evals on the server, and the team's workflows and scores (slice 7's gaps, slice 8). `skiller server` on
// loopback with its home in the run folder and the scripted ACP agent in its workspace; Ana (owner), Ben (admin) and
// Cal (member). The app connects as each in turn (Disconnect, then Connect with that member's code):
//
//   Ana    shares grill-me (published directly: she owns acme), sets up its deep check from its Check tab with the scripted
//          agent and approves it, proposes it to acme (published directly too),
//          runs it on acme with the subscription agent and reads the result; the map's Team scope shows grill-me and
//          its score strip, and the inspector says the run ran on acme.
//   Ben    an admin: Run on acme is off, with the reason (a subscription agent: only the owner runs team deep checks).
//   Cal    a member, after the server switches to an API-key agent: off until an admin allows him, then he runs it;
//          the map's Team scope is read-only for him, with both runs on the strip.
//
// Then the server is restarted speaking another team protocol: the app names the mismatch and which side to update.
// No network beyond loopback; nothing outside the run folder.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import { connectApp, freshDir, peerAt, REPO, teamServer } from '../team/harness.mjs';
import { openDeepChecks, openMap } from './nav.mjs';

const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);

// A deep check fits skills about code: grill-me here interviews before code, so its Check tab offers one.
export const seed = ({ home }) => {
  const file = path.join(home, '.agents/skills/grill-me/SKILL.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Interview the user about a plan.', 'Interview the user about a plan before any code.'));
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
  /** Runs grill-me's team suite on acme from Evals and waits for it to finish. */
  const runOnAcme = async (who) => {
    await runButton.click();
    await assert.visible(page.locator('[data-testid="team-run-detail"][data-status="complete"]'), `${who}'s run on acme finishes: complete`, 90000);
    await assert.visible(page.getByTestId('team-run-where').filter({ hasText: /^Ran on acme · Scripted agent/ }), 'the run says where it ran: acme, with the server\'s agent');
  };
  /** Workflows › Team: grill-me's map and its score strip from the team's runs. */
  const teamWorkflow = async (points) => {
    await openMap(page);
    await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
    await assert.visible(page.getByTestId('team-scope-note').filter({ hasText: /^acme's shared skills/ }), 'the map\'s Team scope reads acme\'s shared skills, read-only');
    await page.getByRole('combobox', { name: 'Map' }).selectOption('grill-me');
    await assert.visible(page.getByRole('heading', { name: 'grill-me', level: 1 }), 'the team\'s grill-me map shows');
    await assert.visible(page.getByTestId('workflow-summary').filter({ hasText: /\d+ skills · \d+ docs/ }), 'with its summary');
    for (let n = 1; n <= points; n++) await assert.visible(page.locator(`[data-point="completion-${n}"]`), `the score strip plots team run #${n}`);
    assert.equal(await page.getByRole('button', { name: /^(Run deep check|Deep check)$/ }).count(), 0, 'no deep check to start on a team map');
    await page.locator(`[data-point="completion-${points}"]`).click();
    await assert.visible(page.getByTestId('inspector-where').filter({ hasText: new RegExp(`^Run #${points} · acme`) }), `the run inspector: run #${points} ran on acme`);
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

    // Her suite for grill-me, drafted in Eval Studio by the scripted agent and approved by her.
    await page.getByRole('complementary', { name: 'Skill detail' }).getByRole('tab', { name: 'Check' }).click();
    await page.getByRole('region', { name: 'Deep check' }).getByRole('button', { name: 'Set up a deep check' }).click();
    await assert.visible(page.getByRole('heading', { name: 'Deep check · grill-me' }), 'Set up a deep check opens its studio on grill-me');
    const question = page.getByRole('group', { name: 'The agent asks' });
    await assert.visible(question, 'the scripted agent asks its question', 30000);
    await question.getByRole('button', { name: 'Yes' }).click();
    await question.getByRole('button', { name: 'Answer' }).click();
    const studioSummary = page.getByTestId('studio-summary');
    await assert.visible(studioSummary.getByText(/^v1 · 3 tasks/), 'the agent drafts v1, a quick draft of 3 tasks', 30000);
    await page.getByRole('button', { name: 'Approve v1…' }).click();
    const approve = page.getByRole('dialog', { name: 'Approve suite' });
    await assert.visible(approve.getByText(/^This Mac, in the sandbox · Scripted agent/), 'the approval summary comes first');
    await approve.getByRole('button', { name: 'Approve v1' }).click();
    await assert.visible(studioSummary.getByText(/^v1 · approved by /), 'Ana approves v1');
    await shot('owner-suite-approved');

    await page.getByRole('button', { name: '← All deep checks' }).click();
    await teamEvals.getByRole('button', { name: 'Propose grill-me to acme' }).click();
    await assert.visible(teamEvals.getByRole('status').getByText('Published grill-me on acme as team suite v1.'), 'the owner\'s team suite publishes directly');
    await assert.visible(suiteRow.getByText('APPROVED'), 'acme has grill-me\'s suite, approved');
    await assert.visible(teamEvals.getByTestId('team-agent-line').filter({ hasText: /subscription login \(Claude\): only the owner runs team deep checks/ }), 'the agent line: a subscription login, only the owner runs');
    assert.ok(await runButton.isEnabled(), 'Run on acme is on for the owner');
    await runOnAcme('Ana');
    await assert.visible(teamEvals.getByTestId('team-run').filter({ hasText: 'Run #1' }).filter({ hasText: 'Ana' }), 'the team runs list run #1, by Ana');
    await shot('owner-ran-on-acme');
    await teamWorkflow(1);
    await shot('team-workflow-owner');

    // Settings › Team: with a subscription agent nobody else may run team deep checks, so Cal's checkbox is off, with why.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Team' }).click();
    const calRow = page.getByRole('region', { name: 'Team' }).locator('[data-testid="member-row"][data-member="cal"]');
    const runsEvals = calRow.getByRole('checkbox', { name: 'Runs team deep checks' });
    await assert.visible(runsEvals, 'Cal\'s row has Runs team evals');
    assert.ok(await runsEvals.isDisabled(), 'and it is disabled, not a box that ignores the click');
    const why = (await calRow.locator('label').filter({ hasText: 'Runs team deep checks' }).getAttribute('title')) ?? '';
    assert.ok(/subscription/.test(why), 'its tooltip says why: a subscription agent', why);
    await assert.visible(page.getByTestId('eval-access-off').filter({ hasText: /subscription/ }), 'and the reason is written under the members');
    await shot('eval-access-off');

    // --- Ben, an admin, with a subscription agent: Run on acme is off, with the reason.
    await switchTo('ben');
    await openDeepChecks(page, 'grill-me');
    await assert.visible(suiteRow, 'Ben reads the team suite');
    assert.ok(await runButton.isDisabled(), 'Run on acme is off for an admin');
    await assert.visible(teamEvals.getByTestId('team-run-off').filter({ hasText: /subscription login \(Claude\).*only the owner runs team deep checks, so nobody else uses the owner's subscription/ }), 'the reason: only the owner uses the subscription');
    await assert.visible(teamEvals.getByTestId('team-run').filter({ hasText: 'Run #1' }), 'and he reads the owner\'s result');
    await shot('admin-run-off');

    // --- The server's operator switches to an API-key agent. Cal, a member, is off until an admin allows him.
    server.cli('agent', '--kind', 'api-key', '--label', 'pi');
    await switchTo('cal');
    await openDeepChecks(page, 'grill-me');
    assert.ok(await runButton.isDisabled(), 'Run on acme is off for a member nobody allowed');
    await assert.visible(teamEvals.getByTestId('team-run-off').filter({ hasText: /API key \(pi\).*may allow you/ }), 'the reason: the owner and admins may allow you');
    const benCode = server.cli('pair', '--member', 'ben', '--no-wait');
    assert.equal(ben('pair', server.address, benCode.code).outcome.ok, true, 'Ben\'s own Mac pairs');
    assert.ok(ben('allow', 'cal').settings?.evalRunners.includes('cal'), 'Ben, an admin, allows Cal to run team deep checks');
    await assert.visible(suiteRow.getByRole('button', { name: 'Run on acme', disabled: false }), 'allowed: Run on acme turns on for Cal', 30000);
    await runOnAcme('Cal');
    await assert.visible(teamEvals.getByTestId('team-run').filter({ hasText: 'Run #2' }).filter({ hasText: 'Cal' }), 'the team runs list run #2, by Cal');
    await shot('member-ran-on-acme');
    await teamWorkflow(2);
    await shot('team-workflow-member');

    // --- Version mismatch: the server comes back speaking team protocol 2; this app speaks 1.
    await server.stop();
    await server.start({ protocol: 2 });
    log(`restarted on ${server.address} speaking team protocol 2`);
    await assert.visible(page.getByTestId('team-detail').filter({ hasText: /^offline · synced/ }), 'the Team tile: offline, read from the cache', 30000);
    // The map's Team scope was showing: its runs can't be read now, and the strip says so instead of "No deep check runs yet".
    await assert.visible(page.getByTestId('score-empty').filter({ hasText: /^Can't read acme's runs now$/ }), 'the map\'s Team scope: the score strip says acme\'s runs can\'t be read, not that there are none', 30000);
    await assert.visible(page.getByTestId('score-empty-next').filter({ hasText: /team protocol 2|offline/ }), 'and why');
    await shot('team-workflow-offline');
    await tile.click();
    await openDeepChecks(page, 'grill-me');
    const mismatch = teamEvals.getByText(/acme runs a newer Skiller server \(team protocol 2, at least 2; this app speaks 1\)\. Update this app\./);
    await assert.visible(mismatch, 'the app names the mismatch and the fix: update this app', 30000);
    assert.equal(await mismatch.count(), 1, 'once, not again under the suites');
    assert.ok(await runButton.isDisabled(), 'team actions wait while the versions differ');
    await shot('version-mismatch');
  } finally {
    await server.stop();
  }
};
