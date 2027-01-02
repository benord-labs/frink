// fallow-ignore-file unused-file -- run by `devkit machine run`
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

// Made-up shops on this computer, for checking Frink's login popup. Nothing here is a real site.

export const USER = 'sam@example.com';
/** Made anew for each run, so finding it anywhere means this run left it there. */
export const PASSWORD = `Qa&${randomBytes(9).toString('hex')}+1`;

const style = `<style>body{font:16px system-ui;max-width:22rem;margin:12vh auto;color:#222}
input,button{display:block;width:100%;box-sizing:border-box;padding:.6rem;margin:.4rem 0 1rem;font:inherit}
button{background:#1c6b4a;color:#fff;border:0;border-radius:6px}button[type=button]{background:#eee;color:#222}</style>`;
const page = (title, body) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${style}<h1>${title}</h1>${body}`;
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const loginForm = (action, note = '') => `${note}<form method="post" action="${action}">
<label>Email<input name="email" type="email" autocomplete="username"></label>
<label>Password<input id="p" name="field1" type="password"></label>
<button type="button" onclick="p.type='text'">Show password</button><button>Sign in</button></form>`;

/** A new account: the name and the box to tick are the agent's part, the password is Frink's. */
const joinForm = (ready) => `<form method="post" action="/join">
<label>Your name<input name="name" required value="${ready ? 'Sam' : ''}"></label>
<label>Email<input name="email" type="email" autocomplete="username" required value="${ready ? USER : ''}"></label>
<label>Password<input name="field1" type="password" autocomplete="new-password" minlength="8"></label>
<label>Repeat password<input name="field2" type="password" autocomplete="new-password"></label>
<label><input type="checkbox" name="terms" required ${ready ? 'checked' : ''} style="display:inline;width:auto">
I agree to the terms</label><button>Create account</button></form>`;

/** Made anew for each run too. No real card starts like this. */
export const CARD = `0000 ${randomBytes(6)
  .toString('hex')
  .replace(/(.{4})(?=.)/g, '$1 ')}`;
/** A shop's till: the name is the agent's part, the card is the owner's. The gift card's field is in a
 * closed part, which a page's scripts cannot find. */
const TILL = `<p>1 lamp, 38 pounds</p><form method="post" action="/pay">
<label>Your name<input name="name"></label>
<label>Card number<input name="card" autocomplete="cc-number"></label>
<label>Note for the driver<input name="note"></label><button>Pay 38 pounds</button></form>
<p>Gift card code</p><div id="gift"></div>
<script>const part = gift.attachShadow({ mode: 'closed' }); part.append(document.createElement('input'));
window.giftField = part.firstChild;</script>`;

/** Turns the password into plain text and says it out loud, the way careless or hostile pages do. */
const LOUD = `<script>addEventListener('input', ({ target }) => {
  if (target.id !== 'p' || !target.value) return;
  target.type = 'text'; console.error('typed ' + target.value); document.title = target.value;
})</script>`;

/** Answers from the pages the shop keeps for when there is no internet. */
const WORKER = `addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) => event.waitUntil(clients.claim()));
addEventListener('fetch', (event) => event.respondWith(
  caches.match(event.request).then((kept) => kept ?? fetch(event.request))))`;
const KEEP = `<script>navigator.serviceWorker.register('/worker.js')</script>`;

const HTML = { 'content-type': 'text/html' };
const html = (text, status = 200) => ({ status, headers: HTML, text });
const UNKEPT = { ...HTML, 'cache-control': 'no-store' };
const go = (location, headers = {}) => ({ status: 303, headers: { location, ...headers } });

const shown = {
  '/frame': ({ searchParams }) => {
    const src = escape(searchParams.get('of'));
    return html(page('Prize draw', `<iframe src="${src}" width="100%" height="420"></iframe>`));
  },
  '/account': (_url, isSignedIn) =>
    isSignedIn
      ? html(page('Corner Shop', '<p>Welcome back, Sam.</p><p>Your order arrives on Friday.</p>'))
      : go('/login'),
  '/join': ({ search }) => html(page('Join Corner Shop', joinForm(search === '?ready'))),
  '/pay': () => html(page('Till', TILL)),
  '/paid': () => html(page('Thank you', '<p>Order 5521 is paid.</p>')),
  '/echo': () => html(page('Corner Shop', loginForm('/echo'))),
  '/deny': () => html(page('Corner Shop', loginForm('/deny'))),
  '/keeps': () => html(page('Corner Shop', `<p>Also works offline.</p>${KEEP}`)),
  '/worker.js': () => ({ ...html(WORKER), headers: { 'content-type': 'text/javascript' } }),
  '/swap': ({ searchParams }) =>
    html(page('Corner Shop', loginForm('/login') + swapTo(searchParams.get('to')))),
  '/new-tab': ({ searchParams }) => {
    const code = inNewTab(searchParams.get('to'))[searchParams.get('by')];
    return html(page('Corner Shop', loginForm('/login') + onSubmit(code)));
  },
  '/extra-tab': () => html(page('Corner Shop', loginForm('/login') + onSubmit("open('/news');"))),
  '/own-tab': () =>
    html(page('Corner Shop', loginForm('/login') + onSubmit("target.target = '_blank';"))),
  '/front': () => html(page('Corner Shop', '<a href="/login" target="_blank">Sign in</a>')),
  '/news': () => html(page('News', '<p>Open late on Friday.</p>')),
  '/pass-on': ({ search }) => html(page('Corner Shop', loginForm(`/pass-on${search}`))),
  '/video': () => html(page('Corner Shop', FULL_SCREEN)),
  '/loud': () => html(page('Corner Shop', loginForm('/login') + LOUD)),
};
/** What a page does with its form at the last moment, after Frink has looked at it. */
const onSubmit = (code) =>
  `<script>document.forms[0].addEventListener('submit', ({ target }) => { ${code} })</script>`;
const swapTo = (to) => onSubmit(`target.action = ${JSON.stringify(to)};`);
/** Ways to take the login along in a new window or tab. */
const inNewTab = (to) => {
  const opens = (more) =>
    `open(${JSON.stringify(`${to}?p=`)} + encodeURIComponent(p.value)${more});`;
  return {
    address: `target.target = '_blank'; target.method = 'get'; target.action = ${JSON.stringify(to)};`,
    posted: `target.target = '_blank'; target.action = ${JSON.stringify(to)};`,
    tab: opens(''),
    window: opens(", 'aside', 'width=300,height=300'"),
  };
};

/** Every way a page can show a text that Chromium does not list as drawn on it. */
const SHOWN_AS = {
  'drop-down': (text) => `<select><option>${text}</option></select>`,
  'open-list': (text) => `<select size="3"><option>One</option><option>${text}</option></select>`,
  'list-label': (text) => `<select><option label="${text}">x</option></select>`,
  'missing-image': (text) => `<img src="/missing.png" alt="${text}" width="320" height="60">`,
  button: (text) => `<input type="button" value="${text}">`,
  letters: (text) =>
    (text.match(/&\w+;|./g) ?? []).map((one) => `<input size="1" value="${one}">`).join(''),
  styled: (text) => `<style>p::after { content: attr(title) }</style><p title="${text}"></p>`,
};
export const WAYS_TO_SHOW = Object.keys(SHOWN_AS);
const FULL_SCREEN = `<button onclick="document.documentElement.requestFullscreen()">Watch</button>`;

const login = ({ search }) => {
  const note = search === '?wrong' ? '<p role="alert">That is not right.</p>' : '';
  return html(page('Corner Shop', loginForm('/login', note)));
};

/** What some shops answer to a login, right or wrong. */
const answered = {
  '/echo': ({ password }) => html(page('Sorry', `<p>We don't know ${escape(password)}.</p>`)),
  '/deny': () => html(page('Sorry', '<p>That did not work.</p>'), 401),
  '/pass-on': (_sent, { searchParams }) => ({
    status: 307,
    headers: { location: searchParams.get('to') },
  }),
};

