import { gunzipSync } from 'node:zlib';
import type { IncomingHttpHeaders, RequestListener } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_REQUEST_MAX_BYTES,
  type AppRequestHead,
  appResponseHeadSchema,
  packHead,
  unpackHead,
} from '../../../../shared/lib/mobile-app-link';
import { appStorage, installedApps, saveApp } from '../../apps/installed';
import { startTestApp, type TestApp } from '../../apps/test-app';
import { freshDb } from '../../db/test-utils/fresh-db';
import { createAppForwarder } from './forward';
import { listMobileApps, readMobileAppIcon } from '.';

type Seen = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
const running: TestApp[] = [];
/** As fast as the test runs; the pace itself is tested with the link. */
const forward = createAppForwarder({ spent: () => {}, take: async () => {} });
const TOOLS = { url: '/mcp', auth: 'bearer' as const };
let app: TestApp;

/** Notes what the app was sent, then answers. */
const note =
  (answer: RequestListener): RequestListener =>
  async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { method, url, headers } = request;
    seen.push({ method, url, headers, body: Buffer.concat(chunks).toString() });
    answer(request, response);
  };
const say = (headers: Record<string, string | string[]>, body = '', status = 200) =>
  note((_request, response) => response.writeHead(status, headers).end(body));

async function start(routes: Record<string, RequestListener> = {}): Promise<TestApp> {
  const next = await startTestApp({ routes });
  running.push(next);
  return next;
}

function install(origin: string, more: Partial<Parameters<typeof saveApp>[0]> = {}) {
  saveApp({
    id: 'stockroom',
    name: 'Stockroom',
    description: '',
    page: '/',
    origin,
    icon: null,
    mcp: TOOLS,
    local: null,
    ...more,
  });
}

async function ask(
  head: Partial<AppRequestHead>,
  body = new Uint8Array(),
  signal = new AbortController().signal,
) {
  const id = head.id ?? 'stockroom';
  const origin = installedApps().find((each) => each.id === id)?.origin ?? '';
  const full = { id, origin, method: 'GET' as const, path: '/', headers: [], ...head };
  const response = await forward(packHead(full, body), signal);
  const { head: answer, body: bytes } = unpackHead(new Uint8Array(await response.arrayBuffer()));
  const { status, headers } = appResponseHeadSchema.parse(answer);
  const all = (name: string) => headers.filter(([key]) => key === name).map(([, value]) => value);
  return { status, headers, all, bytes, text: Buffer.from(bytes).toString() };
}

beforeEach(async () => {
  const db = freshDb();
  appStorage.getDatabase = () => db;
  seen.length = 0;
  app = await start({
    '/save': say({ 'content-type': 'application/json' }, '{"saved":true}', 201),
    '/notes?q=blue%20phone': say({ 'content-type': 'text/plain' }, 'blue phone '.repeat(200)),
    '/away': say({ location: 'https://elsewhere.example/sign-in' }, '', 302),
  });
  install(app.origin);
});
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(running.splice(0).map((each) => each.close()));
});

