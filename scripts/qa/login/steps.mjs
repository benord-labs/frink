// fallow-ignore-file unused-file -- run by `devkit machine run`
import assert from 'node:assert/strict';
import { PASSWORD, USER } from './site.mjs';

/** The ways through Frink's window that both login flows take. */
export function stepsOn(page) {
  const box = page.locator('[role="textbox"][contenteditable="true"]').last();
  const popup = page.getByRole('dialog', { name: /^(Sign in to|Choose a password for) / });
  const say = async (text) => {
    await box.click();
    await page.keyboard.insertText(text);
    await page.keyboard.press('Enter');
  };
  return {
    popup,
    say,
    openBot: async () => {
      await box.waitFor({ timeout: 60_000 });
      await page.getByRole('button', { name: /^Pip/ }).first().click();
      await page.getByText('Pip').first().waitFor();
    },
    openChat: async (project, name) => {
      await box.waitFor({ timeout: 60_000 });
      const chat = page.getByText(name, { exact: true }).first();
      if (!(await chat.isVisible())) await page.getByText(project, { exact: true }).first().click();
      await chat.click();
      await box.waitFor();
    },
    /** Has the scripted agent make these tool calls, one after the other. */
    call: (...calls) => say(`Call these tools: ${JSON.stringify(calls)}`),
    fill: async () => {
      await popup.getByLabel('Email or username').fill(USER);
      // `fill` would do, but the recorder's caption shows its text, and so would the video.
      await popup.getByLabel('Password').evaluate((field, text) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }, PASSWORD);
      assert.equal(await popup.getByLabel('Password').getAttribute('type'), 'password');
      // The made-up shops run on this computer, where saving is not the default.
      await popup.getByRole('checkbox').check();
    },
    send: () => popup.getByRole('button', { name: 'Sign in' }).click(),
    until: async (what, test, ms = 60_000) => {
      const end = Date.now() + ms;
      while (!(await test())) {
        assert.ok(Date.now() < end, `timed out: ${what}`);
        await page.waitForTimeout(200);
      }
    },
  };
}
