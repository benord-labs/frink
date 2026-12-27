import type { RequestListener } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeApp, readAppOrigin } from './description';
import { appUrl } from './installed';
import { STOCKROOM_FILE, startTestApp, type TestApp, type TestAppOptions } from './test-app';

const NO_ANSWER = /couldn't find an app at that address/;
const NOT_SET_UP = /isn't set up for Frink yet/;
const FILE = '/.well-known/frink-app.json';
const ICON = '/icons/icon-192.png';

const running: TestApp[] = [];

async function start(options?: TestAppOptions): Promise<TestApp> {
  const app = await startTestApp(options);
  running.push(app);
  return app;
}

const redirectTo =
  (location: string): RequestListener =>
  (_request, response) =>
    response.writeHead(302, { location }).end();

const image =
  (bytes: number): RequestListener =>
  (_request, response) =>
    response.setHeader('content-type', 'image/png').end(Buffer.alloc(bytes, 1));

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(running.splice(0).map((app) => app.close()));
});

describe('readAppOrigin', () => {
  it('keeps only the origin of an https or local address', () => {
    expect(readAppOrigin('https://stockroom.example/stock?x=1')).toBe('https://stockroom.example');
    expect(readAppOrigin('localhost:3000/stock')).toBe('http://localhost:3000');
    expect(readAppOrigin(' http://127.0.0.1:4321/ ')).toBe('http://127.0.0.1:4321');
  });

  it.each([
    'http://stockroom.example',
    'http://192.168.1.4:3000',
    'https://user:pass@stockroom.example',
    'http://user@localhost:3000',
    'file:///etc/hosts',
    'about:blank',
    '   ',
  ])('refuses "%s"', (address) => {
    expect(() => readAppOrigin(address)).toThrow(/Use an https address, or a local one/);
  });
});

describe('describeApp', () => {
  it('reads the app and its icon from the origin of the typed address', async () => {
    const app = await start();
    expect(await describeApp(`${app.origin}/stock`)).toEqual({
      id: 'stockroom',
      name: 'Stockroom',
      description: 'Track what you buy and sell',
      origin: app.origin,
      page: '/',
      icon: expect.stringMatching(/^data:image\/png;base64,/),
      mcp: { url: '/mcp', auth: 'bearer' },
    });
  });

  it('needs only an id, a name and a page, and ignores fields it does not know', async () => {
    const app = await start({ file: { version: 1, id: 'a', name: 'A', page: '/', extra: true } });
    expect(await describeApp(app.origin)).toEqual({
      id: 'a',
      name: 'A',
      description: '',
      origin: app.origin,
      page: '/',
      icon: null,
      mcp: null,
    });
  });

  it('flattens and cuts the text an app gives', async () => {
    const file = {
      ...STOCKROOM_FILE,
      name: ` My\n\u0000app\u202e${'x'.repeat(60)}`,
      description: 'd'.repeat(500),
    };
    const described = await describeApp((await start({ file })).origin);
    expect(described.name).toBe(`My app ${'x'.repeat(33)}`);
    expect(described.description).toHaveLength(160);
  });

  it.each([
    ['another version', { version: 2 }],
    ['an id that is not kebab-case', { id: 'Stockroom App' }],
    ['a long id', { id: 'a'.repeat(33) }],
    ['a name with nothing to show', { name: ' \n ' }],
    ['a page on another host', { page: '//evil.com' }],
    ['a page on another host by backslash', { page: '/\\evil.com' }],
    ['a tool server elsewhere', { mcp: { url: 'https://evil.com/mcp', auth: 'bearer' } }],
    ['an icon elsewhere', { icon: 'https://evil.com/i.png' }],
    ['an unknown kind of sign-in', { mcp: { url: '/mcp', auth: 'oauth' } }],
    ['an overlong path', { page: `/${'a'.repeat(512)}` }],
  ])('refuses %s', async (_what, change) => {
    const app = await start({ file: { ...STOCKROOM_FILE, ...change } });
    await expect(describeApp(app.origin)).rejects.toThrow(NOT_SET_UP);
  });

  it('keeps a path with a hidden tab on the app itself', () => {
    const { origin } = new URL(appUrl('http://127.0.0.1:4321', '/\t/evil.com'));
    expect(origin).toBe('http://127.0.0.1:4321');
  });

  it('never follows a redirect', async () => {
    const other = await start();
    const app = await start({ routes: { [FILE]: redirectTo(`${other.origin}${FILE}`) } });
    await expect(describeApp(app.origin)).rejects.toThrow(NO_ANSWER);
    expect(other.requests).toEqual([]);
  });

  it.each([
    ['announced', true],
    ['streamed', false],
  ])('refuses a body over 64 KB, %s', async (_how, announced) => {
    const body = JSON.stringify({ ...STOCKROOM_FILE, padding: 'x'.repeat(70_000) });
    const send: RequestListener = (_request, response) => {
      if (announced) response.setHeader('content-length', body.length);
      response.write(body.slice(0, 40_000));
      response.end(body.slice(40_000));
    };
    const app = await start({ routes: { [FILE]: send } });
    await expect(describeApp(app.origin)).rejects.toThrow(NOT_SET_UP);
  });

  it('says a site that answers with a web page is not set up for Frink', async () => {
    const page: RequestListener = (_request, response) => response.end('<!doctype html><p>Hi</p>');
    const app = await start({ routes: { [FILE]: page } });
    await expect(describeApp(app.origin)).rejects.toThrow(NOT_SET_UP);
  });

  it('finds nothing where the file is missing or the app is stopped', async () => {
    const missing: RequestListener = (_request, response) =>
      response.writeHead(404).end('x'.repeat(200_000));
    const app = await start({ routes: { [FILE]: missing } });
    await expect(describeApp(app.origin)).rejects.toThrow(NO_ANSWER);
    const stopped = await startTestApp();
    await stopped.close();
    await expect(describeApp(stopped.origin)).rejects.toThrow(NO_ANSWER);
  });

  it('gives up on an app that does not answer in five seconds', async () => {
    const giveUp = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(giveUp.signal);
    const silent = await start({ routes: { [FILE]: () => giveUp.abort() } });
    await expect(describeApp(silent.origin)).rejects.toThrow(NO_ANSWER);
    expect(timeout).toHaveBeenCalledWith(5_000);
  });

  it.each<[string, TestAppOptions]>([
    ['is missing', { file: { ...STOCKROOM_FILE, icon: '/none.png' } }],
    ['is too big', { routes: { [ICON]: image(70_000) } }],
    ['redirects', { routes: { [ICON]: redirectTo('/other.png'), '/other.png': image(4) } }],
  ])('goes on without an icon that %s', async (_what, options) => {
    const app = await start(options);
    expect(await describeApp(app.origin)).toMatchObject({ id: 'stockroom', icon: null });
  });
});
