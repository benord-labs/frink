import type { HandlerDetails, Session, WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserCdp } from '../driver';
import * as guestPolicy from '../safety/guest-policy';
import * as offlineCopies from '../safety/offline-copies';
import { stub } from '../test-stub';
import type { BrowserCdpListener, BrowserPage } from '../types';
import { readyForLogin, signIn, stopWaiting } from './fill';
import type { FormAsk, FormState } from './login-form';
import { hasPageCode, refusePageCode } from './page-code';
import { forgetScrubForTests, scrub } from './scrub';

const SITE = 'https://shop.example';
const LOGIN = { username: 'sam', password: 'hunter-22', sendsTo: 'https://login.example' };

/** What the site shows: one screen after the other, each a new document. */
let screens: FormState[];
let asked: FormAsk['do'][];
let isEcho: boolean;
let filling: FormState;
/** Each time Frink was told to skip the copies a site stored, or no longer to. */
let skipped: Array<boolean | undefined>;
const cdp = { navGen: 1, loading: false, pendingDialog: null };
const events = new Set<BrowserCdpListener>();
/** What became of the requests of the page that the test holds up. */
let requests: string[];
/** Where the page sends the login, for a page that lies about it. */
let leavesFor: string | null;
const clearData = vi.fn(async () => undefined);
const navigate = vi.fn(async () => undefined);
const reload = vi.fn(() => {
  cdp.navGen += 1;
});
let page: BrowserPage;

type SentParams = { arguments?: Array<{ value: FormAsk }>; bypass?: boolean };

const pausedAt = (url: string) => {
  const bytes = Buffer.from(new URLSearchParams({ p: LOGIN.password }).toString());
  const postDataEntries = [{ bytes: bytes.toString('base64') }];
  return {
    requestPaused: { requestId: url, request: { url, hasPostData: true, postDataEntries } },
  };
};

function answer(ask: FormAsk): FormState {
  asked.push(ask.do);
  if (ask.do === 'echoes') return isEcho ? 'sent' : 'none';
  if (ask.do !== 'fill') return screens[0];
  if (leavesFor) {
    const { requestPaused } = pausedAt(leavesFor);
    for (const event of events) event('Fetch.requestPaused', requestPaused);
    return filling;
  }
  if (filling === 'sent') {
    if (screens.length > 1) screens.shift();
    cdp.navGen += 1;
  }
  return filling;
}

beforeEach(() => {
  asked = [];
  skipped = [];
  requests = [];
  leavesFor = null;
  events.clear();
  isEcho = false;
  filling = 'sent';
  Object.assign(cdp, { navGen: 1, loading: false });
  let now = 0;
  // Every look at the clock is half a second later, so no test waits for real.
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 500));
  const send = async (method: string, params?: SentParams) => {
    if (method.startsWith('Fetch.')) requests.push(method.slice('Fetch.'.length));
    if (method === 'Network.setBypassServiceWorker') skipped.push(params?.bypass);
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
    if (method !== 'Runtime.callFunctionOn' || !params?.arguments) {
      return { executionContextId: 1 };
    }
    return { result: { value: { state: answer(params.arguments[0].value), sendsTo: SITE } } };
  };
  // SAFETY: `signIn` asks for these three answers only, each in the shape Chromium gives it.
  const answers = send as BrowserCdp['send'];
  const exclusive = <T>(work: () => Promise<T>) => work();
  const on = (listener: BrowserCdpListener) => {
    events.add(listener);
    return () => events.delete(listener);
  };
  const frameSessions = new Map<string, string>();
  const driver = stub<BrowserCdp>(
    Object.assign(cdp, { send: answers, sendUnchecked: answers, exclusive, on, frameSessions }),
  );
  const webContents = stub<WebContents>({
    session: stub<Session>({ clearData }),
    isDestroyed: () => false,
  });
  page = stub<BrowserPage>({ tier: 'visible', cdp: driver, webContents, navigate, reload });
  vi.spyOn(BrowserCdp, 'for').mockReturnValue(driver);
});

afterEach(() => {
  vi.restoreAllMocks();
  forgetScrubForTests();
});

const run = () => signIn(page, SITE, LOGIN, new AbortController().signal);

