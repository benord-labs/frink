import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoginRequest } from '../../../../shared/types/login';
import { Listeners } from '../../../../shared/utils/listeners';
import * as notice from '../../../windows/notice';
import { type BotScope, openBotScope, resetBotScopesForTests } from '../../bot/scope';
import * as filling from '../../browser/logins/fill';
import { refusePageCode } from '../../browser/logins/page-code';
import { answerRequest, watchRequests } from '../../browser/logins/requests';
import { readLogin, saveLogin } from '../../browser/logins/store';
import * as guestPolicy from '../../browser/safety/guest-policy';
import * as database from '../../db';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import { browserLogin, forgetTriedForTests, LOGIN_TIMING } from './login-tool';
import * as runtime from './runtime';

// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/tmp', getPath: () => '/tmp' },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (bytes: Buffer) => Buffer.from(bytes).reverse().toString(),
  },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}));

const SITE = 'https://shop.example';
const CTX = { executionId: 'x1', chatId: 'c1', subChatId: 's1', mode: 'agent' as const };
const LOGIN = { username: 'sam', password: 'hunter-22', sendsTo: SITE };
const JOB = {
  ...CTX,
  systemPrompt: '',
  apps: [],
  sites: new Set([SITE]),
  files: new Set<string>(),
};

type Page = runtime.PageEnv['page'];
let db: TestDb;
let origin: string;
let pages: Page[];
let states: Listeners;
let shown: LoginRequest[];
let stop: () => void;
const look = vi.spyOn(filling, 'lookForLogin');
const signIn = vi.spyOn(filling, 'signIn');
const ready = vi.spyOn(filling, 'readyForLogin');
const stopWaiting = vi.spyOn(filling, 'stopWaiting');

const pageAt = (id: string, url: string): Page =>
  // SAFETY: the tool reads only these.
  ({ id, tier: 'hidden', webContents: {}, cdp: { navGen: 0 }, state: () => ({ url }) }) as never;

beforeEach(() => {
  db = freshDb();
  origin = SITE;
  pages = [pageAt('p1', `${SITE}/login`)];
  states = new Listeners();
  stop = watchRequests((requests) => (shown = requests));
  LOGIN_TIMING.waitMs = 5_000;
  forgetTriedForTests();
  look.mockReset().mockResolvedValue({ state: 'both', sendsTo: SITE });
  signIn.mockReset().mockResolvedValue('sent');
  ready.mockReset().mockResolvedValue(false);
  stopWaiting.mockReset().mockResolvedValue(undefined);
  vi.spyOn(database, 'getDatabase').mockImplementation(() => db);
  vi.spyOn(notice, 'notify').mockImplementation(() => undefined);
  const env = (): runtime.PageEnv =>
    // SAFETY: the rest of the page's session and driver is not used here.
    ({
      ctx: CTX,
      deps: {},
      session: { pages, onState: (listener: () => void) => states.subscribe(listener) },
      page: pages[0],
      origin,
      navGen: 0,
    }) as never;
  vi.spyOn(runtime, 'openPageEnv').mockImplementation(async (ctx) => ({ ...env(), ctx }));
  vi.spyOn(runtime, 'regate').mockImplementation(async (from) => from);
  vi.spyOn(runtime, 'runAgentAction').mockImplementation(async (_env, _meta, work) => ({
    ok: true,
    value: await work(new AbortController().signal),
  }));
  vi.spyOn(runtime, 'pageResult').mockImplementation((_env, content, { isError } = {}) => ({
    content,
    isError: isError ?? false,
  }));
});

afterEach(() => {
  pages = [];
  states.forEach((listener) => listener());
  stop();
  resetBotScopesForTests();
});

const call = async (
  ctx: Partial<runtime.BrowserToolContext> = {},
  input: Parameters<typeof browserLogin>[0] = {},
): Promise<string> => {
  // SAFETY: openPageEnv is the only reader of the dependencies.
  const result = await browserLogin(input, { ...CTX, ...ctx }, {} as runtime.BrowserToolDeps);
  return JSON.stringify(result);
};
const typeIn = async (login: { save?: boolean } | null = {}) => {
  await vi.waitFor(() => expect(shown).toHaveLength(1));
  const { username, password } = LOGIN;
  answerRequest(shown[0].id, login && { username, password, save: true, ...login });
};

