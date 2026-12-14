// An installed alpha hears about the next one: the sidebar card says a newer Skiller is out, Settings carries a dot,
// Download turns the card into Restart to update, and a dismissed card stays gone. Needs a newer release on a local
// feed and a packaged app at an older version:
//   node <scratch>/feed.mjs 47615 0.1.0-alpha.2        (a releases list on 127.0.0.1 with a dmg and SHA256SUMS)
//   electron-builder --mac dir --arm64 -c.extraMetadata.version=0.1.0-alpha.1 -c.directories.output=<scratch>
//   VERIFY_UPDATES_FEED=http://127.0.0.1:47615/releases control-skiller.mjs drive journeys/updates.mjs --app <scratch>/mac-arm64/Skiller.app
// The updater first checks 15 seconds after launch. Never clicks Restart to update.
export default async ({ page, assert, shot }) => {
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  // Before this change the sidebar already named the version (the compact update row); wait for either.
  await sidebar.getByText(/0\.1\.0-alpha\.2/).first().waitFor({ timeout: 45_000 }).catch(() => {});
  await shot('sidebar-available');
  const notice = page.getByRole('region', { name: 'Update notice' });
  await assert.visible(notice.getByText('Skiller 0.1.0-alpha.2 is out'), 'the card says a newer Skiller is out', 5_000);
  await assert.visible(sidebar.getByTestId('settings-update-dot'), 'Settings carries a dot while an update waits', 2_000);

  await notice.getByRole('button', { name: 'Download' }).click({ timeout: 5_000 }).catch(() => {});
  await assert.visible(notice.getByRole('button', { name: 'Restart to update' }), 'after the download the card offers Restart to update', 30_000);
  await assert.visible(notice.getByText('Skiller 0.1.0-alpha.2 is ready'), 'and says the update is ready', 2_000);
  await shot('sidebar-ready');

  await notice.getByRole('button', { name: 'Dismiss' }).click({ timeout: 5_000 }).catch(() => {});
  await assert.hidden(notice, 'Dismiss hides the card', 3_000);
  await assert.visible(sidebar.getByTestId('settings-update-dot'), 'the Settings dot stays until the update is installed', 2_000);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General' }).click();
  const about = page.getByRole('region', { name: 'About' }).getByLabel('App updates');
  await assert.visible(about.getByText('Skiller 0.1.0-alpha.1'), 'About names the installed alpha');
  await assert.visible(about.getByRole('button', { name: 'Restart to update' }), 'Settings › General offers Restart to update');
  await shot('settings');
};
