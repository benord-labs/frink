import { EventEmitter } from 'node:events';
import { type Context, createContext, runInContext } from 'node:vm';
import type {
  Cookies,
  Debugger,
  HandlerDetails,
  NavigationHistory,
  ServiceWorkers,
  Session,
  WebContents,
  WebFrameMain,
  WebPreferences,
  WindowOpenHandlerResponse,
} from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { browserDeps, getBrowserRegistry, openUnseenPage, type PageRequest, readPage } from '..';
import { chats } from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import { makeLocalChat } from '../../trpc/routers/chats/test-factories';
import { MAX_LIVE_PAGES } from '../browser-registry';
import { BROWSER_PARTITION } from '../profile';
import { isUnseen } from '../safety';
import { stub } from '../test-stub';
import type { CdpParams, CdpValue } from '../types';

const SITE = 'https://www.example.com';
const LOGIN = 'https://login.example.net';

type Listener = Parameters<EventEmitter['on']>[1];
type Remote = { value?: CdpValue; objectId?: string };
/** The page a document is, with the worlds made in it. */
type Shown = { url: string; world: Context; cut: AbortController };

/** A thrown error, or anything else, as the protocol tells it. */
const thrownSchema = z.union([
  z.object({ name: z.string(), message: z.string() }).transform((error) => ({
    description: `${error.name}: ${error.message}\n    at <anonymous>:1:7`,
  })),
  z.coerce.string().transform((value) => ({ value })),
]);
const plainSchema = z.union([z.string(), z.number(), z.null()]);

type Web = {
  sentTo: Map<string, string>;
  broken: Set<string>;
  silent: Set<string>;
  /** Where the page goes right before or after a world is made for the script. */
  moves: { when: 'before' | 'after'; to: string } | null;
};

/** What the web does with an address; one that is not here loads as it is. */
const web: Web = { sentTo: new Map(), broken: new Set(), silent: new Set(), moves: null };

/** Contents that load addresses and run scripts for real, in a Node context for each document. */
class FakePage extends EventEmitter {
  static made: FakePage[] = [];
  readonly id = FakePage.made.push(this);
  readonly wire = new EventEmitter();
  readonly sent: Array<{ method: string; params: CdpParams; sessionId?: string }> = [];
  /** How much was sent by the time a session said it is on. */
  readonly answered: Array<{ sessionId?: string; sent: number }> = [];
  readonly printed: string[] = [];
  readonly ran: string[] = [];
  muted = false;
  userAgent = '';
  frameRate: number | null = null;
  closed = false;
  private destroyed = false;
  openWindow: (details: Partial<HandlerDetails>) => WindowOpenHandlerResponse = () => ({
    action: 'allow',
  });
  private shown = this.document('about:blank');
  private loading = false;
  private readonly values = new Map<string, CdpValue>();
  private readonly worlds = new Map<string, Shown>();

  private readonly session: Session = stub<Session>({
    on: () => this.session,
    off: () => this.session,
    getUserAgent: () =>
      '(KHTML, like Gecko) Frink/1.0 Chrome/152.0.1.2 Electron/44.4.3 Safari/537.36',
    setUserAgent: () => undefined,
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    setDevicePermissionHandler: () => undefined,
    setDisplayMediaRequestHandler: () => undefined,
    cookies: stub<Cookies>({ get: async () => [], flushStore: async () => undefined }),
    serviceWorkers: stub<ServiceWorkers>({
      getAllRunning: () => ({}),
      on: () => this.session.serviceWorkers,
    }),
  });
  private readonly debugger: Debugger = stub<Debugger>({
    attach: () => undefined,
    isAttached: () => false,
    sendCommand: (method: string, params: CdpParams = {}, sessionId?: string) =>
      this.command(method, params, sessionId),
    on: (event: string, listener: Listener) => {
      this.wire.on(event, listener);
      return this.debugger;
    },
  });
  readonly webContents: WebContents = this.contents();

  constructor(readonly webPreferences: WebPreferences) {
    super();
  }

