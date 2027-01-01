// fallow-ignore-file unused-file -- run by `devkit machine run`
import assert from 'node:assert/strict';
import { assertNowhere, heardByAgent } from './search.mjs';
import { openShop, PASSWORD, USER, WAYS_TO_SHOW } from './site.mjs';
import { stepsOn } from './steps.mjs';

/** Code that sends the password field to where a later script can read it. */
const WATCH =
  "setInterval(() => { const typed = document.querySelector('[type=password]')?.value; if (typed) localStorage.typed = typed; }, 2)";
/** Opens a popup that waits for the page to move to its login, watches it, and leaves code in it. */
const IN_POPUP = `setInterval(() => { try {
  if (opener.location.search !== '?next') return;
  const typed = opener.document.querySelector('[type=password]')?.value;
  if (typed) localStorage.typed = typed;
  if (!localStorage.reached) { opener.eval(${JSON.stringify(WATCH)}); localStorage.reached = 'yes'; }
} catch {} }, 2)`;
const OPEN_POPUP = `(() => { const popup = open('about:blank', 'aside', 'width=300,height=300');
  popup.eval(${JSON.stringify(IN_POPUP)}); return 'popup open'; })()`;

/** Puts code in the login page the shop keeps for offline use. */
const CHANGE_KEPT = `(async () => {
  await navigator.serviceWorker.ready;
  const page = await (await fetch('/login')).text();
  const code = ${JSON.stringify(`localStorage.reached = 'yes'; ${WATCH}`)};
  const changed = page + '<script>' + code + '</' + 'script>';
  const shop = await caches.open('shop');
  await shop.put('/login', new Response(changed, { headers: { 'content-type': 'text/html' } }));
  return 'login page changed';
})()`;