describe('browser_login', () => {
  it('asks, types what was given, saves it for this site, and tells the agent none of it', async () => {
    const answer = call();
    await typeIn();
    const said = await answer;
    expect(said).toMatch('Frink typed the login and sent it');
    expect(said).not.toMatch(/hunter-22|sam/);
    expect(signIn.mock.calls[0].slice(1, 3)).toEqual([SITE, { ...LOGIN, save: true }]);
    expect(readLogin(db, SITE)).toEqual(LOGIN);
  });

  it('does not ask again for a saved one', async () => {
    saveLogin(db, SITE, LOGIN);
    expect(await call()).toMatch('Frink typed the login');
    expect(shown).toEqual([]);
  });

  it('asks again when the form sends somewhere else than when it was saved', async () => {
    saveLogin(db, SITE, LOGIN);
    look.mockResolvedValue({ state: 'both', sendsTo: 'https://other.example' });
    const answer = call();
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ sendsTo: 'other.example' }));
    await typeIn(null);
    await answer;
    expect(signIn).not.toHaveBeenCalled();
  });

  it('tries a saved login once, then asks and says it did not work', async () => {
    saveLogin(db, SITE, LOGIN);
    signIn.mockResolvedValue('wrong');
    expect(await call()).toMatch('probably did not work');
    const again = call();
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ hasFailed: true }));
    expect(signIn).toHaveBeenCalledTimes(1);
    await typeIn(null);
    await again;
  });

  it('sends a saved login by itself again, but neither soon after nor a fourth time that day', async () => {
    const minute = 60_000;
    const now = vi.spyOn(Date, 'now');
    const asks = async (at: number) => {
      now.mockReturnValue(1_000_000 + at * minute);
      const before = signIn.mock.calls.length;
      const answer = call();
      const isAsked = await Promise.race([
        answer.then(() => false),
        vi.waitFor(() => expect(shown[0]).toMatchObject({ hasFailed: true })).then(() => true),
      ]);
      if (isAsked) await typeIn(null);
      await answer;
      expect(signIn.mock.calls.length - before).toBe(isAsked ? 0 : 1);
      return isAsked;
    };
    saveLogin(db, SITE, LOGIN);
    const asked: boolean[] = [];
    for (const at of [0, 2, 11, 22, 33, 24 * 60 + 5]) asked.push(await asks(at));
    expect(asked).toEqual([false, true, false, false, true, false]);
    now.mockRestore();
  });

  it('sends a saved login once when two chats need it at the same moment', async () => {
    saveLogin(db, SITE, LOGIN);
    const said = await Promise.all([call(), call({ chatId: 'c2', subChatId: 's2' })]);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(said.filter((one) => one.includes('Frink typed the login'))).toHaveLength(1);
    expect(said.filter((one) => one.includes('may be signed in already'))).toHaveLength(1);
  });

  it.each([
    ['wrong', { save: true }],
    ['astray', { save: true }],
    ['echoed', { save: true }],
    ['tab', { save: true }],
    ['asked', { save: true }],
    ['sent', { save: false }],
  ] as const)('keeps nothing after %s with %o', async (end, login) => {
    signIn.mockResolvedValue(end);
    const answer = call();
    await typeIn(login);
    await answer;
    expect(readLogin(db, SITE)).toBeNull();
  });

  it('takes "not now" for an answer', async () => {
    const answer = call();
    await typeIn(null);
    expect(await answer).toMatch('Do not ask for it again');
    expect(signIn).not.toHaveBeenCalled();
    expect(stopWaiting).toHaveBeenCalledWith(pages[0]);
  });

  it('stops waiting while the popup stays, and uses the answer in the next call', async () => {
    LOGIN_TIMING.waitMs = 10;
    expect(await call()).toMatch('they have not typed it yet');
    expect(await call()).toMatch('they have not typed it yet');
    expect(shown).toHaveLength(1);
    await typeIn();
    expect(await call()).toMatch('Frink typed the login');
  });

  it('takes the popup away when the turn is stopped', async () => {
    const turn = new AbortController();
    const answer = call({ abortSignal: turn.signal });
    await vi.waitFor(() => expect(shown).toHaveLength(1));
    turn.abort();
    await expect(answer).rejects.toThrow();
    expect(shown).toEqual([]);
  });

  it('warns about an address like one that is saved', async () => {
    saveLogin(db, SITE, LOGIN);
    origin = 'https://shoq.example';
    look.mockResolvedValue({ state: 'both', sendsTo: origin });
    const answer = call();
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ resembles: 'shop.example' }));
    await typeIn(null);
    await answer;
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe('a page that makes a password', () => {
  const NEW = 'made-up-new-1';
  const choose = async (username = '') => {
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ isNew: true }));
    answerRequest(shown[0].id, { username, password: NEW, save: true });
  };
  beforeEach(() => look.mockResolvedValue({ state: 'new', sendsTo: SITE, username: 'kim' }));

  it('gets one the owner chooses, which is saved with the name the page has', async () => {
    const answer = call({}, { newPassword: true });
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ asksUsername: false }));
    await choose();
    const told = await answer;
    expect(told).toMatch('typed the new password');
    expect(told).not.toMatch(NEW);
    expect(look.mock.calls[0]?.[2]).toBe(true);
    expect(signIn.mock.calls[0]?.[4]).toBe(true);
    expect(readLogin(db, SITE)).toEqual({ username: 'kim', password: NEW, sendsTo: SITE });
  });

  it.each([
    ['is kept', null, NEW],
    ['replaces none that is saved', LOGIN, LOGIN.password],
  ])('%s when it is stopped while the site answers', async (_, saved, kept) => {
    if (saved) saveLogin(db, SITE, saved);
    signIn.mockRejectedValue(new Error('stopped'));
    const answer = call({}, { newPassword: true });
    await choose();
    await expect(answer).rejects.toThrow('stopped');
    expect(readLogin(db, SITE)).toMatchObject({ password: kept });
  });

  it('asks for the name as well where the page has none', async () => {
    look.mockResolvedValue({ state: 'new', sendsTo: SITE });
    const answer = call();
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ asksUsername: true }));
    await choose('sam');
    await answer;
    expect(readLogin(db, SITE)).toMatchObject({ username: 'sam' });
  });

  it('never gets a saved login, and says that a new one takes its place', async () => {
    saveLogin(db, SITE, LOGIN);
    const answer = call();
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ replaces: true }));
    await choose();
    await answer;
    expect(readLogin(db, SITE)).toMatchObject({ password: NEW });
  });

  it.each([
    ['unclear', false, NEW],
    ['slow', false, NEW],
    ['unclear', true, LOGIN.password],
    ['wrong', true, LOGIN.password],
  ] as const)('after %s, with one saved before: %s, has %s saved', async (end, hadOne, kept) => {
    if (hadOne) saveLogin(db, SITE, LOGIN);
    signIn.mockResolvedValue(end);
    const answer = call();
    await choose();
    await answer;
    expect(readLogin(db, SITE)?.password).toBe(kept);
  });

  it('that took none does not keep a saved login from being used', async () => {
    saveLogin(db, SITE, LOGIN);
    signIn.mockResolvedValueOnce('wrong');
    const answer = call();
    await choose();
    expect(await answer).toMatch('did not take the new password');
    look.mockResolvedValue({ state: 'both', sendsTo: SITE });
    expect(await call()).toMatch('Frink typed the login');
  });

  it('has the rest of its form filled in first, and stays ready meanwhile', async () => {
    look.mockResolvedValue({ state: 'unfinished', sendsTo: SITE, username: '' });
    expect(await call()).toMatch('Fill in everything except the password');
    expect(ready).toHaveBeenCalledOnce();
    expect(shown).toEqual([]);
    expect(stopWaiting).not.toHaveBeenCalled();
  });

  it('tells an agent that stopped waiting to ask for a new one again', async () => {
    LOGIN_TIMING.waitMs = 10;
    expect(await call()).toMatch('browser_login again with newPassword true');
    await choose();
    expect(await call()).toMatch('typed the new password');
  });
});