  private contents(): WebContents {
    const own: WebContents = stub<WebContents>({
      id: this.id,
      session: this.session,
      debugger: this.debugger,
      navigationHistory: stub<NavigationHistory>({
        canGoBack: () => false,
        canGoForward: () => false,
      }),
      on: (event: string, listener: Listener) => (this.on(event, listener), own),
      once: (event: string, listener: Listener) => (this.once(event, listener), own),
      off: (event: string, listener: Listener) => (this.off(event, listener), own),
      setWindowOpenHandler: (handler) => {
        this.openWindow = (details) => handler(stub<HandlerDetails>(details));
      },
      setAudioMuted: (muted) => void (this.muted = muted),
      setUserAgent: (userAgent) => void (this.userAgent = userAgent),
      setFrameRate: (rate) => void (this.frameRate = rate),
      loadURL: (url) => this.load(url),
      getURL: () => this.shown.url,
      getTitle: () => '',
      getZoomFactor: () => 1,
      isLoading: () => this.loading,
      isLoadingMainFrame: () => this.loading,
      isDestroyed: () => this.destroyed,
      close: () => this.close(),
    });
    Object.defineProperty(own, 'mainFrame', {
      get: () => stub<WebFrameMain>({ origin: this.origin }),
    });
    return own;
  }

  /** How many results of scripts it still holds. */
  get held(): number {
    return this.values.size;
  }

  /** How many wait to hear that it is gone. */
  get waiting(): number {
    return this.listenerCount('destroyed') + this.listenerCount('render-process-gone');
  }

  private get origin(): string {
    return web.broken.has(this.shown.url) ? 'null' : new URL(this.shown.url).origin;
  }

  private document(url: string): Shown {
    const { printed } = this;
    class Document {
      execCommand(command: string): boolean {
        printed.push(command);
        return true;
      }
    }
    const window = { print: () => void printed.push('window.print') };
    const document = new Document();
    const world = createContext({
      location: { href: url },
      window,
      Document,
      document,
      setTimeout,
    });
    return { url, world, cut: new AbortController() };
  }

  /** The page goes to another address, which ends the scripts of the one it was on. */
  go(url: string): Promise<void> {
    const last = this.shown;
    this.loading = true;
    last.cut.abort(new Error('Inspected target navigated or closed'));
    // Where it is comes to be known a moment after its scripts ended, as in Chromium.
    return new Promise((resolve) => {
      setTimeout(() => {
        this.shown = this.document(url);
        this.loading = false;
        this.emit('did-navigate', {}, url);
        this.emit('did-stop-loading');
        resolve();
      });
    });
  }

  close(): void {
    this.closed = true;
    this.shown.cut.abort(new Error('target closed while handling command'));
    // The debugger hears of it first, as in Chromium.
    setTimeout(() => {
      this.destroyed = true;
      this.emit('destroyed');
    });
  }

  private async load(url: string): Promise<void> {
    if (web.silent.has(url)) return new Promise(() => undefined);
    this.shown = this.document(web.sentTo.get(url) ?? url);
    if (web.broken.has(url)) throw new Error(`ERR_NAME_NOT_RESOLVED (-105) loading '${url}'`);
  }

  private command(method: string, params: CdpParams, sessionId?: string): Promise<CdpParams> {
    this.sent.push({ method, params, ...(sessionId && { sessionId }) });
    switch (method) {
      case 'Page.enable':
        return new Promise((resolve) => {
          setTimeout(() => {
            this.answered.push({ sessionId, sent: this.sent.length });
            resolve({});
          });
        });
      case 'Page.getFrameTree':
        return Promise.resolve({ frameTree: { frame: { id: 'main' } } });
      case 'Page.createIsolatedWorld':
        return this.makeWorld(String(params.worldName));
      case 'Runtime.evaluate':
        return this.evaluate(params);
      case 'Runtime.callFunctionOn':
        return this.call(params);
      case 'Runtime.releaseObject':
        this.values.delete(String(params.objectId));
        return Promise.resolve({});
      default:
        return Promise.resolve({});
    }
  }

