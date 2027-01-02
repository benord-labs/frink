// fallow-ignore-file unused-file -- run by `devkit machine run`
import assert from 'node:assert/strict';
import { assertNowhere, heardByAgent } from './search.mjs';
import { openShop, USER } from './site.mjs';
import { stepsOn } from './steps.mjs';

// A new account: the owner has Frink make the password, and no agent ever sees it.
//   bash scripts/qa/build.sh && devkit machine up && devkit machine run scripts/qa/login/sign-up.flow.mjs
export default async ({ page, step, shot }) => {
  const { popup, call, openBot, until } = stepsOn(page);
  const shop = await openShop('corner-shop.localhost');
  const JOIN = ['browser_login', { newPassword: true }];
  const open = (path) => ['browser_open', { url: `${shop.origin}${path}` }];
  const heard = (text) => () => heardByAgent().some((one) => one.text?.includes(text));
  let made = '';
  try {
    await openBot();
    await step('The form still misses things, so nobody is asked yet', async () => {
      await call(open('/join'), JOIN);
      await until('the answer', heard('Fill in everything except the password'));
      assert.equal(await popup.count(), 0);
    });
    await step('Once it is filled in, Frink asks for a new password', async () => {
      await call(open('/join?ready'), JOIN, ['browser_snapshot', {}]);
      await popup.waitFor({ timeout: 60_000 });
      assert.match(await popup.innerText(), new RegExp(`Choose a password for ${shop.host}`));
      assert.equal(await popup.getByLabel('Email or username').count(), 0);
      await shot('new-password');
    });
    await step('Frink makes a strong one', async () => {
      await popup.getByRole('button', { name: 'Make a strong one' }).click();
      made = await popup.getByLabel('New password').inputValue();
      assert.match(made, /^\w{6}-\w{6}-\w{6}$/);
      await popup.getByRole('checkbox').check();
      await shot('made-one');
    });
    await step('Frink types it twice and sends the form', async () => {
      await popup.getByRole('button', { name: 'Use this password' }).click();
      await until('the answer', heard('typed the new password'));
      assert.deepEqual(shop.logins, [{ username: USER, password: made, to: '/join' }]);
      await shot('account-made');
    });
    await step('The new login is saved, so signing in needs nobody', async () => {
      await call(open('/login'), ['browser_login', {}], ['browser_snapshot', {}]);
      await until('the order', heard('Your order arrives on Friday'));
      assert.equal(shop.logins.at(-1).password, made);
      assert.equal(await popup.count(), 0);
    });
    await page.waitForTimeout(2_000);
    assertNowhere(made, USER);
  } finally {
    shop.close();
  }
};
