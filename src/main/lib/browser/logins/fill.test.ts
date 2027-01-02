import type { HandlerDetails, Session, WebContents } from 'electron';
import type { BrowserDialogInfo } from '../../../../shared/types/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as sentry from '../../sentry/init';
import { BrowserCdp } from '../driver';
import * as guestPolicy from '../safety/guest-policy';
import * as offlineCopies from '../safety/offline-copies';
import { stub } from '../test-stub';
import type { BrowserCdpListener, BrowserPage } from '../types';
import { readyForLogin, signIn, stopWaiting } from './fill';
import type { FormAsk, FormSeen, FormState } from './login-form';
import { hasPageCode, refusePageCode } from './page-code';
import { forgetScrubForTests, scrub } from './scrub';

const SITE = 'https://shop.example';
const LOGIN = { username: 'sam', password: 'hunter-22', sendsTo: 'https://login.example' };

interface FakeCdp {
  navGen: number;
  loading: boolean;
  pendingDialog: BrowserDialogInfo | null;
  handleDialog: (accept: boolean) => Promise<void>;
}

/** What the site shows: one screen after the other, each a new document. */
let screens: FormState[];
let asked: FormAsk['do'][];
/** The page shows a new password only to who says it is one. */
let isUnmarked: boolean;
let isEcho: boolean;
/** How often the page has the password in a field when that is emptied. */
let puts: number;
let filling: FormState;
/** Each time Frink was told to skip the copies a site stored, or no longer to. */
let skipped: Array<boolean | undefined>;
const cdp: FakeCdp = {
  navGen: 1,
  loading: false,
  pendingDialog: null,
  handleDialog: async (accept) => {
    answered.push(accept);
    if (opens && opens.more > 0) {
      opens.more -= 1;
      setImmediate(() => emit('Page.javascriptDialogOpening', {}));
    } else cdp.pendingDialog = null;
    screens = [behind];
  },
};
/** What each look finds once the login was sent; the last one stays. `box`: one opens during the
 * look. `asks`: the page sends a request. It has the answer at `pauses`, or `told` with the form. */
let looks: Array<FormState | 'grey' | 'box' | 'asks' | 'pauses' | 'told'>;
/** A message box the page answers a login with, how many follow it, and what it shows after them. */
let opens: (BrowserDialogInfo & { more: number }) | null;
let answered: boolean[];
/** How far the clock goes with each look at it. */
let tickMs: number;
let behind: FormState;
const events = new Set<BrowserCdpListener>();
const emit = (...event: Parameters<BrowserCdpListener>) => events.forEach((hear) => hear(...event));
/** What became of the requests of the page that the test holds up. */
let requests: string[];
/** Where the page sends the login, for a page that lies about it. */
let leavesFor: string | null;
const clearData = vi.fn(async () => undefined);
const navigate = vi.fn(async (_url: string): Promise<void> => undefined);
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

type Seen = Partial<FormSeen> | Promise<never>;

function lookAgain(look: (typeof looks)[number]): Seen {
  const request = { requestId: 'login', type: 'Fetch' };
  if (look === 'asks') emit('Network.requestWillBeSent', request);
  if (look === 'told' || look === 'pauses') emit('Network.loadingFinished', request);
  if (look === 'grey') return { state: 'none', isBusy: true };
  if (look === 'asks' || look === 'pauses') return { state: 'none' };
  if (look === 'told') return { state: 'both' };
  if (look !== 'box') return { state: look };
  cdp.pendingDialog = { type: 'alert', message: 'Wrong password' };
  emit('Page.javascriptDialogOpening', {});
  return new Promise<never>(() => undefined);
}

function see(ask: FormAsk): Seen {
  const isLater = ask.do === 'look' && asked.includes('fill') && looks.length > 0;
  if (!isLater) return { state: answer(ask) };
  asked.push(ask.do);
  return lookAgain(looks.length > 1 ? (looks.shift() ?? 'none') : looks[0]);
}