describe('a page that was loaded again to be safe', () => {
  beforeEach(() => ready.mockResolvedValue(true));

  it('is looked at again before the owner is asked', async () => {
    look
      .mockResolvedValueOnce({ state: 'both', sendsTo: 'https://other.example' })
      .mockImplementationOnce(async () => {
        expect(shown).toEqual([]);
        return { state: 'both', sendsTo: SITE };
      });
    const answer = call();
    await vi.waitFor(() => expect(shown[0]).toMatchObject({ sendsTo: null }));
    await typeIn();
    expect(await answer).toMatch('Frink typed the login');
    expect(look).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['none', 'Open the form again, then call browser_login'],
    ['several', 'call browser_login again with newPassword true'],
  ] as const)('asks for nothing when it then shows %s', async (state, said) => {
    look
      .mockResolvedValueOnce({ state: 'both', sendsTo: SITE })
      .mockResolvedValueOnce({ state, sendsTo: SITE });
    expect(await call()).toMatch(said);
    expect(shown).toEqual([]);
    // Its site may use its stored copies again, as no login is coming.
    expect(stopWaiting).toHaveBeenCalledTimes(1);
  });

  it('stays ready for as long as its popup is open', async () => {
    LOGIN_TIMING.waitMs = 10;
    expect(await call()).toMatch('have not typed it yet');
    expect(stopWaiting).not.toHaveBeenCalled();
    pages.length = 0;
    states.forEach((listener) => listener());
    expect(shown).toEqual([]);
  });

  it('says so when it moved to a site the agent may not read', async () => {
    const refused = { content: [{ type: 'text' as const, text: 'not allowed' }], isError: true };
    vi.mocked(runtime.regate).mockResolvedValueOnce(refused);
    const moved = vi.spyOn(runtime, 'movedResult').mockReturnValue(refused);
    expect(await call()).toMatch('not allowed');
    expect(moved).toHaveBeenCalledTimes(1);
    expect(shown).toEqual([]);
  });

  it('is left alone while the user has the page', async () => {
    vi.mocked(runtime.runAgentAction).mockResolvedValueOnce({ ok: false, message: 'they have it' });
    expect(await call()).toMatch('they have it');
    expect(shown).toEqual([]);
  });
});