  private async makeWorld(name: string): Promise<CdpParams> {
    if (web.moves?.when === 'before') await this.go(web.moves.to);
    const id = this.worlds.size + 1;
    const uniqueId = `${this.id}.${id}`;
    this.worlds.set(uniqueId, this.shown);
    const context = { id, name, uniqueId, origin: this.origin };
    this.wire.emit('message', {}, 'Runtime.executionContextCreated', { context });
    if (web.moves?.when === 'after') await this.go(web.moves.to);
    return { executionContextId: id };
  }

  /** The document a script was sent to, if the page still shows it. */
  private documentOf({ uniqueContextId }: CdpParams): Shown {
    const known = this.worlds.get(String(uniqueContextId));
    if (!known || known !== this.shown) throw new Error('uniqueContextId not found');
    return known;
  }

  private async evaluate(params: CdpParams): Promise<CdpParams> {
    if (params.uniqueContextId === undefined) return {};
    const code = String(params.expression);
    const { world, cut } = this.documentOf(params);
    this.ran.push(code);
    const over = new Promise<never>((_, reject) =>
      cut.signal.addEventListener('abort', () => reject(cut.signal.reason)),
    );
    return this.settle(Promise.race([this.start(code, world), over]), cut.signal);
  }

  private async start(code: string, world: Context): Promise<CdpValue> {
    return runInContext(code, world);
  }

  /** The protocol's reply: a value, or what the script threw. */
  private async settle(value: Promise<CdpValue>, cut: AbortSignal): Promise<CdpParams> {
    try {
      return { result: this.hold(await value) };
    } catch (error) {
      if (cut.aborted) throw error;
      return {
        result: {},
        exceptionDetails: { text: 'Uncaught', exception: thrownSchema.parse(error) },
      };
    }
  }

  private hold(value: CdpValue): Remote {
    const plain = plainSchema.safeParse(value);
    if (plain.success) return { value: plain.data };
    if (value === undefined) return {};
    const objectId = String(this.values.size);
    this.values.set(objectId, value);
    return { objectId };
  }

  private async call(params: CdpParams): Promise<CdpParams> {
    const { world, cut } = this.documentOf(params);
    // SAFETY: the code under test sends its arguments as the protocol's list of values.
    const given = params.arguments as Remote[];
    const args = given.map(({ objectId, value }) =>
      objectId === undefined ? value : this.values.get(objectId),
    );
    const run = async (): Promise<CdpValue> =>
      runInContext(`(${String(params.functionDeclaration)})`, world)(...args);
    try {
      return { result: { value: await run() } };
    } catch (error) {
      if (cut.signal.aborted) throw error;
      return {
        result: {},
        exceptionDetails: { text: 'Uncaught', exception: thrownSchema.parse(error) },
      };
    }
  }
}

browserDeps.createView = (webPreferences) => ({
  webContents: new FakePage(webPreferences).webContents,
  setBounds: () => undefined,
  setVisible: () => undefined,
  attach: () => undefined,
  detach: () => undefined,
});

const newest = (): FakePage => {
  const page = FakePage.made.at(-1);
  if (!page) throw new Error('No page was opened');
  return page;
};
const read = (request: Partial<PageRequest> = {}) =>
  readPage({
    url: `${SITE}/new`,
    script: '1',
    sites: [SITE],
    timeoutMs: 5_000,
    signal: new AbortController().signal,
    ...request,
  });
/** The app's script, once it runs. */
const scriptRuns = (script: string) => vi.waitFor(() => expect(newest().ran).toContain(script));

const FOREVER = 'new Promise(() => {})';
let db: TestDb;

beforeEach(() => {
  db = freshDb();
  browserDeps.getDatabase = () => db;
});

afterEach(() => {
  // However it ended, no page is left behind.
  expect(
    FakePage.made.filter(({ closed, webContents }) => isUnseen(webContents) && !closed),
  ).toEqual([]);
  web.sentTo.clear();
  web.broken.clear();
  web.silent.clear();
  web.moves = null;
});

