// The team (slice 7): `skiller server` on loopback with its own home in the run folder, a second Mac (team/peer.mjs,
// Ben, an admin, with his own home in the run folder) and the app as Ana, the owner. Connect with the code and the
// three words; Ben's share reviewed and approved in the Inbox; Share from a skill's drawer with its file list (the
// owner's publishes directly); Get a copy; Ben's suggestion approved, then Diff & update and Apply; an outside edit
// shown on Rescan; the owner's own change read as current; the stale-base block; the owner's Undo; an update over local
// edits (Apply to the Trash, Keep as a private fork); the server stopped
// (offline: the team still reads, team actions say why they wait) and started again (reconnect). No network beyond
// loopback; nothing outside the run folder. The server and the second Mac come from team/harness.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { connectApp, freshDir, peerAt, teamServer } from '../team/harness.mjs';

export default async ({ page, assert, shot, run, log }) => {
  if (process.env.VERIFY_REAL_HOME === '1') return assert.inconclusive('runs on the fixture home only: it pairs the app with a team server in the run folder');
  const serverHome = freshDir(run, 'team-server');
  const benHome = freshDir(run, 'team-ben');
  const server = teamServer(run, serverHome);
  const peer = peerAt(benHome);
  const nav = (name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: new RegExp(`^${name}`) });
  // The Inbox is a button on Skills' strip while something waits on you.
  const toInbox = async () => { await nav('Skills').click(); await page.getByTestId('inbox-strip').click(); };
  const tile = page.getByTestId('team-tile');
  const is = (testid, text) => page.getByTestId(testid).filter({ hasText: typeof text === 'string' ? new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : text });
  const table = page.getByRole('table', { name: 'Skills' });

  // --- The server: init (Ana is the owner), Ben an admin, run in the foreground on loopback.
  server.cli('init', '--team', 'acme', '--owner', 'Ana');
  server.cli('members', 'add', 'Ben', '--role', 'admin');
  await server.start();
  log(`skiller server on ${server.address}, home ${serverHome}`);

  try {
    // Ben's Mac pairs and shares review-guide: a proposal, so nothing is on the team yet.
    fs.mkdirSync(path.join(benHome, '.agents/skills/review-guide'), { recursive: true });
    fs.writeFileSync(path.join(benHome, '.agents/skills/review-guide/SKILL.md'), '---\nname: review-guide\ndescription: "How we review pull requests."\n---\n\n# review-guide\n\nRead the diff twice.\n');
    const benCode = server.cli('pair', '--member', 'ben', '--no-wait');
    assert.equal(peer('pair', server.address, benCode.code).outcome.ok, true, 'a second Mac (Ben, admin) pairs with its code');
    assert.equal(peer('share', 'review-guide').number, 1, 'Ben shares review-guide: proposal #1');

    // --- Connect: the address and code, then the three words, then They match.
    await nav('Skills').click();
    await assert.visible(page.getByTestId('skills-strip'), 'Skills shows');
    await assert.hidden(nav('Inbox'), 'no Inbox before connecting');
    await connectApp({ page, assert, server, member: 'ana', shot });
    await assert.visible(nav('Inbox'), 'connecting adds Inbox to the sidebar');
    await assert.visible(is('team-detail', 'up'), 'the Team tile says acme · up');
    await assert.visible(page.getByRole('status', { name: 'Toast' }).getByText('Connected. Nothing on this Mac was shared.'), 'connecting shared nothing');

    // --- Inbox: Ben's share to review, its diff, Approve.
    await nav('Skills').click();
    await assert.visible(is('inbox-count', '1'), 'Skills\' strip: the Inbox, 1 to act on');
    await nav('Inbox').click();
    await assert.visible(is('inbox-summary', '1 needs your OK · test drafts and team changes land here'), 'Inbox: 1 needs your OK, and what lands here');
    const item = page.getByTestId('inbox-item').filter({ hasText: '#1 Share' });
    await assert.visible(item.getByTestId('inbox-sentence').getByText('Ben wants to share review-guide with the team.', { exact: true }), 'the item says what it is in a sentence');
    const itemRow = page.locator('li', { has: item });
    await assert.visible(itemRow.getByTestId('inbox-actions').getByRole('button', { name: 'Approve' }), 'with Approve on its row');
    await assert.visible(itemRow.getByTestId('inbox-actions').getByRole('button', { name: 'Reject' }), 'and Reject');
    const meta = await item.getByTestId('inbox-meta').evaluate((el) => [...el.children].map((c) => ({ w: c.scrollWidth, cw: c.clientWidth, r: c.getBoundingClientRect().right, box: el.getBoundingClientRect().right })));
    assert.ok(meta.every((m) => m.w <= m.cw + 1 && m.r <= m.box + 1), 'its date line is whole, never clipped', JSON.stringify(meta));
    await item.click();
    const detail = page.getByTestId('proposal-detail');
    await assert.visible(detail.locator('[data-path="SKILL.md"]').getByText('Read the diff twice.'), 'the detail shows the files it adds');
    await shot('inbox');
    await detail.getByRole('button', { name: 'Approve' }).click();
    await assert.hidden(item, 'approved, #1 leaves the Inbox', 10000);
    await assert.visible(is('inbox-summary', 'Test drafts and team changes that need your OK land here.'), 'the count covers only what you can act on: nothing now');
    await assert.visible(page.getByTestId('inbox-empty').getByText(/When a teammate shares a skill, suggests a change or the team updates one/), 'the empty Inbox says what will show up here');
    await shot('inbox-empty');

    // --- Share from a skill's drawer: exactly which files leave this Mac.
    await nav('Skills').click();
    await table.locator('tbody tr').filter({ hasText: 'grill-me' }).first().click();
    await page.getByRole('button', { name: 'Share with acme' }).click();
    const share = page.getByRole('dialog', { name: 'Share grill-me' });
    await assert.visible(share.getByTestId('share-file').filter({ hasText: 'SKILL.md' }), 'the share lists SKILL.md by its path inside the skill');
    assert.equal(await share.getByTestId('share-file').filter({ hasText: /^\// }).count(), 0, 'no absolute path in the list');
    await shot('share-preview');
    await share.getByRole('button', { name: 'Share', exact: true }).click();
    await assert.visible(page.getByRole('status').getByText('Published grill-me on acme as v1: you own acme, so it needs no review.'), 'the owner\'s share publishes directly: v1, no review');

    // --- Team rows in Skills: Available → Get a copy; Shared by you.
    await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
    const teamRow = (name) => page.getByTestId('team-row').filter({ hasText: name });
    await assert.visible(teamRow('grill-me').getByText('SHARED BY YOU'), 'grill-me is on the team, shared by you', 15000);
    await assert.visible(teamRow('review-guide').getByText('AVAILABLE'), 'review-guide is available to get');
    await shot('team-rows');
    await teamRow('review-guide').click();
    const drawer = page.getByRole('complementary', { name: 'Team skill detail' });
    await drawer.getByRole('button', { name: 'Get a copy' }).click();
    const plan = page.getByRole('dialog', { name: /Get a copy of review-guide/ });
    await assert.visible(plan.getByText(/A copy for this Mac only/), 'Get a copy previews its plan first');
    await plan.getByRole('button', { name: 'Get a copy' }).click();
    await assert.hidden(plan, 'it ran cleanly: the dialog closes at once, no result screen');
    await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');
    await assert.visible(teamRow('review-guide').getByText('INSTALLED V1'), 'review-guide is installed here at v1', 15000);
    assert.ok(fs.existsSync(path.join(run.dir, 'home/.agents/skills/review-guide/SKILL.md')), 'its copy is in the scratch home, linked for your agents');

    // --- Ben suggests a change; Ana approves it; Update v2 → Diff & update → Apply.
    assert.equal(peer('suggest', 'review-guide', 'Check the tests too.').number, 3, 'Ben suggests a change: #3');
    await toInbox();
    const suggestion = page.getByTestId('inbox-item').filter({ hasText: '#3 Suggestion' });
    await assert.visible(suggestion.getByText('Ben suggested a change to review-guide.', { exact: true }), 'a suggestion says who suggested what', 15000);
    await suggestion.click();
    await assert.visible(page.getByTestId('proposal-detail').getByText('Check the tests too.'), 'the suggestion\'s diff', 15000);
    await page.locator('li', { has: suggestion }).getByTestId('inbox-actions').getByRole('button', { name: 'Approve' }).click();
    await assert.hidden(suggestion, 'approved, #3 leaves the Inbox', 10000);
    await assert.visible(page.getByTestId('inbox-item').filter({ hasText: 'The team updated review-guide' }).getByText('The team updated review-guide to v2. You have v1.'), 'and the update to v2 arrives in its place');
    await page.getByRole('radiogroup', { name: 'Inbox filter' }).getByRole('radio', { name: /^Updates/ }).click();
    await page.getByTestId('inbox-item').filter({ hasText: 'The team updated review-guide' }).click();
    const update = page.getByTestId('update-detail');
    await assert.visible(update.getByText('Check the tests too.'), 'Diff & update shows the change from your copy to v2');
    await shot('inbox-update');
    await update.getByRole('button', { name: 'Apply' }).click();
    const apply = page.getByRole('dialog', { name: /Apply acme v2 of review-guide/ });
    await apply.getByRole('button', { name: 'Apply' }).click();
    await assert.hidden(apply, 'it ran cleanly: the dialog closes at once, no result screen');
    await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');
    await nav('Skills').click();
    await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
    await assert.visible(teamRow('review-guide').getByText('INSTALLED V2'), 'after Apply: installed v2', 15000);
    assert.ok(fs.readFileSync(path.join(run.dir, 'home/.agents/skills/review-guide/SKILL.md'), 'utf8').includes('Check the tests too.'), 'the copy here is v2');

    // --- Ben suggests on v2 (#4), then Ana edits her copy outside the app: Rescan alone shows the local edit.
    assert.equal(peer('suggest', 'review-guide', 'BEN-LINE').status, 'open', 'Ben suggests a change on v2: open, waiting for review');
    const anaFile = path.join(run.dir, 'home/.agents/skills/review-guide/SKILL.md');
    const trash = path.join(run.dir, 'home/.Trash');
    fs.appendFileSync(anaFile, 'ANA-LINE\n');
    await page.getByRole('button', { name: 'Rescan' }).click();
    await assert.visible(teamRow('review-guide').getByText('v2 here, with local edits'), 'after an outside edit, Rescan alone shows the team row with local edits (no Sync now)', 10000);
    await teamRow('review-guide').click();
    await assert.visible(drawer.getByRole('button', { name: 'Suggest change' }), 'and the drawer offers Suggest change');

    // --- Ana (owner) suggests: published directly as v3, and her Mac reads it as v3, not v2 with local edits.
    await drawer.getByRole('button', { name: 'Suggest change' }).click();
    const sd = page.getByRole('dialog', { name: 'Suggest a change to review-guide' });
    await assert.visible(sd.getByText('ANA-LINE').first(), 'the suggest dialog shows her diff');
    await sd.getByRole('button', { name: 'Suggest change' }).click();
    await assert.visible(teamRow('review-guide').getByText('INSTALLED V3'), 'her own change, published directly, is installed v3 here', 15000);
    assert.equal(await teamRow('review-guide').getByText(/local edits/).count(), 0, 'not v2 with local edits');
    await toInbox();
    await assert.visible(page.getByTestId('inbox-item').filter({ hasText: 'a change to review-guide' }).first(), 'the Inbox has loaded');
    assert.equal(await page.getByTestId('inbox-item').filter({ hasText: 'The team updated review-guide' }).count(), 0, 'no Update item for her own change');
    await shot('own-change-current');

    // --- Stale base: Ben's #4 was made on v2; the team is at v3. Approve is blocked, with what changed since.
    await page.getByTestId('inbox-item').filter({ hasText: '#4 Suggestion' }).click();
    const stale = page.getByTestId('stale-block');
    await assert.visible(stale.getByText(/moved on from v2 to v3.*Approve is blocked/), 'stale base: Approve is blocked, v2 → v3 named', 15000);
    await assert.visible(stale.getByText('ANA-LINE').first(), 'and the team\'s change since is shown');
    assert.ok(await page.getByTestId('proposal-detail').getByRole('button', { name: 'Approve' }).isDisabled(), 'the Approve button is off');
    await assert.visible(stale.getByRole('button', { name: 'Refresh' }), 'Refresh is offered');
    await shot('stale-base');

    // --- Undo to v2: the owner's reversal publishes v4 with v2's files. Her v3 copy has an update, with no local edits.
    await nav('Skills').click();
    await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
    await teamRow('review-guide').click();
    await drawer.getByRole('button', { name: 'Undo to v2' }).click();
    const ud = page.getByRole('dialog', { name: 'Undo review-guide' });
    await assert.visible(ud.getByText(/v2's files again, as v4/), 'Undo previews: v2\'s files again, as v4');
    await ud.getByRole('button', { name: 'Publish undo' }).click();
    await assert.visible(teamRow('review-guide').getByText('UPDATE V4'), 'the reversal is v4: an update for her v3 copy', 15000);
    // With the drawer open the list drops its Loaded by column; the drawer says where the copy here stands.
    await assert.visible(drawer.getByText(/^v3 here$/), 'her copy is v3, with no local edits');
    const audit = JSON.parse(fs.readFileSync(path.join(serverHome, '.skiller/server/audit.json'), 'utf8')).map((a) => a.what);
    assert.ok(audit.some((a) => /^published review-guide v4 directly as owner .*reversal/.test(a)), 'the audit log records the owner-published reversal', audit.slice(-2).join(' | '));
    await shot('after-undo');

    // --- A local edit on v3, then the update to v4: Diff & update names the edits; Apply sends the old copy to the Trash.
    fs.appendFileSync(anaFile, 'LOCAL-EDIT\n');
    await page.getByRole('button', { name: 'Rescan' }).click();
    await toInbox();
    await page.getByRole('radiogroup', { name: 'Inbox filter' }).getByRole('radio', { name: /^Updates/ }).click();
    const upd = page.getByTestId('inbox-item').filter({ hasText: 'The team updated review-guide' });
    await assert.visible(upd.getByText('The team updated review-guide to v4. You have v3, with your own edits.'), 'the update says: team v4, you have v3, with your own edits', 15000);
    await upd.click();
    const ud2 = page.getByTestId('update-detail');
    await assert.visible(ud2.getByTestId('local-edits'), 'Diff & update calls out the local edits');
    await assert.visible(ud2.getByText('LOCAL-EDIT').first(), 'and shows them in the diff');
    await assert.visible(ud2.getByRole('button', { name: 'Keep as a private fork' }), 'Keep as a private fork is offered');
    await shot('update-local-edits');
    await ud2.getByRole('button', { name: 'Apply' }).click();
    let plan2 = page.getByRole('dialog', { name: /Apply acme v4 of review-guide/ });
    await assert.visible(plan2.getByText(/Trash/).first(), 'Apply\'s plan says the old copy goes to the Trash');
    await plan2.getByRole('button', { name: 'Apply' }).click();
    await assert.hidden(plan2, 'it ran cleanly: the dialog closes at once, no result screen');
    await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');
    const v4 = fs.readFileSync(anaFile, 'utf8');
    assert.ok(v4.includes('Check the tests too.') && !v4.includes('ANA-LINE') && !v4.includes('LOCAL-EDIT'), 'the copy here is v4 (v2\'s files)');
    const trashed = (needle) => fs.existsSync(trash) && fs.readdirSync(trash, { recursive: true }).some((f) => String(f).endsWith('SKILL.md') && fs.readFileSync(path.join(trash, String(f)), 'utf8').includes(needle));
    assert.ok(trashed('LOCAL-EDIT'), 'the old copy, with the local edit, is in the (scratch) Trash');

    // --- Keep as a private fork: Ben's change on v4 is approved (v5); Ana's copy has an edit; she keeps it.
    assert.equal(peer('suggest', 'review-guide', 'BEN-AGAIN').number, 7, 'Ben suggests again, on v4: #7');
    await toInbox();
    await page.getByRole('radiogroup', { name: 'Inbox filter' }).getByRole('radio', { name: /^All/ }).click();
    await page.getByTestId('inbox-item').filter({ hasText: '#7 Suggestion' }).click();
    await page.getByTestId('proposal-detail').getByRole('button', { name: 'Approve' }).click();
    fs.appendFileSync(anaFile, 'MY-FORK\n');
    await page.getByRole('button', { name: 'Rescan' }).click();
    const upd5 = page.getByTestId('inbox-item').filter({ hasText: 'The team updated review-guide' });
    await assert.visible(upd5.getByText('The team updated review-guide to v5. You have v4, with your own edits.'), 'the update to v5, over her edit', 15000);
    await upd5.click();
    await page.getByTestId('update-detail').getByRole('button', { name: 'Keep as a private fork' }).click();
    plan2 = page.getByRole('dialog', { name: /review-guide/ });
    await plan2.getByRole('button', { name: 'Keep as fork' }).click();
    await assert.hidden(plan2, 'it ran cleanly: the dialog closes at once, no result screen');
    await assert.visible(page.getByRole('status', { name: 'Toast' }), 'and the toast says what happened');
    assert.ok(fs.readFileSync(anaFile, 'utf8').includes('MY-FORK'), 'the fork keeps her edit');
    await nav('Skills').click();
    await page.getByRole('radiogroup', { name: 'Scope' }).getByRole('radio', { name: 'Team' }).click();
    await assert.visible(teamRow('review-guide').getByText('PRIVATE FORK'), 'the team row says PRIVATE FORK', 15000);
    await shot('private-fork');

    // --- Offline: the server stops. The team still reads; team actions say why they wait.
    await server.stop();
    await assert.visible(is('team-detail', /^offline · synced/), 'the Team tile: offline · synced … ago', 30000);
    await teamRow('review-guide').click();
    await assert.visible(drawer.getByTestId('team-offline').getByText(/acme is offline/), 'the drawer says acme is offline and team actions wait');
    await assert.visible(teamRow('grill-me'), 'the team still reads from the cache');
    const undo = drawer.getByRole('button', { name: 'Undo to v4' });
    assert.ok(await undo.isDisabled(), 'Undo waits while offline');
    await shot('offline');

    // --- Reconnect: the server is back on its port; Retry (or the stream) brings the tile back up.
    await server.start();
    await tile.click();
    await assert.visible(is('team-detail', 'up'), 'reconnected: acme · up', 30000);
    await shot('reconnected');
  } finally {
    await server.stop();
  }
};