describe('one request to one app', () => {
  it('goes to the app as if from its own page, and comes back whole', async () => {
    const answer = await ask(
      {
        method: 'POST',
        path: '/save',
        headers: [
          ['Host', '127.0.0.1:1'],
          ['Origin', 'http://127.0.0.1:1'],
          ['Referer', 'http://127.0.0.1:1/add'],
          ['Content-Type', 'application/json'],
          ['Cookie', 'theme=dark'],
          ['next-action', 'abc'],
        ],
      },
      Buffer.from('{"name":"Blue phone"}'),
    );
    expect(answer).toMatchObject({ status: 201, text: '{"saved":true}' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/save', body: '{"name":"Blue phone"}' });
    expect(seen[0].headers).toMatchObject({
      host: new URL(app.origin).host,
      origin: app.origin,
      'content-type': 'application/json',
      cookie: 'theme=dark',
      'next-action': 'abc',
    });
    expect(seen[0].headers.referer).toBeUndefined();
  });

  it('never carries a login of Frink’s, or a claim about where it came from', async () => {
    await ask({
      method: 'POST',
      path: '/save',
      headers: [
        ['Authorization', 'Bearer the-pairing-token'],
        ['Proxy-Authorization', 'Basic x'],
        ['X-Frink-Channel', 'channel'],
        ['X-Forwarded-Host', 'elsewhere.example'],
        ['X-Middleware-Subrequest', 'middleware'],
        ['Transfer-Encoding', 'chunked'],
      ],
    });
    const { host: _host, origin: _origin, ...rest } = seen[0].headers;
    expect(JSON.stringify(rest)).not.toMatch(/bearer|basic|channel|elsewhere|middleware|chunked/i);
    expect(Object.keys(rest).filter((name) => !/^(connection|content-length)$/.test(name))).toEqual(
      [],
    );
  });

  it('squeezes plain text for a phone that can read it', async () => {
    const path = '/notes?q=blue%20phone';
    const squeezed = await ask({ path, headers: [['accept-encoding', 'gzip, deflate']] });
    expect(squeezed.all('content-encoding')).toEqual(['gzip']);
    expect(gunzipSync(squeezed.bytes).toString()).toBe('blue phone '.repeat(200));
    expect(squeezed.bytes.length).toBeLessThan(200);
    expect((await ask({ path })).text).toBe('blue phone '.repeat(200));
  });

  it('keeps the app’s cookies usable where there is no https', async () => {
    const cookies = [
      'a=1; Path=/; HttpOnly; Secure; SameSite=Lax',
      'b=2; Domain=app.example; secure',
      '__Host-session=3; Path=/; Secure',
      '__Secure-csrf=4; secure; Max-Age=60',
      'gone=; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'secure=5; Path=/',
      'frink-Host-session=6',
    ];
    const other = await start({ '/in': say({ 'set-cookie': cookies }) });
    install(other.origin, { id: 'other' });
    expect((await ask({ id: 'other', path: '/in' })).all('set-cookie')).toEqual([
      'a=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000',
      'b=2; Max-Age=2592000',
      'frink-Host-session=3; Path=/; Max-Age=2592000',
      'frink-Secure-csrf=4; Max-Age=60',
      'gone=; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'secure=5; Path=/; Max-Age=2592000',
      'frink-frink-Host-session=6; Max-Age=2592000',
    ]);
    const cookie =
      'a=1; frink-Host-session=3;frink-Secure-csrf=4; my-frink-host-x=5; frink-frink-Host-session=6';
    await ask({ path: '/save', headers: [['cookie', cookie]] });
    expect(seen.at(-1)?.headers.cookie).toBe(
      'a=1; __Host-session=3;__Secure-csrf=4; my-frink-host-x=5; frink-Host-session=6',
    );
  });
});

describe('only the app, and only what a page may see', () => {
  it('hands a redirect back and follows none', async () => {
    expect(await ask({ path: '/away' })).toMatchObject({ status: 302 });
    expect((await ask({ path: '/away' })).all('location')).toEqual([
      'https://elsewhere.example/sign-in',
    ]);
    const other = await start({ '/old': say({ location: `${app.origin}/save` }, '', 307) });
    install(other.origin, { id: 'other' });
    expect((await ask({ id: 'other', path: '/old' })).all('location')).toEqual([
      `${app.origin}/save`,
    ]);
    expect(seen.filter(({ url }) => url === '/save')).toEqual([]);
  });

  it('turns the app’s own full address into a path, so the phone stays in the app', async () => {
    let location = '';
    const other = await start({
      '/old': note((_request, response) => response.writeHead(303, { location }).end()),
    });
    install(other.origin, { id: 'other' });
    const { port } = new URL(other.origin);
    for (const [to, path] of [
      [`${other.origin}/new?id=1#top`, '/new?id=1#top'],
      // What Next.js calls a server started on 127.0.0.1.
      [`http://localhost:${port}/new`, '/new'],
      [`${other.origin}//elsewhere.example/x`, '/.//elsewhere.example/x'],
      [`https://localhost:${port}/new`, `https://localhost:${port}/new`],
      ['http://localhost:1/new', 'http://localhost:1/new'],
    ]) {
      location = to;
      expect((await ask({ id: 'other', path: '/old' })).all('location')).toEqual([path]);
    }
  });

  it('sends a path that begins like another site’s address to the app all the same', async () => {
    const path = '//elsewhere.example/x';
    // What the phone's web view makes of the redirect above.
    expect(new URL(`/.${path}`, app.origin).pathname).toBe(path);
    await ask({ path });
    expect(app.requests.map((each) => each.path)).toEqual([path]);
  });

  it('refuses an answer the phone couldn’t read, which would cost it the channel', async () => {
    const other = await start({
      '/odd': say({}, 'odd', 999),
      '/name': say({ [`x-${'a'.repeat(100)}`]: '1' }, 'odd'),
      '/many': say({ 'set-cookie': Array.from({ length: 101 }, (_, i) => `c${i}=1`) }, 'odd'),
      '/long': say({ 'set-cookie': Array.from({ length: 5 }, () => 'x'.repeat(15_000)) }, 'odd'),
    });
    install(other.origin, { id: 'other' });
    for (const path of ['/odd', '/name', '/many', '/long'])
      await expect(ask({ id: 'other', path })).rejects.toMatchObject({ status: 503 });
  });

  it('gives up on an answer that stands still, but not on a quiet live feed', async () => {
    const half = (type: string) =>
      note((_request, response) => {
        response.writeHead(200, { 'content-type': type }).write('data: 1\n\n');
        setTimeout(() => response.end('data: 2\n\n'), 300);
      });
    const other = await start({
      '/feed': half('text/event-stream; charset=utf-8'),
      '/page': half('text/html'),
    });
    install(other.origin, { id: 'other' });
    const impatient = createAppForwarder({ spent: () => {}, take: async () => {} }, 100);
    const whole = async (path: string) => {
      const head = { id: 'other', origin: other.origin, method: 'GET' as const, path, headers: [] };
      const answer = await impatient(packHead(head), new AbortController().signal);
      return Buffer.from(await answer.arrayBuffer()).toString();
    };
    expect(await whole('/feed')).toContain('data: 2');
    await expect(whole('/page')).rejects.toThrow();
  });

  it('waits for a slow link without taking the app for quiet', async () => {
    const big = 'x'.repeat(1024 * 1024);
    const other = await start({ '/big': say({ 'content-type': 'text/plain' }, big) });
    install(other.origin, { id: 'other' });
    let waits = 2;
    const take = () => new Promise<void>((done) => setTimeout(done, waits-- > 0 ? 250 : 0));
    const paced = createAppForwarder({ spent: () => {}, take }, 100);
    const head = { id: 'other', origin: other.origin, method: 'GET' as const, path: '/big' };
    const answer = await paced(packHead({ ...head, headers: [] }), new AbortController().signal);
    const { body } = unpackHead(new Uint8Array(await answer.arrayBuffer()));
    expect(body).toHaveLength(big.length);
  });

  it('says that a live feed is one before the feed has said anything', async () => {
    const other = await start({
      '/feed': (_request, response) =>
        response.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders(),
    });
    install(other.origin, { id: 'other' });
    const head = { id: 'other', origin: other.origin, method: 'GET' as const, path: '/feed' };
    const stop = new AbortController();
    const reader = (
      await forward(packHead({ ...head, headers: [] }), stop.signal)
    ).body!.getReader();
    const { value } = await reader.read();
    expect(unpackHead(value!)).toMatchObject({ head: { status: 200 }, body: { length: 0 } });
    await reader.cancel();
  });

  it.each([
    '/\\elsewhere.example/',
    'http://elsewhere.example/',
    '@elsewhere.example/',
    ':1/',
    '.elsewhere.example/',
    '/../save',
    '/a/%2e%2e/save',
    '/a/..%2fsave',
    '/a/%5c..%5csave',
    '/a\r\nx: y',
    '/%00',
    '/%zz',
    '//',
    '//[/x',
    '',
  ])('refuses the path %j', async (path) => {
    await expect(ask({ path })).rejects.toMatchObject({ status: 403 });
    expect(app.requests).toEqual([]);
  });

  it.each([
    '//mcp',
    '//name/mcp',
    '///name/mcp/',
    '//name//mcp',
    '/mcp',
    '/mcp/',
    '/MCP',
    '/mcp?x=1',
    '/%6dcp',
    '/mcp/more',
    '/mcp//',
    '/mcp#x',
  ])('refuses the tools address written as %j', async (path) => {
    await expect(ask({ method: 'POST', path })).rejects.toMatchObject({ status: 403 });
    expect(app.requests).toEqual([]);
  });

  it('leaves out headers that are not a page’s business', async () => {
    const other = await start({
      '/x': say({
        'www-authenticate': 'Basic',
        server: 'secret/1.0',
        'strict-transport-security': 'max-age=1',
        etag: '"1"',
        'x-action-redirect': '/new',
      }),
    });
    install(other.origin, { id: 'other' });
    const names = (await ask({ id: 'other', path: '/x' })).headers.map(([name]) => name);
    expect(names).toEqual(['etag', 'x-action-redirect']);
  });

  it('refuses an app that is gone, that isn’t running, or that doesn’t answer', async () => {
    await expect(ask({ id: 'nothing' })).rejects.toMatchObject({ status: 404 });
    // Another app took over the id after the phone opened this page.
    const former = ask({ method: 'POST', path: '/save', origin: 'http://127.0.0.1:1' });
    await expect(former).rejects.toMatchObject({ status: 404 });
    // Its port may be another program's by now, so nothing is sent there.
    const commands = { setup: null, start: 'node server.mjs' };
    install(app.origin, {
      id: 'local',
      local: { folder: '/tmp/stockroom', commands, hasRun: false, setupDue: false },
    });
    await expect(ask({ id: 'local' })).rejects.toMatchObject({
      status: 503,
      message: "Stockroom isn't running.",
    });
    expect(app.requests).toEqual([]);
    await app.close();
    await expect(ask({})).rejects.toMatchObject({ status: 503 });
  });

  it('refuses a request it can’t read', async () => {
    const signal = new AbortController().signal;
    const { origin } = app;
    const tunnel = JSON.stringify({
      id: 'stockroom',
      origin,
      method: 'CONNECT',
      path: '/',
      headers: [],
    });
    for (const packed of ['', '{}\n', 'x'.repeat(100_000), `${tunnel}\n`])
      await expect(forward(Buffer.from(packed), signal)).rejects.toMatchObject({ status: 400 });
    expect(APP_REQUEST_MAX_BYTES).toBe(20 * 1024 * 1024);
    const send = (size: number) => ask({ method: 'POST', path: '/save' }, new Uint8Array(size));
    await expect(send(APP_REQUEST_MAX_BYTES + 1)).rejects.toMatchObject({ status: 413 });
    expect(await send(APP_REQUEST_MAX_BYTES)).toMatchObject({ status: 201 });
  });

  it('cuts off an answer that never stops growing', async () => {
    const other = await start({
      '/big': (_request, response) => {
        const more = () => {
          while (!response.destroyed && response.write(Buffer.alloc(1024 * 1024)));
          response.once('drain', more);
        };
        more();
      },
    });
    install(other.origin, { id: 'other' });
    await expect(ask({ id: 'other', path: '/big' })).rejects.toThrow('too big');
  });

  it('stops asking the app once the phone stopped waiting', async () => {
    const closed = vi.fn();
    const other = await start({
      '/feed': (_request, response) => {
        response.once('close', closed);
        response.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n');
      },
    });
    install(other.origin, { id: 'other' });
    const controller = new AbortController();
    const answer = ask({ id: 'other', path: '/feed' }, undefined, controller.signal);
    answer.catch(() => {});
    await vi.waitFor(() => expect(other.requests).toHaveLength(1));
    controller.abort();
    await expect(answer).rejects.toThrow();
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  });
});

describe('the list a phone gets', () => {
  it('names each app and its state, and nothing of how it runs or its tools', () => {
    const commands = { setup: null, start: 'node server.mjs' };
    install('http://127.0.0.1:24000', {
      id: 'local',
      name: 'Notes',
      icon: 'data:image/png;base64,AA==',
      local: { folder: '/tmp/notes', commands, hasRun: false, setupDue: false },
    });
    install('https://app.example', { id: 'online', page: '/home' });
    expect(listMobileApps()).toEqual([
      {
        id: 'stockroom',
        name: 'Stockroom',
        page: '/',
        state: 'running',
        hasIcon: false,
        origin: app.origin,
      },
      {
        id: 'local',
        name: 'Notes',
        page: '/',
        state: 'stopped',
        hasIcon: true,
        origin: 'http://127.0.0.1:24000',
      },
      {
        id: 'online',
        name: 'Stockroom',
        page: '/home',
        state: 'running',
        hasIcon: false,
        origin: 'https://app.example',
      },
    ]);
    expect(readMobileAppIcon('local')).toEqual({ image: 'data:image/png;base64,AA==' });
    expect(readMobileAppIcon('nothing')).toEqual({ image: null });
  });
});