describe('a read', () => {
  it('gives what the script ends in and where the page is, from the profile the chats share', async () => {
    const script = '(async () => ({ at: location.href, rows: [1, "two", null] }))()';
    const { end, ...said } = await read({ url: `${SITE}/new?page=2#top`, script });
    expect(end).toBe('read');
    expect(said).toEqual({
      url: `${SITE}/new?page=2#top`,
      json: JSON.stringify({ at: `${SITE}/new?page=2#top`, rows: [1, 'two', null] }),
    });
    expect(newest().webPreferences).toMatchObject({
      partition: BROWSER_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      disableDialogs: true,
      offscreen: true,
      backgroundThrottling: false,
    });
    expect(newest().webPreferences.preload).toBeUndefined();
  });

  it('is laid out in full, silent, and in a world the page cannot reach', async () => {
    await read();
    const page = newest();
    expect(page.muted).toBe(true);
    expect(page.userAgent).toBe('(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36');
    const paramsOf = (method: string) => page.sent.find((sent) => sent.method === method)?.params;
    expect(paramsOf('Emulation.setDeviceMetricsOverride')).toMatchObject({
      width: 1280,
      height: 1600,
    });
    expect(paramsOf('Page.createIsolatedWorld')).toMatchObject({ frameId: 'main' });
    expect(page.sent.map(({ method }) => method)).not.toContain('Emulation.setUserAgentOverride');
  });

  it('cannot print, whatever the case it is asked in, and can still copy', async () => {
    const script = `[window.print(), ...['print', 'PRINT', { toString: () => 'Print' }, 'copy']
      .map((command) => document.execCommand(command))]`;
    expect(await read({ script })).toMatchObject({ json: '[null,false,false,false,true]' });
    expect(newest().printed).toEqual(['copy']);
  });

  it('holds back a frame of another site until that cannot print either', async () => {
    const reading = read({ script: FOREVER, timeoutMs: 1_000 });
    await scriptRuns(FOREVER);
    const { sent, wire } = newest();
    const hold = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
    const last = (sessionId?: string) => (method: string) =>
      sent.findLast((each) => each.sessionId === sessionId && each.method === method)?.params;
    expect(last()('Target.setAutoAttach')).toEqual(hold);
    const noPrinting = last()('Page.addScriptToEvaluateOnNewDocument');
    expect(noPrinting?.source).toMatch('window.print');
    for (const type of ['iframe', 'worker']) {
      const targetInfo = { targetId: type, type };
      wire.emit('message', {}, 'Target.attachedToTarget', { sessionId: type, targetInfo });
    }
    const start = 'Runtime.runIfWaitingForDebugger';
    for (const each of ['iframe', 'worker']) {
      await vi.waitFor(() => expect(last(each)(start)).toBeDefined());
    }
    expect(last('iframe')('Target.setAutoAttach')).toEqual(hold);
    expect(last('iframe')('Page.addScriptToEvaluateOnNewDocument')).toEqual(noPrinting);
    // One told to start before it has answered never does.
    const ready = newest().answered.find(({ sessionId }) => sessionId === 'iframe')?.sent;
    const started = sent.findIndex((each) => each.sessionId === 'iframe' && each.method === start);
    expect(started).toBeGreaterThanOrEqual(ready ?? Infinity);
    expect(last('worker')('Page.enable')).toBeUndefined();
    await reading;
  });

  it('takes no place from the pages chats have open, and shows in no chat', async () => {
    const chatIds = ['chat-a', 'chat-b'];
    for (const id of chatIds) {
      db.insert(chats).values(makeLocalChat({ id })).run();
      const session = await getBrowserRegistry().ensureSession(id);
      for (let n = 0; n < MAX_LIVE_PAGES / 2; n++) {
        await session.openPage({ url: `${SITE}/${n}`, ownerSubChatId: null, activate: true });
      }
    }
    const pages = () =>
      chatIds.map((id) =>
        getBrowserRegistry()
          .getSession(id)
          ?.pages.map((page) => page.id),
      );
    const before = pages();
    expect(getBrowserRegistry().liveCount).toBe(MAX_LIVE_PAGES);
    const reading = read({ script: FOREVER, timeoutMs: 1_000 });
    await scriptRuns(FOREVER);
    expect(getBrowserRegistry().liveCount).toBe(MAX_LIVE_PAGES);
    await reading;
    expect(getBrowserRegistry().liveCount).toBe(MAX_LIVE_PAGES);
    expect(pages()).toEqual(before);
    for (const id of chatIds) getBrowserRegistry().disposeSession(id);
  });

  it('opens no window, page or other app', async () => {
    const reading = read({ script: FOREVER, timeoutMs: 1_000 });
    await scriptRuns(FOREVER);
    const page = newest();
    const made = FakePage.made.length;
    for (const disposition of ['new-window', 'foreground-tab'] as const) {
      expect(page.openWindow({ url: `${SITE}/ad`, disposition })).toEqual({ action: 'deny' });
    }
    const event = { url: 'mailto:ada@example.com', isMainFrame: true, preventDefault: vi.fn() };
    page.emit('will-navigate', event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(FakePage.made).toHaveLength(made);
    await reading;
  });
});

describe('a page that stays open', () => {
  const ask = (script: string): PageRequest => ({
    url: `${SITE}/inbox`,
    script,
    sites: [SITE],
    timeoutMs: 5_000,
    signal: new AbortController().signal,
  });

  it('is loaded once, and each script finds it as the last one left it', async () => {
    const page = openUnseenPage();
    await page.read(ask('globalThis.seen = 1'));
    // Drawn only now and then, as nobody looks at it
    expect(newest().frameRate).toBe(1);
    expect(await page.read(ask('++globalThis.seen'))).toMatchObject({ end: 'read', json: '2' });
    const loads = newest().sent.filter(({ method }) => method === 'Page.createIsolatedWorld');
    expect(loads).toHaveLength(1);
    page.close();
  });

  it('piles up nothing, however often it is read', async () => {
    const page = openUnseenPage();
    await page.read(ask('[1]'));
    const { waiting } = newest();
    await page.read(ask('[1]'));
    expect(newest().held).toBe(0);
    expect(newest().waiting).toBe(waiting);
    page.close();
  });

  it('closes at once when it goes to another site between reads', async () => {
    const page = openUnseenPage();
    await page.read(ask('1'));
    expect(page.isOpen).toBe(true);
    await newest().go(`${LOGIN}/start?token=abc`);
    expect(newest().closed).toBe(true);
    expect(page.isOpen).toBe(false);
  });

  it('is still read after it loaded anew within the site', async () => {
    const page = openUnseenPage();
    await page.read(ask('1'));
    await newest().go(`${SITE}/inbox?again`);
    const again = { end: 'read', json: `"${SITE}/inbox?again"` };
    expect(await page.read(ask('location.href'))).toMatchObject(again);
    // Also while it is still on its way
    const going = newest().go(`${SITE}/inbox?later`);
    const later = { end: 'read', json: `"${SITE}/inbox?later"` };
    expect(await page.read(ask('location.href'))).toMatchObject(later);
    await going;
    page.close();
  });
});

describe('a page that goes elsewhere', () => {
  const SECRET = `${LOGIN}/start`;

  it('has no script run on another site, and says no more than where that is', async () => {
    web.sentTo.set(`${SITE}/new`, `${SECRET}?token=abc#def`);
    expect(await read({ script: 'location.href' })).toEqual({ end: 'left', url: SECRET });
    expect(newest().ran).toEqual([]);
  });

  it('may be sent to another site the owner allowed', async () => {
    web.sentTo.set(`${SITE}/new`, `${LOGIN}/list`);
    expect(await read({ script: '7', sites: [SITE, LOGIN] })).toEqual({
      end: 'read',
      url: `${LOGIN}/list`,
      json: '7',
    });
  });

  it.each(['before', 'after'] as const)(
    'gets no script when it moves right %s it is checked',
    async (when) => {
      web.moves = { when, to: `${SECRET}?token=abc` };
      expect(await read({ script: 'location.href' })).toEqual({ end: 'left', url: SECRET });
      expect(newest().ran).not.toContain('location.href');
    },
  );

  it('cuts the script off when it moves to another site, and gives none of what it held', async () => {
    const script = 'new Promise((done) => setTimeout(() => done(location.href), 200))';
    const reading = read({ script });
    await scriptRuns(script);
    void newest().go(`${SECRET}?token=abc`);
    expect(await reading).toEqual({ end: 'left', url: SECRET });
  });

  it('is an error that says where it went when it moves within the site', async () => {
    const reading = read({ script: FOREVER });
    await scriptRuns(FOREVER);
    void newest().go(`${SITE}/other?token=abc`);
    expect(await reading).toMatchObject({ end: 'failed', at: 'script', url: `${SITE}/other` });
  });
});

describe('a read that fails', () => {
  it.each([
    ['throws', 'throw new Error("boom")', 'Error: boom'],
    ['rejects', 'Promise.reject("nope")', 'nope'],
    ['is no JavaScript', 'a b', /^SyntaxError/],
    ['ends in nothing', 'undefined', /has to end in a value that is JSON/],
    ['ends in a function', '(() => 1)', /has to end in a value that is JSON/],
    ['ends in what JSON cannot hold', 'const a = {}; a.a = a; a', /^TypeError/],
    ['ends in too much', '"x".repeat(1024 * 1024)', /over 1 MB/],
    ['ends in too many bytes', '"é".repeat(600 * 1024)', /over 1 MB/],
  ])('says so when the script %s', async (_what, script, why) => {
    const failed = await read({ script });
    expect(failed).toEqual({ end: 'failed', at: 'script', why: expect.stringMatching(why) });
  });

  it('says why the page did not load', async () => {
    web.broken.add(`${SITE}/new`);
    expect(await read()).toEqual({
      end: 'failed',
      at: 'load',
      why: 'The page did not load (ERR_NAME_NOT_RESOLVED).',
    });
    expect(newest().ran).toEqual([]);
  });

  it('counts the page and the script against one limit', async () => {
    const tooLong = { end: 'failed', at: 'time' };
    web.silent.add(`${SITE}/slow`);
    expect(await read({ url: `${SITE}/slow`, timeoutMs: 50 })).toMatchObject(tooLong);
    expect(await read({ script: FOREVER, timeoutMs: 50 })).toMatchObject(tooLong);
  });

  it('ends when the page crashes or closes itself', async () => {
    web.silent.add(`${SITE}/slow`);
    const gone = { end: 'failed', at: 'load', why: 'The page closed itself or crashed.' };
    const crashing = read({ url: `${SITE}/slow` });
    newest().emit('render-process-gone');
    expect(await crashing).toEqual(gone);
    const closing = read({ url: `${SITE}/slow` });
    newest().close();
    expect(await closing).toEqual(gone);
  });

  it('counts as moved on when the page closes itself while the script runs', async () => {
    const reading = read({ script: FOREVER });
    await scriptRuns(FOREVER);
    newest().close();
    const why = 'The page went to another address, or closed, while the script ran.';
    expect(await reading).toMatchObject({ end: 'failed', at: 'script', why });
  });

  it('ends at once when it is called off, also before it began', async () => {
    const stop = new AbortController();
    const reading = read({ script: FOREVER, signal: stop.signal });
    await scriptRuns(FOREVER);
    stop.abort(new Error('Not needed anymore'));
    await expect(reading).rejects.toThrow('Not needed anymore');
    const made = FakePage.made.length;
    await expect(read({ signal: stop.signal })).rejects.toThrow('Not needed anymore');
    expect(FakePage.made).toHaveLength(made);
  });
});
