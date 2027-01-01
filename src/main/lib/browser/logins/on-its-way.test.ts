import { describe, expect, it, vi } from 'vitest';
import type { BrowserCdp } from '../driver';
import { stub } from '../test-stub';
import type { BrowserCdpListener, CdpParams } from '../types';
import { isSamePlace, keepOnItsWay, tabTakes } from './on-its-way';

const SHOP = 'https://shop.example';
const ELSEWHERE = 'https://collector.example/grab';
const LOGIN = { username: 'sam', password: 'hunter&22', sendsTo: SHOP };

type Sent = [method: string, session?: string];
type Tab = { url: string; body?: string };
type Request = { url: string; hasPostData?: boolean; postDataEntries?: Array<{ bytes?: string }> };

/** What Frink did with one request that a page made while a login was being typed. */
async function fateOf(request: Request, { login = LOGIN, session = '' } = {}): Promise<Sent[]> {
  let listener: BrowserCdpListener = () => undefined;
  const sent: Sent[] = [];
  const cdp = stub<BrowserCdp>({
    frameSessions: new Map([['frame', 'other-site']]),
    on: (heard: BrowserCdpListener) => {
      listener = heard;
      return () => undefined;
    },
    // SAFETY: nothing reads what these commands answer.
    sendUnchecked: vi.fn(async (method: string, _params?: CdpParams, one?: string) => {
      sent.push(one ? [method, one] : [method]);
    }) as BrowserCdp['sendUnchecked'],
  });
  const { isStopped } = await keepOnItsWay(cdp, login, [SHOP], async () => {
    listener('Target.attachedToTarget', { sessionId: 'late-frame' });
    listener('Fetch.requestPaused', { requestId: 'r1', request }, session || undefined);
  });
  const [fate] = sent.filter(([method]) => method.endsWith('Request'));
  expect(isStopped).toBe(fate[0] === 'Fetch.failRequest');
  return sent;
}
const isStopped = async (...given: Parameters<typeof fateOf>) =>
  (await fateOf(...given)).some(([method]) => method === 'Fetch.failRequest');

const posting = (url: string, body: string): Request => ({
  url,
  hasPostData: true,
  postDataEntries: [{ bytes: Buffer.from(body).toString('base64') }],
});
const form = (password: string) => new URLSearchParams({ p: password }).toString();