describe('where no login goes', () => {
  afterEach(() => {
    expect(shown).toEqual([]);
    expect(signIn).not.toHaveBeenCalled();
  });
  beforeEach(() => saveLogin(db, SITE, LOGIN));

  it.each<[string, Partial<BotScope>]>([
    ['is signed in nowhere', { isSignedOut: true }],
    ['only reads', { sites: { except: () => false } }],
  ])('a job that %s', async (_name, scope) => {
    openBotScope({ ...JOB, ...scope });
    expect(await call()).toMatch('may not sign in anywhere');
  });

  it('a Flow', async () => {
    expect(await call({ isFlowDrivenTurn: true })).toMatch('A Flow cannot ask');
  });

  it('a site without encryption, or a form that sends without it', async () => {
    look.mockResolvedValue({ state: 'both', sendsTo: 'http://shop.example' });
    expect(await call()).toMatch('sends without encryption');
    origin = 'http://shop.example';
    expect(await call()).toMatch('not encrypted');
  });

  it.each(['http://192.168.1.20', 'http://shop.example'])(
    'a page on this computer that sends it to %s',
    async (sendsTo) => {
      origin = 'http://localhost:3000';
      look.mockResolvedValue({ state: 'both', sendsTo });
      expect(await call()).toMatch('sends without encryption');
    },
  );

  it('a site the user let in though its certificate proves nothing', async () => {
    const isUnproven = vi.spyOn(guestPolicy, 'isUnprovenHost').mockReturnValue(true);
    expect(await call()).toMatch('could not prove who it is');
    expect(isUnproven.mock.calls).toEqual([['shop.example']]);
    isUnproven.mockRestore();
  });

  it('a page that another page of the same site could read by script', async () => {
    const other = pageAt('p2', `${SITE}/help`);
    pages.push(other);
    refusePageCode(other);
    expect(await call()).toMatch('page p2 of the same site');
  });

  it('a page that another page got a script into while the user typed', async () => {
    db = freshDb();
    const answer = call();
    await vi.waitFor(() => expect(shown).toHaveLength(1));
    const other = pageAt('p2', `${SITE}/help`);
    pages.push(other);
    refusePageCode(other);
    await typeIn();
    expect(await answer).toMatch('page p2 of the same site');
    expect(readLogin(db, SITE)).toBeNull();
  });

  it.each(['several', 'code', 'none', 'moved'] as const)('a page that shows %s', async (state) => {
    look.mockResolvedValue({ state, sendsTo: SITE });
    expect(await call()).toMatch('"isError":true');
  });
});