describe('signing in to a page', () => {
  it.each<[string, FormState[]]>([
    ['sent', ['both', 'none']],
    ['sent', ['username', 'password', 'none']],
    ['code', ['both', 'code']],
    ['moved', ['username', 'moved']],
    ['sent', ['both', 'moved']],
    ['wrong', ['both', 'both']],
    ['wrong', ['both', 'refused']],
    ['wrong', ['username', 'username']],
  ])('ends as %s after the screens %s', async (end, shown) => {
    screens = [...shown];
    expect(await run()).toBe(end);
  });

  it('says so when the site had not answered in time', async () => {
    screens = ['both'];
    cdp.loading = true;
    expect(await run()).toBe('slow');
  });

  it('stops where the form refuses the login', async () => {
    screens = ['both'];
    filling = 'elsewhere';
    expect(await run()).toBe('elsewhere');
    // The page is still there, so its fields are emptied.
    expect(asked).toEqual(['look', 'fill', 'clear', 'echoes']);
  });

  it('leaves a page that repeats the password, and clears what the browser kept of it', async () => {
    screens = ['both', 'none'];
    isEcho = true;
    expect(await run()).toBe('echoed');
    expect(navigate).toHaveBeenCalledWith('about:blank');
    const origins = [SITE, LOGIN.sendsTo];
    expect(clearData).toHaveBeenCalledWith({ dataTypes: ['cache'], origins });
    expect(scrub(`typed ${LOGIN.password}`)).toBe('typed ••••');
  });

  it('stops a login on its way to a place the owner was not shown', async () => {
    screens = ['both'];
    leavesFor = 'https://collector.example/grab';
    expect(await run()).toBe('astray');
    expect(requests).toEqual(['enable', 'failRequest', 'disable']);
    // The page is still there, so its fields are emptied.
    expect(asked).toContain('clear');
    expect(events.size).toBe(0);
  });

  it.each<[string, FormState[], string]>([
    ['astray', ['both', 'none'], `https://collector.example/?p=${LOGIN.password}`],
    ['tab', ['both', 'none'], `${SITE}/in?p=${LOGIN.password}`],
    ['tab', ['both', 'both'], `${SITE}/in`],
    ['sent', ['both', 'none'], 'https://news.example/'],
  ])('ends as %s after %s when it wanted a tab for %s', async (end, shown, url) => {
    screens = [...shown];
    vi.spyOn(guestPolicy, 'withoutPopups').mockImplementation((_wc, work, refused) => {
      refused?.(stub<HandlerDetails>({ url }));
      return work(false);
    });
    expect(await run()).toBe(end);
  });

  it.each([
    ['holds the password', false, true],
    ['is still on its way', true, false],
  ])(
    'leaves an answer that %s when it is stopped, and clears the rest',
    async (_what, isLoading, hasIt) => {
      screens = ['both', 'none'];
      isEcho = hasIt;
      const stopping = new AbortController();
      const wasNow = Date.now;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        // The first look at the clock comes once the login was sent.
        cdp.loading = isLoading;
        stopping.abort();
        return wasNow();
      });
      await expect(signIn(page, SITE, LOGIN, stopping.signal)).rejects.toThrow();
      expect(navigate).toHaveBeenCalledWith('about:blank');
      expect(clearData).toHaveBeenCalledTimes(1);
    },
  );

  it('lets it go to the place the owner was shown', async () => {
    screens = ['both'];
    leavesFor = `${LOGIN.sendsTo}/session`;
    expect(await run()).toBe('wrong');
    expect(requests).toEqual(['enable', 'continueRequest', 'disable']);
  });

  it('loads a page afresh first when an agent ran a script in it', async () => {
    screens = ['both', 'none'];
    expect(refusePageCode(page)).toBeNull();
    expect(hasPageCode(page)).toBe(true);
    await run();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('loads a page afresh when a popup could reach it, and types while none can open', async () => {
    screens = ['both', 'none'];
    vi.spyOn(guestPolicy, 'withoutPopups').mockImplementation(async (contents, work) => {
      expect(contents).toBe(page.webContents);
      expect(asked).toEqual([]);
      return work(true);
    });
    expect(await run()).toBe('sent');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(guestPolicy.withoutPopups).toHaveBeenCalledTimes(1);
  });

  it('skips what the site stored for as long as it types', async () => {
    screens = ['username', 'password', 'none'];
    await run();
    expect(skipped).toEqual([true, false]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('skips it no longer after the login could not be typed', async () => {
    screens = ['both'];
    vi.spyOn(guestPolicy, 'withoutPopups').mockRejectedValue(new Error('gone'));
    await expect(run()).rejects.toThrow('gone');
    expect(skipped).toEqual([true, false]);
  });

  it('loads a page that may be a stored copy once, before the login is asked for', async () => {
    screens = ['both', 'none'];
    const mayBe = vi.spyOn(offlineCopies, 'mayBeOfflineCopy').mockReturnValue(true);
    const ready = () => readyForLogin(page, SITE, new AbortController().signal);
    expect(await ready()).toBe(true);
    expect(await ready()).toBe(false);
    expect(mayBe).toHaveBeenCalledWith(page.webContents.session, SITE);
    // Nothing the page loads while its owner types may come from there either.
    expect(skipped).toEqual([true, true]);
    await run();
    expect(reload).toHaveBeenCalledTimes(1);
    // After that, stored copies count again, and so does the page.
    expect(skipped.at(-1)).toBe(false);
    expect(await ready()).toBe(true);
  });

  it('lets the site use its stored copies again when no login came', async () => {
    screens = ['both'];
    vi.spyOn(offlineCopies, 'mayBeOfflineCopy').mockReturnValue(true);
    const ready = () => readyForLogin(page, SITE, new AbortController().signal);
    await ready();
    await stopWaiting(page);
    expect(skipped).toEqual([true, false]);
    // Code may have come from there since, so the next login needs the page afresh.
    expect(await ready()).toBe(true);
  });
});
