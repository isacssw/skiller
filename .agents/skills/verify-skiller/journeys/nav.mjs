const place = (page, name) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true });

/** Skills, from wherever the app opened: with session logs it opens on Sessions. */
export async function openSkills(page) {
  await place(page, 'Skills').click();
  await page.getByTestId('skill-summary').or(page.getByTestId('skills-empty')).first().waitFor();
}

export async function openCheck(page, skill) {
  await place(page, 'Skills').click();
  await page.getByRole('table', { name: 'Skills' }).locator(`tbody tr[aria-label="${skill}"]:not([data-testid="team-row"])`).first().click();
  const detail = page.getByRole('complementary', { name: 'Skill detail' });
  await detail.getByRole('tab', { name: 'Test', exact: true }).click();
  return detail;
}

export async function openTests(page) {
  await place(page, 'Tests').click();
  await page.getByRole('heading', { name: 'Tests', exact: true }).waitFor();
}
