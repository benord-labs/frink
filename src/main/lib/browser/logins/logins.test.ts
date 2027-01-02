import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '../../../../shared/types/browser';
import type { LoginRequest } from '../../../../shared/types/login';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import { Listeners } from '../../../../shared/utils/listeners';
import { stub } from '../test-stub';
import type { BrowserPage, BrowserSession } from '../types';
import { resembledHost } from './look-alike';
import { hasPageCode, noteTyped, refusePageCode, withoutPageCode } from './page-code';
import {
  answerRequest,
  closeRequest,
  hasGiven,
  isOpen,
  openRequest,
  takeDeclined,
  takeGiven,
  untilAnswered,
  watchRequests,
} from './requests';
import { forgetScrubForTests, hideFromAgents, scrub, scrubAll } from './scrub';
import { canSaveLogins, deleteLogin, listLogins, readLogin, saveLogin } from './store';

const keyring = vi.hoisted(() => ({ available: true, backend: 'gnome_libsecret' }));
// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => keyring.available,
    getSelectedStorageBackend: () => keyring.backend,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (bytes: Buffer) => Buffer.from(bytes).reverse().toString(),
  },
}));

const SITE = 'https://shop.example';
const PASSWORD = 'p&ss "w<rd é+1';
const LOGIN = { username: 'sam', password: PASSWORD, sendsTo: SITE };