describe('a login on its way', () => {
  it.each<[string, Request]>([
    ['in a form', posting(ELSEWHERE, form(LOGIN.password))],
    ['as plain text', posting(ELSEWHERE, `p=${LOGIN.password}`)],
    ['as JSON', posting(ELSEWHERE, JSON.stringify({ p: LOGIN.password }))],
    ['in an address', { url: `${ELSEWHERE}?${form(LOGIN.password)}` }],
    ['in something unreadable', { url: ELSEWHERE, hasPostData: true }],
    ['in part unreadable', { url: ELSEWHERE, hasPostData: true, postDataEntries: [{}] }],
  ])('is stopped elsewhere %s', async (_how, request) => {
    expect(await isStopped(request)).toBe(true);
  });

  it.each<[string, Request]>([
    ['the login, to its site', posting(`${SHOP}/login`, form(LOGIN.password))],
    ['the login, to www of its site', posting('https://www.shop.example/', form(LOGIN.password))],
    ['something else, elsewhere', posting(ELSEWHERE, 'token=abc')],
    ['nothing, elsewhere', { url: ELSEWHERE }],
  ])('goes on with %s', async (_what, request) => {
    expect(await isStopped(request)).toBe(false);
  });

  it('counts a plain word only on its own', async () => {
    const login = { ...LOGIN, password: 'admin' };
    expect(await isStopped(posting(ELSEWHERE, 'p=admin&x=1'), { login })).toBe(true);
    expect(await isStopped(posting(ELSEWHERE, 'token=zzadminzz'), { login })).toBe(false);
  });

  it.each([
    ['é, as an older page writes it', 'secure-é-22', 'p=secure-%E9-22'],
    ['é, as an older page sends a file', 'secure-é-22', Buffer.from('secure-é-22', 'latin1')],
    ['é, as a page without that letter writes it', 'secure-é-22', 'p=secure-%26%23233%3B-22'],
    ['é, a space and a plus', 'secure é + 22', 'p=secure+%E9+%2B+22'],
    ['Cyrillic', 'пароль 22', 'p=%EF%E0%F0%EE%EB%FC+22'],
    ['Japanese', '秘密-22x', 'p=%94%E9%96%A7-22x'],
  ])('is stopped elsewhere with %s', async (_what, password, body) => {
    const login = { ...LOGIN, password };
    const postDataEntries = [{ bytes: Buffer.from(body).toString('base64') }];
    expect(await isStopped({ url: ELSEWHERE, hasPostData: true, postDataEntries }, { login })).toBe(
      true,
    );
    expect(await isStopped(posting(ELSEWHERE, 'token=%E9%E8-22'), { login })).toBe(false);
  });

  it('tells of one that it stopped at the very end', async () => {
    let listener: BrowserCdpListener = () => undefined;
    const sendUnchecked = async (method: string) => {
      const request = posting(ELSEWHERE, form(LOGIN.password));
      if (method === 'Fetch.disable') listener('Fetch.requestPaused', { requestId: 'r1', request });
    };
    const cdp = stub<BrowserCdp>({
      frameSessions: new Map(),
      on: (heard: BrowserCdpListener) => {
        listener = heard;
        return () => undefined;
      },
      // SAFETY: nothing reads what these commands answer.
      sendUnchecked: sendUnchecked as BrowserCdp['sendUnchecked'],
    });
    const end = await keepOnItsWay(cdp, LOGIN, [SHOP], async () => 'sent');
    expect(end).toEqual({ value: 'sent', isStopped: true });
  });

  it('holds no frame that came when the sign-in was over', async () => {
    let listener: BrowserCdpListener = () => undefined;
    const enabled: unknown[] = [];
    const sendUnchecked = async (method: string, _params?: CdpParams, session?: string) => {
      if (method === 'Fetch.enable') enabled.push(session);
      if (method === 'Fetch.disable') listener('Target.attachedToTarget', { sessionId: 'late' });
    };
    const cdp = stub<BrowserCdp>({
      frameSessions: new Map(),
      on: (heard: BrowserCdpListener) => {
        listener = heard;
        return () => undefined;
      },
      // SAFETY: nothing reads what these commands answer.
      sendUnchecked: sendUnchecked as BrowserCdp['sendUnchecked'],
    });
    await keepOnItsWay(cdp, LOGIN, [SHOP], async () => undefined);
    expect(enabled).toEqual([undefined]);
  });

  it.each([
    ['nothing', { url: ELSEWHERE }],
    ['login', { url: `${SHOP}/in?${form(LOGIN.password)}` }],
    ['login elsewhere', { url: `${ELSEWHERE}?${form(LOGIN.password)}` }],
    ['login elsewhere', { url: ELSEWHERE, body: form(LOGIN.password) }],
    ['nothing', { url: ELSEWHERE, body: 'token=abc' }],
  ])('tells that a new tab would take %s in %o', (what, { url, body }: Tab) => {
    const data = [{ type: 'rawData' as const, bytes: Buffer.from(body ?? '') }];
    const postBody = body ? { contentType: 'application/x-www-form-urlencoded', data } : undefined;
    expect(tabTakes({ url, postBody }, LOGIN, [SHOP])).toBe(what);
  });

  it('is watched in frames of other sites too, and answered where it was held', async () => {
    const sent = await fateOf(posting(ELSEWHERE, form(LOGIN.password)), { session: 'other-site' });
    expect(sent).toEqual([
      ['Fetch.enable'],
      ['Fetch.enable', 'other-site'],
      ['Fetch.enable', 'late-frame'],
      ['Fetch.failRequest', 'other-site'],
      ['Fetch.disable'],
      ['Fetch.disable', 'other-site'],
      ['Fetch.disable', 'late-frame'],
    ]);
  });
});

describe('the place a login was meant for', () => {
  it.each([
    ['https://shop.example', 'https://shop.example/login', true],
    ['https://www.shop.example', 'https://login.shop.example', true],
    ['https://shop.example', 'http://shop.example', false],
    ['https://shop.example', 'https://shop.example:8443', false],
    ['https://shop.example', 'https://notshop.example', false],
    ['https://shop.example', 'https://shop.example.evil.example', false],
    ['http://localhost', 'http://evil.localhost', false],
    ['https://shop.example', 'about:blank', false],
    ['https://shop.example', 'nonsense', false],
  ])('%s and %s: %s', (shown, to, isSame) => {
    expect(isSamePlace(shown, to)).toBe(isSame);
  });
});
