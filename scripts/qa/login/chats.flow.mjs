// fallow-ignore-file unused-file -- run by `devkit machine run`
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openCodexModel } from './codex-model.mjs';
import { assertNowhere, filesUnder, profileOfApp } from './search.mjs';
import { openShop, PASSWORD, USER } from './site.mjs';
import { stepsOn } from './steps.mjs';

const CODEX_HOME = resolve('out-qa/codex-home');

/** Without this the app's Codex would use the login of whoever runs the check. */
function assertOwnCodexHome() {
  const running = execFileSync('ps', ['-axEwwo', 'command'], { encoding: 'utf8', maxBuffer: 1e9 });
  const app = running.split('\n').filter((line) => line.includes(`${resolve('out-qa')}/electron`));
  assert.ok(
    app.some((line) => line.includes(`CODEX_HOME=${CODEX_HOME}`)),
    'start the app with CODEX_HOME="$PWD/out-qa/codex-home" devkit machine up',
  );
}

/** What an agent with a shell could do: put the login saved for one site under another. */
function moveSavedLogin(from, to) {
  const db = new DatabaseSync(join(profileOfApp(), 'data/agents.db'));
  const row = db.prepare("SELECT value FROM app_preferences WHERE key = 'browser.logins'").get();
  const { [from]: login, ...rest } = JSON.parse(row.value);
  assert.ok(login, 'no login is saved');
  db.prepare("UPDATE app_preferences SET value = ? WHERE key = 'browser.logins'").run(
    JSON.stringify({ ...rest, [to]: login }),
  );
  db.close();
}

// Ordinary chats, not the bot's: Claude's, then Codex's. Both agents have stopped waiting by the time
// the login is typed, and are started again.
//   bash scripts/qa/build.sh && CODEX_HOME="$PWD/out-qa/codex-home" devkit machine up
//   devkit machine run scripts/qa/login/chats.flow.mjs
export default async ({ page, step }) => {
  assertOwnCodexHome();
  const { popup, say, openChat, fill, send, until } = stepsOn(page);
  const model = await openCodexModel(CODEX_HOME);
  const shop = await openShop('corner-shop.localhost');
  const other = await openShop('garden-store.localhost');
  const theirs = await openShop('paper-mill.localhost');
  const signIn = async (at) => {
    await say(`When does my order arrive? Sign in at ${at.origin}/account`);
    await popup.waitFor({ timeout: 60_000 });
    assert.match(await popup.innerText(), new RegExp(`Sign in to ${at.host}`));
  };
  const stopsWaiting = () =>
    page.getByText('I need your login for this site.').last().waitFor({ timeout: 60_000 });
  const goesOn = async (at) => {
    await fill();
    await send();
    await page.getByText('Your order arrives on Friday').last().waitFor({ timeout: 90_000 });
    assert.deepEqual(at.logins, [{ username: USER, password: PASSWORD, to: '/login' }]);
  };
  try {
    await openChat('QA Fixture', 'Helper agents');
    await step('An ordinary Claude chat meets a login', () => signIn(shop));
    await step('Nobody types it for a while, so Claude ends its turn', stopsWaiting);
    await step('Typed later: Claude starts again and signs in', () => goesOn(shop));
    await step('A saved login moved to another site in the database is not used', async () => {
      moveSavedLogin(shop.origin, theirs.origin);
      await signIn(theirs);
      await popup.getByRole('button', { name: 'Not now' }).click();
      await popup.waitFor({ state: 'detached' });
      assert.equal(theirs.logins.length, 0);
    });
    await openChat('QA Codex', 'Codex model picker');
    await step('The same in a Codex chat', () => signIn(other));
    await step('Codex ends its turn too', stopsWaiting);
    await step('Typed later: Codex starts again and signs in', () => goesOn(other));
    await page.waitForTimeout(2_000);
    await until('Codex to finish', async () => (await popup.count()) === 0);
    assert.ok(model.heard.some((text) => text.includes('typed the login and sent it')));
    assertNowhere(PASSWORD, USER, [...model.heard, ...filesUnder(CODEX_HOME)]);
  } finally {
    for (const one of [model, shop, other, theirs]) one.close();
  }
};
