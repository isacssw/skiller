// How a user reaches the views that left the sidebar: a skill's Map tab opens its map; a skill's Check tab holds the
// Deep check, whose Studio leads back to the list of deep checks. Shared by the journeys (not a journey itself).

/** Your own row of `skill` in Skills (with a team connected, its team row has the same name). */
const ownRow = (page, skill) => page.getByRole('table', { name: 'Skills' }).locator(`tbody tr[aria-label="${skill}"]:not([data-testid="team-row"])`).first();

/** Skills › <skill> › Map › Open map; then, given an entry, picks it in the Map picker. */
export async function openMap(page, entry, skill = 'bald-mode') {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  await ownRow(page, skill).click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await detail.getByRole('tab', { name: 'Map' }).click();
  await detail.getByRole('button', { name: 'Open map', exact: true }).click();
  await page.getByTestId('workflow-summary').waitFor({ timeout: 15000 });
  if (entry && entry !== skill) await page.getByRole('combobox', { name: 'Map' }).selectOption(entry);
}

/** Back from a map or a deep check to Skills, by the view bar. */
export async function back(page) {
  await page.getByTestId('view-back').click();
}

/** Skills › <skill> › Check, where its Deep check section is. */
export async function openCheck(page, skill) {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Skills' }).click();
  await ownRow(page, skill).click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await detail.getByRole('tab', { name: 'Check' }).click();
  return detail;
}

/** The list of deep checks (suites and runs): a covered skill's Check tab › Suite › ← All deep checks. */
export async function openDeepChecks(page, skill = 'deslop') {
  const detail = await openCheck(page, skill);
  await detail.getByLabel('Suites covering this skill').getByRole('button', { name: 'Suite', exact: true }).first().click();
  await page.getByRole('button', { name: '← All deep checks' }).click();
  await page.getByRole('region', { name: 'Suites' }).waitFor({ timeout: 15000 });
}