afterEach(() => {
  forgetScrubForTests();
  Object.assign(keyring, { available: true, backend: 'gnome_libsecret' });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('hiding a password from agents', () => {
  it('finds it however a page writes it', () => {
    hideFromAgents(LOGIN);
    const written = [
      PASSWORD,
      encodeURIComponent(PASSWORD),
      new URLSearchParams({ q: PASSWORD }).toString(),
      JSON.stringify({ q: PASSWORD }),
      'p&amp;ss &quot;w&lt;rd é+1',
      Buffer.from(PASSWORD).toString('base64'),
      `Basic ${Buffer.from(`sam:${PASSWORD}`).toString('base64')}`,
    ];
    for (const text of written) {
      expect(scrub(`before ${text} after`)).toMatch(/^before .*•••• ?.*after$/);
      expect(scrub(text)).not.toMatch(/w<rd|w%3Crd|w&lt;rd|cCZz|c2Ft/);
    }
  });

  it('goes through a whole result and leaves pictures alone', () => {
    hideFromAgents({ username: 'sam', password: 'hunter-22' });
    const image = { type: 'image', data: 'hunter-22' };
    expect(scrubAll({ isError: false, content: [{ text: 'a hunter-22 b' }, image] })).toEqual({
      isError: false,
      content: [{ text: 'a •••• b' }, image],
    });
  });

  it('leaves addresses and paths alone when the password is an ordinary word', () => {
    for (const password of ['cat', 'admin', 'password']) hideFromAgents({ username: '', password });
    const text = 'http://localhost:3000/admin/password/concatenate';
    expect(scrub(text)).toBe(text);
  });
});

describe('saved logins', () => {
  let db: TestDb;
  beforeEach(() => {
    db = freshDb();
  });

  it('keeps one for each exact site, sealed, and deletes it', () => {
    saveLogin(db, SITE, LOGIN);
    expect(readLogin(db, SITE)).toEqual(LOGIN);
    for (const other of [
      'http://shop.example',
      'https://shop.example:444',
      'https://a.shop.example',
    ])
      expect(readLogin(db, other)).toBeNull();
    expect(JSON.stringify(getPreference(db, 'browser.logins'))).not.toMatch(/w<rd|sam/);
    expect(listLogins(db)).toMatchObject([{ origin: SITE, host: 'shop.example', username: 'sam' }]);
    expect(JSON.stringify(listLogins(db))).not.toContain('w<rd');
    deleteLogin(db, SITE);
    expect(listLogins(db)).toEqual([]);
    expect(getPreference(db, 'browser.logins')).toEqual({});
  });

  it('gives nothing for a login that was moved to another site in the database', () => {
    const theirs = 'https://other.example';
    saveLogin(db, SITE, LOGIN);
    const saved = getPreference<Record<string, { secret: string }>>(db, 'browser.logins') ?? {};
    setPreference(db, 'browser.logins', { [theirs]: saved[SITE] });
    expect(readLogin(db, theirs)).toBeNull();
    expect(listLogins(db)).toMatchObject([{ origin: theirs, username: null }]);
  });

  it.each([
    [{ available: false }, 'darwin'],
    [{ backend: 'basic_text' }, 'linux'],
  ])('saves nothing where the system keeps no keys: %o', (state, platform) => {
    vi.stubGlobal('process', { ...process, platform });
    Object.assign(keyring, state);
    expect(canSaveLogins()).toBe(false);
    saveLogin(db, SITE, LOGIN);
    expect(getPreference(db, 'browser.logins')).toBeUndefined();
  });
});

it('names the site an address could be mistaken for', () => {
  const known = ['www.stockroom.example', 'abc.example'];
  const like = ['stockr00m.example', 'stockroom.other.example', 'stockroom-login.example'];
  for (const host of [...like, 'www.stockroom.example:444']) {
    expect(resembledHost(host, known)).toBe('www.stockroom.example');
  }
  const others = ['www.stockroom.example', 'login.stockroom.example', 'weather.example'];
  for (const host of [...others, 'abd.example']) {
    expect(resembledHost(host, known)).toBeNull();
  }
  const british = ['www.stockroom.co.uk'];
  expect(resembledHost('www.st0ckroom.co.uk', british)).toBe('www.stockroom.co.uk');
  expect(resembledHost('accounts.stockroom.co.uk', british)).toBeNull();
  expect(resembledHost('www.weather.co.uk', british)).toBeNull();
});

/** A page whose document a test moves on by adding to `navGen`. */
function fakePage(): BrowserPage & { cdp: { navGen: number } } {
  // SAFETY: the guard reads only these.
  return { id: 'p1', tier: 'hidden', webContents: {}, cdp: { navGen: 0 } } as never;
}

describe('code an agent runs in a page', () => {
  it('may not run where a login was typed, until the page shows something else', () => {
    const page = fakePage();
    noteTyped(page);
    expect(refusePageCode(page)).toMatch('typed a login into this page');
    page.cdp.navGen += 1;
    expect(refusePageCode(page)).toBeNull();
  });

  it('marks its page until that is loaded afresh', () => {
    const page = fakePage();
    expect(hasPageCode(page)).toBe(false);
    refusePageCode(page);
    expect(hasPageCode(page)).toBe(true);
    page.cdp.navGen += 1;
    expect(hasPageCode(page)).toBe(false);
  });

  it('may run nowhere while Frink signs in, also after that failed', async () => {
    const page = fakePage();
    const work = withoutPageCode(async () => {
      expect(refusePageCode(page)).toMatch('Frink is signing in');
      throw new Error('gone');
    });
    await expect(work).rejects.toThrow('gone');
    expect(refusePageCode(page)).toBeNull();
  });
});

describe('asking the owner', () => {
  const asker = { chatId: 'c1', subChatId: 's1', origin: SITE };
  const other = { ...asker, subChatId: 's2' };
  const answer = { username: 'sam', password: 'hunter-22', save: true };
  let shown: LoginRequest[] = [];
  let stop: () => void;
  let states: Listeners;
  let pages: BrowserPage[];
  const unused = vi.fn();

  const ask = (from = asker) => {
    // SAFETY: only its host is read here.
    const request = { host: 'shop.example' } as LoginRequest;
    const session = stub<BrowserSession>({
      get pages() {
        return pages;
      },
      onState: (listener) => states.subscribe(() => listener(stub<BrowserState>({}))),
    });
    const page = pages[0] ?? fakePage();
    openRequest({ asker: from, session, page, sendsTo: SITE, request, unused });
  };

  beforeEach(() => {
    states = new Listeners();
    unused.mockClear();
    pages = [fakePage()];
    stop = watchRequests((requests) => (shown = requests));
  });
  afterEach(() => {
    pages = [];
    states.forEach((listener) => listener());
    stop();
  });

  it('gives a login once, only to who asked, and closes the popup', async () => {
    ask();
    const wait = untilAnswered(asker, 60_000);
    expect(answerRequest(shown[0].id, answer)).toMatchObject(asker);
    await wait;
    expect(shown).toEqual([]);
    expect(takeGiven(other)).toBeNull();
    expect(takeGiven({ ...asker, origin: 'https://shop.example.evil.example' })).toBeNull();
    expect(takeGiven({ ...asker, isNew: true })).toBeNull();
    expect(takeGiven(asker)).toEqual({ ...answer, sendsTo: SITE });
    expect(takeGiven(asker)).toBeNull();
    expect(unused).not.toHaveBeenCalled();
  });

  it('never sends what was typed back to the window', () => {
    ask();
    ask(other);
    answerRequest(shown[0].id, answer);
    expect(shown).toHaveLength(1);
    expect(JSON.stringify(shown)).not.toContain('hunter-22');
    takeGiven(asker);
  });

  it('remembers a "not now" once', () => {
    ask();
    answerRequest(shown[0].id, null);
    expect(hasGiven(asker)).toBe(false);
    expect(takeDeclined(asker)).toBe(true);
    expect(takeDeclined(asker)).toBe(false);
    expect(unused).toHaveBeenCalledTimes(1);
  });

  it('says that no login will come when the agent is stopped', () => {
    ask();
    closeRequest(asker);
    expect(isOpen(asker)).toBe(false);
    expect(unused).toHaveBeenCalledTimes(1);
  });

  it('goes away with its page, and then takes no answer', () => {
    ask();
    const [{ id }] = shown;
    pages = [];
    states.forEach((listener) => listener());
    expect(isOpen(asker)).toBe(false);
    expect(answerRequest(id, answer)).toBeNull();
    expect(hasGiven(asker)).toBe(false);
  });

  it('forgets a login nobody took', () => {
    vi.useFakeTimers();
    ask();
    answerRequest(shown[0].id, answer);
    vi.advanceTimersByTime(10 * 60_000);
    expect(hasGiven(asker)).toBe(false);
    expect(unused).toHaveBeenCalledTimes(1);
  });
});