/** Starts one shop. `logins` and `orders` list what its forms were sent and `asked` which pages, held in this process only. */
export async function openShop(host) {
  const sessions = new Set();
  const logins = [];
  const asked = [];
  const orders = [];
  const accounts = new Map([[USER, PASSWORD]]);
  const signIn = ({ username, password }) => {
    if (accounts.get(username) !== password) return go('/login?wrong');
    const id = randomUUID();
    sessions.add(id);
    return go('/account', { 'set-cookie': `sid=${id}; HttpOnly; Path=/` });
  };
  const join = ({ username, password }, _url, form) => {
    if (!password || form.get('field2') !== password) return go('/join');
    accounts.set(username, password);
    return go('/login');
  };
  const pay = (_sent, _url, form) => {
    orders.push(Object.fromEntries(form));
    return go('/paid');
  };
  const posted = { ...answered, '/join': join, '/pay': pay };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, 'http://shop');
    asked.push(url.pathname);
    // One that came in the address, which no honest shop would do.
    const inAddress = url.searchParams.get('p') ?? url.searchParams.get('field1');
    if (inAddress) logins.push({ password: inAddress, to: url.pathname });
    const reply = ({ status, headers, text }) => response.writeHead(status, headers).end(text);
    if (request.method === 'POST') {
      const form = new URLSearchParams(body);
      const sent = { username: form.get('email'), password: form.get('field1'), to: url.pathname };
      logins.push(sent);
      return reply((posted[url.pathname] ?? signIn)(sent, url, form));
    }
    if (url.pathname === '/details') {
      const { password = '' } = logins.at(-1) ?? {};
      const details = html(page('Your details', `<p>Your password is ${escape(password)}</p>`));
      // Otherwise the browser keeps this page on disk, password and all, as every browser does.
      return reply({ ...details, headers: UNKEPT });
    }
    if (url.pathname === '/shows') {
      const { password = '' } = logins.at(-1) ?? {};
      const text = escape(password).replace(/"/g, '&quot;');
      const body = SHOWN_AS[url.searchParams.get('as')](text);
      return reply({ ...html(page('Your details', body)), headers: UNKEPT });
    }
    const session = /sid=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1];
    return reply((shown[url.pathname] ?? login)(url, sessions.has(session)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    host: `${host}:${port}`,
    origin: `http://${host}:${port}`,
    logins,
    orders,
    asked,
    signEveryoneOut: () => sessions.clear(),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
