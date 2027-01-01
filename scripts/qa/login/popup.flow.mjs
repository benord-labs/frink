// fallow-ignore-file unused-file -- run by `devkit machine run`
import assert from 'node:assert/strict';
import { assertNowhere } from './search.mjs';
import { openShop, PASSWORD, USER } from './site.mjs';
import { stepsOn } from './steps.mjs';

// Typed once in the popup, used again by itself, and gone once deleted:
//   bash scripts/qa/build.sh && devkit machine up && devkit machine run scripts/qa/login/popup.flow.mjs
export default async ({ page, step }) => {
  const { popup, say, openBot, fill, send, until } = stepsOn(page);
  const shop = await openShop('corner-shop.localhost');
  const ask = () => say(`When does my order arrive? Sign in at ${shop.origin}/account`);
  const replies = () => page.getByText('Your order arrives on Friday.').count();
  try {
    await openBot();
    await step('Pip meets a login and asks for it in a popup', async () => {
      await ask();
      await popup.waitFor({ timeout: 60_000 });
      assert.match(await popup.innerText(), new RegExp(`Sign in to ${shop.host}`));
    });
    await step('The login is typed into Frink, not into the chat', fill);
    await step('Frink fills in the site, and Pip goes on', async () => {
      const before = await replies();
      await send();
      await until('the first answer', async () => (await replies()) > before);
      assert.deepEqual(shop.logins, [{ username: USER, password: PASSWORD, to: '/login' }]);
    });
    const usedAt = Date.now();
    const saved = page.getByRole('listitem').filter({ hasText: shop.host });
    const openSettings = async () => {
      await page.keyboard.press('Meta+,');
      await page.getByRole('button', { name: 'Permissions' }).first().click();
    };
    const closeSettings = () => page.getByRole('button', { name: 'Close settings' }).click();
    await step('It is in the list of saved logins, without the password', async () => {
      await openSettings();
      await saved.getByText(USER).waitFor();
      await saved.scrollIntoViewIfNeeded();
    });
    // Asked again within a minute, a site counts as having refused the login.
    await closeSettings();
    await page.waitForTimeout(Math.max(0, 61_000 - (Date.now() - usedAt)));
    await openBot();
    await step('Signed out again: Pip signs in by herself, with no popup', async () => {
      shop.signEveryoneOut();
      const before = await replies();
      await ask();
      await until('the second answer', async () => (await replies()) > before);
      assert.equal(shop.logins.length, 2);
      assert.equal(await popup.count(), 0);
    });
    await step('Deleted from the list', async () => {
      await openSettings();
      await page.getByRole('button', { name: `Delete the login for ${shop.host}` }).click();
      await saved.waitFor({ state: 'detached' });
    });
    await closeSettings();
    await openBot();
    await step('So she has to ask again', async () => {
      shop.signEveryoneOut();
      await ask();
      await popup.waitFor({ timeout: 60_000 });
    });
    await popup.getByRole('button', { name: 'Not now' }).click();
    await popup.waitFor({ state: 'detached' });
    assert.equal(shop.logins.length, 2);
    await page.waitForTimeout(2_000);
    assertNowhere(PASSWORD, USER);
  } finally {
    shop.close();
  }
};