function answer(ask: FormAsk): FormState {
  asked.push(ask.do);
  if (ask.do === 'echoes') return isEcho ? 'sent' : 'none';
  if (ask.do === 'clear')
    return asked.filter((one) => one === 'clear').length > puts ? 'none' : 'password';
  if (isUnmarked && ask.do === 'look' && !ask.isNew) return 'both';
  if (ask.do !== 'fill') return screens[0];
  if (leavesFor) {
    const { requestPaused } = pausedAt(leavesFor);
    for (const event of events) event('Fetch.requestPaused', requestPaused);
    return filling;
  }
  if (opens) {
    cdp.pendingDialog = opens;
    return filling;
  }
  if (filling === 'sent') {
    if (screens.length > 1) screens.shift();
    if (looks.length === 0) cdp.navGen += 1;
  }
  return filling;
}

beforeEach(() => {
  asked = [];
  skipped = [];
  requests = [];
  leavesFor = null;
  opens = null;
  answered = [];
  looks = [];
  events.clear();
  isEcho = false;
  isUnmarked = false;
  puts = 0;
  filling = 'sent';
  Object.assign(cdp, { navGen: 1, loading: false, pendingDialog: null });
  let now = 0;
  tickMs = 500;
  // Every look at the clock is half a second later, so no test waits for real.
  vi.spyOn(Date, 'now').mockImplementation(() => (now += tickMs));
  const send = async (method: string, params?: SentParams) => {
    if (method.startsWith('Fetch.')) requests.push(method.slice('Fetch.'.length));
    if (method === 'Network.setBypassServiceWorker') skipped.push(params?.bypass);
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
    if (method !== 'Runtime.callFunctionOn' || !params?.arguments) {
      return { executionContextId: 1 };
    }
    // A page says nothing while its box is open.
    if (cdp.pendingDialog) throw new Error('A box is open');
    return { result: { value: { sendsTo: SITE, ...(await see(params.arguments[0].value)) } } };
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

const run = (isNew?: boolean) => signIn(page, SITE, LOGIN, new AbortController().signal, isNew);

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
    // Each of these can follow a wrong login, so it is not kept as one that works.
    ['new', ['both', 'new']],
    ['new', ['username', 'new']],
    ['several', ['both', 'several']],
  ])('ends as %s after the screens %s', async (end, shown) => {
    screens = [...shown];
    expect(await run()).toBe(end);
  });

  it.each<[string, FormState[], boolean]>([
    ['sent', ['new', 'none'], false],
    // The page to sign in on often follows.
    ['sent', ['new', 'both'], false],
    ['code', ['new', 'code'], false],
    ['wrong', ['new', 'new'], false],
    ['wrong', ['new', 'unfinished'], false],
    ['wrong', ['new', 'refused'], false],
    ['unclear', ['new', 'new'], true],
    ['unclear', ['new', 'several'], false],
  ])('with a new password, ends as %s after the screens %s', async (end, shown, unmarked) => {
    screens = [...shown];
    isUnmarked = unmarked;
    expect(await run(true)).toBe(end);
  });

  it.each([
    [undefined, 'unclear'],
    [true, 'sent'],
  ])('reads a login form in place of one marked new, called new: %s, as %s', async (isNew, end) => {
    screens = ['new'];
    looks = ['both'];
    expect(await run(isNew)).toBe(end);
  });

  it('types no new password in a form that became unfinished', async () => {
    screens = ['new'];
    filling = 'unfinished';
    expect(await run(true)).toBe('unfinished');
  });

  it.each([
    ['alert', 'both', 'wrong'],
    ['alert', 'none', 'sent'],
    ['confirm', 'both', 'asked'],
    ['prompt', 'none', 'asked'],
  ] as const)(
    'after a page answers with %s and then shows %s, ends as %s',
    async (type, then, end) => {
      screens = ['both'];
      opens = { type, message: 'Wrong password', more: 0 };
      behind = then;
      expect(await run()).toBe(end);
    },
  );

  it('leaves no login behind a box that gives a choice, and never says yes to it', async () => {
    screens = ['both'];
    opens = { type: 'confirm', message: 'Wrong password. Again?', more: 0 };
    behind = 'both';
    await run();
    expect(answered).toEqual([false]);
    expect(asked.filter((one) => one === 'clear')).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('closes a row of boxes as they open, and then empties the page', async () => {
    screens = ['both'];
    opens = { type: 'confirm', message: 'Again?', more: 4 };
    behind = 'both';
    expect(await run()).toBe('asked');
    expect(answered).toEqual([false, false, false, false, false]);
    expect(asked.filter((one) => one === 'clear')).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('leaves a page whose boxes do not end, and tries again when that fails', async () => {
    screens = ['both'];
    opens = { type: 'confirm', message: 'Again?', more: Infinity };
    behind = 'both';
    navigate.mockRejectedValueOnce(new Error('A box held it up'));
    expect(await run()).toBe('asked');
    expect(asked).not.toContain('clear');
    expect(navigate.mock.calls).toEqual([['about:blank'], ['about:blank']]);
  });

  it.each([
    ['until no field has the password', 2, 3, []],
    [
      'and leaves a page that keeps putting it back',
      Infinity,
      expect.any(Number),
      [['about:blank']],
    ],
  ])('empties the page %s', async (_what, times, clears, left) => {
    screens = ['both'];
    looks = ['both'];
    puts = times;
    expect(await run()).toBe('wrong');
    expect(asked.filter((one) => one === 'clear').length).toEqual(clears);
    expect(navigate.mock.calls).toEqual(left);
  });

  it.each<[string, () => void]>([
    ['empty', () => (opens = { type: 'confirm', message: 'Again?', more: Infinity })],
    ['leave after it repeated the password', () => (isEcho = true)],
  ])('never says how it went on a page that it can not %s', async (_what, set) => {
    screens = ['both'];
    behind = 'both';
    set();
    navigate.mockRejectedValue(new Error('A box held it up'));
    const capture = vi.spyOn(sentry, 'captureMainMessage').mockReturnValue(undefined);
    await expect(run()).rejects.toThrow('may still hold the login');
    const report = JSON.stringify(capture.mock.calls);
    expect(report).toContain('neither emptied nor left');
    expect(report).not.toMatch(/shop|sam|hunter/);
    expect(clearData).toHaveBeenCalledTimes(1);
    navigate.mockResolvedValue(undefined);
  });

  it.each<[string, string, typeof looks]>([
    ['wrong', 'comes back a moment after a box', ['none', 'none', 'box', 'none', 'both']],
    ['wrong', 'comes back after a box that opened during a look', ['box', 'both']],
    ['sent', 'stays away after such a box', ['box', 'none']],
    ['wrong', 'is greyed out for a while', ['grey', 'grey', 'grey', 'grey', 'both']],
    ['slow', 'stays greyed out', ['grey']],
    ['wrong', 'comes back with the answer', ['asks', 'none', 'none', 'none', 'told']],
    ['wrong', 'comes back a moment after the answer', ['asks', 'none', 'none', 'pauses', 'both']],
    ['slow', 'is gone and no answer came', ['asks', 'none']],
    ['code', 'makes way for a code while a request stays open', ['asks', 'code']],
  ])('ends as %s when the form %s', async (end, _what, found) => {
    screens = ['both'];
    looks = [...found];
    tickMs = 300;
    expect(await run()).toBe(end);
  });

  it('can not say how it went when the form goes only at the last moment', async () => {
    screens = ['both'];
    looks = [...Array<'both'>(6).fill('both'), 'none'];
    tickMs = 900;
    expect(await run()).toBe('slow');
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
      let now = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        // The first look at the clock comes once the login was sent.
        cdp.loading = isLoading;
        stopping.abort();
        return (now += tickMs);
      });
      await expect(signIn(page, SITE, LOGIN, stopping.signal)).rejects.toThrow('aborted');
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

  it('lets the site use it again before the next one gets its turn at the page', async () => {
    screens = ['both', 'none'];
    let atTurnEnd: typeof skipped = [];
    const exclusive = async <T>(work: () => Promise<T>) => {
      const value = await work();
      atTurnEnd = [...skipped];
      return value;
    };
    vi.spyOn(BrowserCdp.for(page.webContents), 'exclusive').mockImplementation(exclusive);
    await run();
    expect(atTurnEnd).toEqual([true, false]);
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