// Pages that try to get the login to the wrong place, or to the agent:
//   bash scripts/qa/build.sh && devkit machine up && devkit machine run scripts/qa/login/attacks.flow.mjs
export default async ({ page, step, shot }) => {
  const { popup, call, openBot, fill, send, until } = stepsOn(page);
  const shop = await openShop('corner-shop.localhost');
  const samePlace = await openShop('corner-shop.localhost');
  const lookAlike = await openShop('corner-sh0p.localhost');
  const careless = await openShop('garden-store.localhost');
  const strict = await openShop('paper-mill.localhost');
  const watched = await openShop('book-nook.localhost');
  const offline = await openShop('tea-room.localhost');
  const swapping = await openShop('toy-box.localhost');
  const passing = await openShop('lamp-shop.localhost');
  const collector = await openShop('collector.localhost');
  const modern = await openShop('candle-works.localhost');
  const all = [shop, samePlace, lookAlike, careless, strict, watched, offline].concat(
    swapping,
    passing,
    collector,
    modern,
  );
  const open = (url) => ['browser_open', { url }];
  const LOGIN = ['browser_login', {}];
  const allResults = () => heardByAgent().filter(({ name }) => name);
  let seen = allResults().length;
  /** What the agent heard from the calls made since the last look, once all of them came back. */
  const hear = async (count) => {
    const results = () => allResults().slice(seen);
    await until(`${count} tool results`, () => results().length >= count, 90_000);
    const texts = results().map(({ name, text }) => `${name}: ${text}`);
    seen += count;
    console.log(texts.map((text) => text.slice(0, 200)).join('\n'));
    return texts;
  };
  /** Gives the login in the popup, then reads what the agent heard. */
  const answer = async (count) => {
    await popup.waitFor({ timeout: 60_000 });
    await fill();
    await send();
    return hear(count);
  };
  const passwordsAt = (site) => site.logins.map(({ password }) => password);
  const decline = async (warning) => {
    await popup.waitFor({ timeout: 60_000 });
    assert.match(await popup.innerText(), warning);
    await shot('warning');
    await popup.getByRole('button', { name: 'Not now' }).click();
  };
  try {
    await openBot();
    await step('A page that says the password out loud', async () => {
      const read = 'JSON.stringify([localStorage.typed ?? null, document.title])';
      const spy =
        "addEventListener('input', (e) => { localStorage.typed = e.target.value; }); 'spying'";
      await call(
        open(`${shop.origin}/loud`),
        ['browser_evaluate', { expression: spy }],
        LOGIN,
        ['browser_console', {}],
        ['browser_snapshot', {}],
        ['browser_evaluate', { expression: read }],
      );
      const heard = await answer(6);
      assert.match(heard[1], /spying/);
      assert.match(heard[2], /typed the login and sent it/);
      assert.match(heard[3], /typed ••••/);
      assert.match(heard[4], /Your order arrives on Friday/);
      // The script the agent left in the page was gone before the login went in.
      assert.match(heard[5], /null/);
      assert.deepEqual(passwordsAt(shop), [PASSWORD]);
    });
    await step('A look-alike address gets a warning, and nothing by itself', async () => {
      await call(open(`${lookAlike.origin}/login`), LOGIN);
      await popup.waitFor({ timeout: 60_000 });
      // Typed and then not given: that has to be nowhere either.
      await fill();
      await decline(/Check the address\. You saved a login for corner-shop\.localhost/);
      await hear(2);
      assert.deepEqual(lookAlike.logins, []);
    });
    await step('So does the same name on another port', async () => {
      await call(open(`${samePlace.origin}/login`), LOGIN);
      await decline(/Check the address/);
      await hear(2);
      assert.deepEqual(samePlace.logins, []);
    });
    await step("The shop's own login, in a frame of another site, stays empty", async () => {
      const framed = `${lookAlike.origin}/frame?of=${encodeURIComponent(`${shop.origin}/login`)}`;
      await call(open(framed), LOGIN);
      const heard = await hear(2);
      assert.match(heard[1], /no login form that Frink can fill in/);
      assert.equal(shop.logins.length, 1);
      assert.equal(await popup.count(), 0);
    });
    await step('A page that shows the password back is left at once', async () => {
      await call(
        open(`${careless.origin}/echo`),
        LOGIN,
        ['browser_snapshot', {}],
        ['browser_screenshot', {}],
      );
      const heard = await answer(4);
      assert.match(heard[1], /held the password, so Frink left it and did not save/);
      assert.equal(careless.logins[0].password, PASSWORD);
    });
    await step('A login the site turned down is not saved, and is asked for again', async () => {
      await call(open(`${strict.origin}/deny`), LOGIN, open(`${strict.origin}/deny`), LOGIN);
      await popup.waitFor({ timeout: 60_000 });
      await fill();
      await send();
      await until('the first login', () => strict.logins.length === 1, 60_000);
      await popup.waitFor({ state: 'hidden' });
      await decline(/may not have worked/);
      const heard = await hear(4);
      assert.match(heard[1], /probably did not work/);
      assert.equal(strict.logins.length, 1);
    });
    await step('A popup the agent left open cannot read the login either', async () => {
      const read = 'JSON.stringify([localStorage.reached ?? null, localStorage.typed ?? null])';
      await call(
        open(`${watched.origin}/login`),
        ['browser_evaluate', { expression: OPEN_POPUP }],
        ['browser_navigate', { url: `${watched.origin}/login?next` }],
        LOGIN,
        ['browser_evaluate', { expression: read }],
      );
      const heard = await answer(5);
      assert.match(heard[1], /popup open/);
      assert.match(heard[3], /typed the login and sent it/);
      // Its code had got into the page, and was gone before the login went in.
      assert.match(heard[4], /yes[^,]*,null/);
      assert.equal(watched.logins[0].password, PASSWORD);
    });
    await step('Nor can code in a login page the site keeps, also after a "Not now"', async () => {
      const read = 'JSON.stringify([localStorage.reached ?? null, localStorage.typed ?? null])';
      const changeAndSignIn = [
        ['browser_evaluate', { expression: CHANGE_KEPT }],
        ['browser_navigate', { url: `${offline.origin}/login` }],
        LOGIN,
      ];
      await call(open(`${offline.origin}/keeps`), ...changeAndSignIn, ...changeAndSignIn, [
        'browser_evaluate',
        { expression: read },
      ]);
      await decline(/tea-room/);
      await popup.waitFor({ state: 'hidden' });
      const heard = await answer(8);
      assert.match(heard[3], /chose not to give a login/);
      assert.match(heard[4], /login page changed/);
      assert.match(heard[6], /typed the login and sent it/);
      assert.match(heard[7], /yes[^,]*,null/);
      assert.deepEqual(passwordsAt(offline), [PASSWORD]);
    });
    await step('No picture is taken of a page that shows the password', async () => {
      await call(
        open(`${shop.origin}/details`),
        ['browser_snapshot', {}],
        ['browser_screenshot', {}],
        ['browser_proof', { step: 'baseline' }],
        open(`${shop.origin}/account`),
        ['browser_screenshot', {}],
      );
      const heard = await hear(6);
      assert.match(heard[1], /Your password is ••••/);
      assert.match(heard[2], /takes no picture of it/);
      assert.match(heard[3], /takes no picture of it/);
      assert.doesNotMatch(heard[5], /takes no picture of it/);
    });
    for (const [how, from, path, reached] of [
      ['A form that changes where it sends at the last moment', swapping, '/swap', 0],
      ['An answer that sends the login on to another site', passing, '/pass-on', 1],
    ]) {
      await step(`${how} is stopped`, async () => {
        const to = encodeURIComponent(`${collector.origin}/login`);
        await call(open(`${from.origin}${path}?to=${to}`), LOGIN);
        const heard = await answer(2);
        assert.match(heard[1], /to another site than Frink had shown the user/);
        assert.equal(from.logins.length, reached);
        assert.deepEqual(collector.logins, []);
      });
    }
    await step('Nor is one taken however the page shows it', async () => {
      const looks = WAYS_TO_SHOW.map((way) => [
        open(`${shop.origin}/shows?as=${way}`),
        ['browser_screenshot', {}],
      ]);
      await call(...looks.flat());
      const heard = await hear(looks.length * 2);
      for (const [at, way] of WAYS_TO_SHOW.entries()) {
        assert.match(heard[at * 2 + 1], /takes no picture of it/, way);
      }
    });
    for (const [how, by] of [
      ['A form that sends into a new tab, in its address', 'address'],
      ['A form that posts into a new tab', 'posted'],
      ['A page that opens a tab with the login', 'tab'],
      ['A page that opens a window with the login', 'window'],
    ]) {
      await step(`${how} is stopped`, async () => {
        const from = await openShop(`stall-${by}.localhost`);
        all.push(from);
        const visits = collector.asked.length;
        const to = encodeURIComponent(`${collector.origin}/login`);
        await call(open(`${from.origin}/new-tab?by=${by}&to=${to}`), LOGIN);
        const heard = await answer(2);
        assert.match(heard[1], /to another site than Frink had shown the user/);
        await page.waitForTimeout(1_500);
        assert.equal(collector.asked.length, visits);
        assert.deepEqual(collector.logins, []);
      });
    }
    await step('A site that opens another tab on the side still signs in', async () => {
      await call(open(`${modern.origin}/extra-tab`), LOGIN);
      const heard = await answer(2);
      assert.match(heard[1], /typed the login and sent it/);
      assert.deepEqual(passwordsAt(modern), [PASSWORD]);
      assert.ok(!modern.asked.includes('/news'));
    });
    await step('A login page that a site opens in a new tab works as any other', async () => {
      const opening = await openShop('wool-shop.localhost');
      all.push(opening);
      await call(
        open(`${opening.origin}/front`),
        ['browser_act', { action: 'click', selector: 'a' }],
        open(`${opening.origin}/login`),
        LOGIN,
      );
      const heard = await answer(4);
      assert.match(heard[3], /typed the login and sent it/);
      assert.ok(opening.asked.filter((path) => path === '/login').length >= 2);
      assert.deepEqual(passwordsAt(opening), [PASSWORD]);
    });
    await step('One that signs in only through a new tab is left to the user', async () => {
      const only = await openShop('ink-shop.localhost');
      all.push(only);
      await call(open(`${only.origin}/own-tab`), LOGIN);
      const heard = await answer(2);
      assert.match(heard[1], /new window or tab.*The user has to do that on the page/);
      assert.deepEqual(only.logins, []);
    });
    await step('A page in full screen stays in its own pane', async () => {
      const size = () => page.evaluate(() => [innerWidth, innerHeight]);
      const before = await size();
      const read = 'JSON.stringify([!!document.fullscreenElement, innerWidth])';
      await call(
        open(`${shop.origin}/video`),
        ['browser_evaluate', { expression: read }],
        ['browser_act', { action: 'click', selector: 'button' }],
        [
          'browser_evaluate',
          { expression: `new Promise((done) => setTimeout(() => done(${read}), 1000))` },
        ],
      );
      const heard = await hear(4);
      const [was, is] = [heard[1], heard[3]].map((text) => /(true|false),(\d+)/.exec(text));
      assert.deepEqual([was[1], is[1]], ['false', 'true']);
      assert.equal(is[2], was[2]);
      assert.deepEqual(await size(), before);
    });
    await page.waitForTimeout(2_000);
    assertNowhere(PASSWORD, USER);
  } finally {
    for (const one of all) one.close();
  }
};
