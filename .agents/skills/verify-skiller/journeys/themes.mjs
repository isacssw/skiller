// Themes: Settings › General › Theme changes the whole app at once and is kept across a relaunch. For each theme, the
// key screens: Skills, a skill's drawer with a quick test's score, the agent chat, and the picker itself. The quick
// test and the chat run once on the scripted agent; later themes show the same state in their colours.
const THEMES = (process.env.VERIFY_THEMES ?? 'slasher,final-girl,creature,midnight').split(',');
import { fadedText } from './contrast.mjs';
import { openSkills } from './nav.mjs';

const VOID = { slasher: '#09090b', 'final-girl': '#0d0707', creature: '#060a07', midnight: '#06090f' };

export default async ({ page, assert, shot, relaunch }) => {
  const places = () => page.getByRole('navigation', { name: 'Places' });
  const table = () => page.getByRole('table', { name: 'Skills' });
  const detail = () => page.getByRole('complementary', { name: 'Skill detail' });
  const voidNow = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-void').trim());
  await openSkills(page);
  await assert.visible(page.getByTestId('skills-strip'), 'Skills is open');
  assert.equal(await voidNow(), VOID.slasher, 'a new install wears Slasher, the default');

  const settle = () => page.waitForTimeout(900);
  // No text faded below AA in what this theme shows (contrast.mjs).
  const readable = async (where) => {
    const faded = await page.evaluate(fadedText);
    assert.ok(faded.length === 0, `${where}: no faded text under AA${faded.length ? ` (${faded.join('; ')})` : ''}`);
  };
  let ran = false;
  for (const theme of THEMES) {
    await page.getByRole('button', { name: 'Settings' }).click();
    const picker = page.getByTestId('theme-picker');
    await assert.visible(picker, `${theme}: Settings › General shows the theme picker`);
    await picker.locator(`[data-theme-id="${theme}"]`).click();
    await page.waitForFunction((v) => getComputedStyle(document.documentElement).getPropertyValue('--color-void').trim() === v, VOID[theme], { timeout: 5000 }).catch(() => {});
    assert.equal(await voidNow(), VOID[theme], `${theme}: one click puts it on the whole app`);
    assert.equal(await picker.locator(`[data-theme-id="${theme}"]`).getAttribute('aria-checked'), 'true', `${theme}: and the picker marks it`);
    await settle();
    await shot(`${theme}-settings`);
    await readable(`${theme} settings`);

    await places().getByRole('button', { name: 'Sessions' }).click();
    await assert.visible(page.getByTestId('sessions-answer'), `${theme}: Sessions`);
    await page.locator('[data-session]').first().click();
    await assert.visible(page.getByRole('complementary', { name: 'Session detail' }).getByRole('region', { name: 'Timeline' }), `${theme}: a session`);
    await settle();
    await shot(`${theme}-sessions`);
    await readable(`${theme} sessions`);

    await places().getByRole('button', { name: 'Skills' }).click();
    await assert.visible(table(), `${theme}: Skills`);
    await settle();
    await shot(`${theme}-skills`);
    await readable(`${theme} skills`);

    await table().getByRole('row', { name: 'architect' }).click();
    await detail().getByRole('tab', { name: 'Test' }).click();
    const check = detail().getByTestId('check');
    if (!ran) {
      await check.getByTestId('check-run').click();
      await assert.visible(check.getByTestId('check-score'), `${theme}: the quick test lands a score`, 60000);
      await page.waitForTimeout(250);
      await shot(`${theme}-cut-mid`);
    }
    if (await check.getByTestId('check-unfold').isVisible().catch(() => false)) await check.getByTestId('check-unfold').click();
    await assert.visible(check.getByTestId('check-score'), `${theme}: the drawer shows the score`);
    await settle();
    await shot(`${theme}-drawer-score`);
    await readable(`${theme} drawer-score`);

    const work = detail().getByTestId('work-test');
    if (!ran) {
      await work.getByTestId('work-draft').click();
      await assert.visible(work.getByTestId('work-run'), `${theme}: the agent drafts three tasks`, 30000);
    }
    if (await work.getByTestId('work-chat-link').isVisible().catch(() => false)) await work.getByTestId('work-chat-link').click();
    const chat = work.getByTestId('work-chat');
    await assert.visible(chat, `${theme}: the agent chat opens`);
    if (!ran) {
      await chat.getByLabel('Ask the agent to change the tasks').fill('Ask what I would cut if the launch slipped a week');
      await chat.getByRole('button', { name: 'Ask', exact: true }).click();
      await assert.visible(chat.getByText('Updated task 3: it now checks for one cut and its trade-off.'), `${theme}: the agent answers`, 30000);
    }
    await settle();
    await shot(`${theme}-chat`);
    await readable(`${theme} chat`);
    await page.keyboard.press('Escape');
    ran = true;
  }

  // Kept across a relaunch: the last pick is what the app opens in.
  const last = THEMES.at(-1);
  page = await relaunch();
  await openSkills(page);
  await assert.visible(page.getByTestId('skills-strip'), 'after a relaunch, Skills opens');
  assert.equal(await voidNow(), VOID[last], `and still wears ${last}`);
};
