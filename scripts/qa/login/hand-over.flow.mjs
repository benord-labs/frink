// fallow-ignore-file unused-file -- run by `devkit machine run`
import assert from 'node:assert/strict';
import { assertNowhere, heardByAgent } from './search.mjs';
import { CARD, openShop } from './site.mjs';
import { stepsOn } from './steps.mjs';

// The owner pays on the page themselves, and no agent can see the card.
//   bash scripts/qa/build.sh && devkit machine up && devkit machine run scripts/qa/login/hand-over.flow.mjs
export default async ({ page, step, shot }) => {
  const { call, openBot, until } = stepsOn(page);
  const shop = await openShop('corner-shop.localhost');
  const popup = page.getByRole('dialog', { name: `Your turn on ${shop.host}` });
  const OPEN = ['browser_open', { url: `${shop.origin}/pay` }];
  const PAY = ['browser_hand_over', { for: 'payment' }];
  const heard = (text) => () => heardByAgent().some((one) => one.text?.includes(text));
  const done = page.getByRole('button', { name: 'I’m done' });
  /** The shop's own page, which Frink shows beside the chat. */
  const till = () =>
    page
      .context()
      .pages()
      .find((one) => one.url().startsWith(shop.origin));
  // `fill` would do, but the recorder's caption shows its text, and so would the video.
  const type = (field, text) =>
    till().evaluate(
      ([name, value]) => (document.querySelector(`[name=${name}]`).value = value),
      [field, text],
    );
  try {
    await openBot();
    await step('Pip fills in the name, and asks the owner for the rest', async () => {
      const name = { action: 'type', selector: '[name=name]', text: 'Sam' };
      await call(OPEN, ['browser_act', name], PAY, ['browser_snapshot', {}]);
      await popup.waitFor({ timeout: 60_000 });
      await shot('your-turn');
    });
    await step('The owner goes to the page and types the card', async () => {
      await popup.getByRole('button', { name: 'Go to the page' }).click();
      await done.waitFor();
      await type('card', CARD);
      await type('note', 'Ring twice');
      await shot('only-you');
    });
    await step('Done too early: what is typed would be seen, so Frink asks', async () => {
      await done.click();
      await page.getByText('What you typed is still on the page').waitFor();
      assert.ok(!heard('see it again')(), 'the agent was let back in');
      await shot('still-typed');
    });
    await step('Nor is it let in when only a closed part of the page holds something', async () => {
      await type('card', '');
      await type('note', '');
      await till().evaluate((text) => (window.giftField.value = text), CARD);
      await done.click();
      await page.waitForTimeout(3_000);
      await page.getByText('What you typed is still on the page').waitFor();
      assert.ok(!heard('see it again')(), 'the agent was let back in');
      await type('card', CARD);
      await type('note', 'Ring twice');
    });
    await step('The owner pays, and hands the page back', async () => {
      await till().evaluate(() => document.forms[0].requestSubmit());
      await until('the payment', () => till().url().endsWith('/paid'));
      assert.deepEqual(shop.orders, [{ name: 'Sam', card: CARD, note: 'Ring twice' }]);
      await done.click();
      await until('the agent to go on', heard('Order 5521 is paid'));
      assert.equal(shop.orders.length, 1);
      await shot('paid');
    });
    await page.waitForTimeout(2_000);
    assertNowhere(CARD, 'Sam');
  } finally {
    shop.close();
  }
};
