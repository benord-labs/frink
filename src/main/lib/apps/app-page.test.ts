import { EventEmitter } from 'node:events';
import type {
  Cookies,
  HandlerDetails,
  NavigationHistory,
  ServiceWorkers,
  Session,
  WebContents,
  WebPreferences,
  WindowOpenHandlerResponse,
} from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadErrorReason } from '../../../shared/lib/browser/load-error';
import { appBrowserKey, appLinksKey } from '../../../shared/types/apps';
import { browserDeps, getBrowserRegistry, keepBrowserSignedIn } from '../browser';
import { presentToSession } from '../browser/browser-ipc';
import { savedTabsStore } from '../browser/saved-tabs';
import { stub } from '../browser/test-stub';
import { chats } from '../db/schema';
import { botJobs } from '../db/schema/bot-jobs';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import { dispatchBrowserToolCall } from '../mcp/browser-tools';
import * as sentry from '../sentry/init';
import { browserRouter } from '../trpc/routers/browser';
import { makeLocalChat } from '../trpc/routers/chats/test-factories';
import { focusApp, openApp, removeApp } from '.';
import { appStorage, type InstalledApp, saveApp } from './installed';

type Listener = Parameters<EventEmitter['on']>[1];

/** Just enough of a page's contents for the browser to open it and for the page to go somewhere. */
class FakeContents extends EventEmitter {
  static made: FakeContents[] = [];
  readonly id = FakeContents.made.push(this);
  readonly loaded: string[] = [];
  readonly focus = vi.fn();
  readonly keptCookies = vi.fn(async () => undefined);
  destroyed = false;
  userAgent = '';
  openWindow: (details: Partial<HandlerDetails>) => WindowOpenHandlerResponse = () => ({
    action: 'deny',
  });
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
    cookies: stub<Cookies>({ get: async () => [], flushStore: this.keptCookies }),
    serviceWorkers: stub<ServiceWorkers>({
      getAllRunning: () => ({}),
      on: () => this.session.serviceWorkers,
    }),
  });
  /** The page's view of these contents. */
  readonly webContents: WebContents = stub<WebContents>({
    id: this.id,
    session: this.session,
    navigationHistory: stub<NavigationHistory>({
      canGoBack: () => false,
      canGoForward: () => false,
    }),
    on: (event: string, listener: Listener) => {
      this.on(event, listener);
      return this.webContents;
    },
    once: (event: string, listener: Listener) => {
      this.once(event, listener);
      return this.webContents;
    },
    off: (event: string, listener: Listener) => {
      this.off(event, listener);
      return this.webContents;
    },
    setUserAgent: (userAgent) => void (this.userAgent = userAgent),
    setWindowOpenHandler: (handler) => {
      this.openWindow = (details) => handler(stub<HandlerDetails>(details));
    },
    loadURL: async (url) => {
      this.loaded.push(url);
    },
    getURL: () => this.loaded.at(-1) ?? '',
    getTitle: () => '',
    focus: this.focus,
    isLoading: () => false,
    getZoomFactor: () => 1,
    isDestroyed: () => this.destroyed,
    close: () => {
      this.destroyed = true;
    },
  });
  constructor(readonly webPreferences: WebPreferences) {
    super();
  }
}

browserDeps.createView = (webPreferences) => ({
  webContents: new FakeContents(webPreferences).webContents,
  setBounds: () => undefined,
  setVisible: () => undefined,
  attach: () => undefined,
  detach: () => undefined,
});

const NOT_INSTALLED = "That app isn't in Frink anymore.";
const STOCKROOM: InstalledApp = {
  id: 'stockroom',
  name: 'Stockroom',
  description: '',
  origin: 'http://127.0.0.1:4321',
  page: '/stock',
  icon: null,
  mcp: null,
  local: null,
};

const pagesOf = (id: string) => getBrowserRegistry().getSession(appBrowserKey(id))?.pages ?? [];
const linksOf = (id: string) => getBrowserRegistry().getSession(appLinksKey(id))?.pages ?? [];

function newestContents(): FakeContents {
  const contents = FakeContents.made.at(-1);
  if (!contents) throw new Error('No page was opened');
  return contents;
}

let db: TestDb;

beforeEach(() => {
  db = freshDb();
  appStorage.getDatabase = () => db;
  browserDeps.getDatabase = () => db;
  for (const id of ['stockroom', 'notes']) {
    getBrowserRegistry().disposeSession(appBrowserKey(id));
    getBrowserRegistry().disposeSession(appLinksKey(id));
  }
  saveApp(STOCKROOM);
});

describe('opening an app', () => {
  it('makes one page, however often it is asked, and never reloads it', async () => {
    await Promise.all([openApp('stockroom'), openApp('stockroom')]);
    await openApp('stockroom');
    expect(pagesOf('stockroom')).toHaveLength(1);
    await vi.waitFor(() => expect(newestContents().loaded).toHaveLength(1));
    expect(newestContents().loaded).toEqual(['http://127.0.0.1:4321/stock']);
  });

  it('gives the page nothing of Frink, and storage no other app shares', async () => {
    const partitionOf = async (app: InstalledApp) => {
      saveApp(app);
      await openApp(app.id);
      const { webPreferences, userAgent } = newestContents();
      expect(userAgent).toBe('(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36');
      expect(webPreferences).toMatchObject({ sandbox: true, nodeIntegration: false });
      expect(webPreferences.preload).toBeUndefined();
      getBrowserRegistry().disposeSession(appBrowserKey(app.id));
      return webPreferences.partition;
    };
    const first = await partitionOf(STOCKROOM);
    expect(first).toMatch(/^persist:frink-app-stockroom-[0-9a-f]{12}$/);
    expect(await partitionOf(STOCKROOM)).toBe(first);
    const others = [
      await partitionOf({ ...STOCKROOM, id: 'notes' }),
      await partitionOf({ ...STOCKROOM, origin: 'http://127.0.0.1:5555' }),
    ];
    expect(new Set([first, ...others]).size).toBe(3);
  });

  it('stays signed in when Frink quits, as the chats do', async () => {
    db.insert(chats)
      .values(makeLocalChat({ id: 'chat-a' }))
      .run();
    await openApp('stockroom');
    const app = newestContents();
    const chat = await getBrowserRegistry().ensureSession('chat-a');
    await chat.openPage({ url: 'https://example.com/', ownerSubChatId: null, activate: true });
    app.keptCookies.mockRejectedValueOnce(new Error('profile is gone'));
    await expect(keepBrowserSignedIn()).resolves.toBeUndefined();
    expect(app.keptCookies).toHaveBeenCalled();
    expect(newestContents().keptCookies).toHaveBeenCalled();
    getBrowserRegistry().disposeSession('chat-a');
  });

  it('refuses an app that is not installed, and leaves chats as they were', async () => {
    await expect(openApp('missing')).rejects.toThrow(NOT_INSTALLED);
    await expect(getBrowserRegistry().ensureSession('app:missing')).rejects.toThrow(NOT_INSTALLED);
    await expect(getBrowserRegistry().ensureSession('no-chat')).rejects.toThrow(
      /chat no longer exists/,
    );
  });
});

describe('an open app page', () => {
  it('says why when its first load is sent to another site, even after the link is dismissed', async () => {
    await openApp('stockroom');
    const event = {
      url: 'https://login.example.com/?a=1',
      isMainFrame: true,
      preventDefault: vi.fn(),
    };
    newestContents().emit('will-redirect', event);
    const [page] = pagesOf('stockroom');
    expect(page.state().externalLink).toBe(event.url);
    page.update({ externalLink: null });
    const { loadError } = page.state();
    expect(loadError).toMatchObject({ description: 'login.example.com' });
    expect(loadError && loadErrorReason(loadError)).toContain('sent you to another address');
  });

  it('goes away when the app closes it, and opens again at the start page', async () => {
    await openApp('stockroom');
    const contents = newestContents();
    contents.destroyed = true;
    contents.emit('destroyed');
    expect(pagesOf('stockroom')).toEqual([]);
    expect(newestContents()).toBe(contents);
    await openApp('stockroom');
    await vi.waitFor(() =>
      expect(newestContents().loaded).toEqual(['http://127.0.0.1:4321/stock']),
    );
    expect(newestContents()).not.toBe(contents);
  });

  it('takes the keyboard on request, and only while it is open', async () => {
    await expect(focusApp('stockroom')).resolves.toBeUndefined();
    await openApp('stockroom');
    await focusApp('stockroom');
    expect(newestContents().focus).toHaveBeenCalledOnce();
  });

  it('reports links off its origin instead of following them, and opens no second tab', async () => {
    await openApp('stockroom');
    const contents = newestContents();
    const [page] = pagesOf('stockroom');
    const event = { url: 'https://example.com/', isMainFrame: true, preventDefault: vi.fn() };
    contents.emit('will-navigate', event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(page.state().externalLink).toBe('https://example.com/');

    const link = { url: 'http://127.0.0.1:4321/phone/1', disposition: 'foreground-tab' as const };
    expect(contents.openWindow(link)).toEqual({ action: 'deny' });
    expect(contents.loaded.at(-1)).toBe(link.url);
    contents.openWindow({ ...link, url: 'mailto:ada@example.com' });
    expect(page.state().externalLink).toBe('mailto:ada@example.com');
    expect(pagesOf('stockroom')).toHaveLength(1);
  });

  it('is out of reach of the browser tools in a chat', async () => {
    db.insert(chats)
      .values(makeLocalChat({ id: 'chat-a' }))
      .run();
    await getBrowserRegistry().ensureSession('chat-a');
    await openApp('stockroom');
    const [page] = pagesOf('stockroom');
    const ctx = {
      executionId: 'run-1',
      chatId: 'chat-a',
      subChatId: 'sub-a',
      mode: 'agent' as const,
    };
    const listed = await dispatchBrowserToolCall('browser_pages', { action: 'list' }, ctx);
    expect(JSON.stringify(listed)).not.toContain(page.id);
    for (const [name, args] of [
      ['browser_pages', { action: 'select', pageId: page.id }],
      ['browser_pages', { action: 'close', pageId: page.id }],
      ['browser_snapshot', { pageId: page.id }],
      ['browser_screenshot', { pageId: page.id }],
      ['browser_navigate', { pageId: page.id, action: 'reload' }],
    ] as const) {
      const result = await dispatchBrowserToolCall(name, args, ctx);
      expect(result?.isError, name).toBe(true);
      expect(JSON.stringify(result)).toContain(
        `There is no page ${page.id} in this chat's browser`,
      );
    }
    expect(pagesOf('stockroom')).toEqual([page]);
    expect(page.state().controller).toEqual({ kind: 'none' });
  });
});

describe('a page of a job the bot does', () => {
  const SITE = 'https://museum.example/';

  /** Where a job's page keeps its data, also when an earlier Frink had kept a tab of it. */
  async function partitionOf(key: string, sites: 'any' | string[]) {
    const chatId = `job-${key}-${sites}`;
    db.insert(chats)
      .values(makeLocalChat({ id: chatId }))
      .run();
    const source = { sourceKind: 'routine' as const, sourceId: chatId, sourceName: 'Pip' };
    const work = { title: 'Look it up', instructions: 'Look.', apps: [], files: [] };
    db.insert(botJobs)
      .values({
        id: chatId,
        ...source,
        ...work,
        key,
        sites,
        state: 'running',
        createdAt: 1,
        chatId,
      })
      .run();
    const old = { id: 'old', ownerSubChatId: null, entries: [{ url: SITE, title: '' }], index: 0 };
    savedTabsStore(() => db).write(chatId, { tabs: [old], activePageId: 'old' });
    const session = await getBrowserRegistry().ensureSession(chatId);
    await session.openPage({ url: SITE, ownerSubChatId: null, activate: true });
    const { partition } = newestContents().webPreferences;
    getBrowserRegistry().disposeSession(chatId);
    return partition;
  }

  it('is signed in nowhere when an app’s news may send it to any site', async () => {
    const partition = await partitionOf('news:1', 'any');
    expect(partition).toBe('frink-signed-out');
    // Electron keeps on disk only what begins with this.
    expect(partition).not.toMatch(/^persist:/);
  });

  it('is signed in as the owner for a set time, and on the sites the owner agreed to', async () => {
    expect(await partitionOf('due:1', 'any')).toBe('persist:frink-browser');
    expect(await partitionOf('news:1', [SITE])).toBe('persist:frink-browser');
  });
});

describe('a link from an app to another site', () => {
  const SITE = 'https://www.example.com/sign-in';
  const goTo = (contents: FakeContents, url: string) =>
    contents.emit('will-navigate', { url, isMainFrame: true, preventDefault: vi.fn() });
  const click = (contents: FakeContents) => contents.emit('input-event', {}, { type: 'mouseDown' });
  async function openStockroom() {
    await openApp('stockroom');
    const contents = newestContents();
    return { contents, page: pagesOf('stockroom')[0] };
  }

  it('opens at once when clicked, signed in as in the chats', async () => {
    const { contents, page } = await openStockroom();
    click(contents);
    goTo(contents, SITE);
    contents.openWindow({ url: SITE, disposition: 'foreground-tab' });
    await vi.waitFor(() => expect(newestContents().loaded).toContain(SITE));
    expect(linksOf('stockroom')).toHaveLength(1);
    expect(newestContents().webPreferences.partition).toBe('persist:frink-browser');
    expect(newestContents().focus).toHaveBeenCalled();
    expect(page.state().externalLink).toBeNull();
  });

  it('keeps to one page, which has the keyboard while it is in the place of the app', async () => {
    const { contents } = await openStockroom();
    click(contents);
    goTo(contents, SITE);
    await vi.waitFor(() => expect(newestContents().loaded).toEqual([SITE]));
    const linked = newestContents();
    linked.openWindow({ url: `${SITE}/2`, disposition: 'foreground-tab' });
    expect(linked.loaded).toEqual([SITE, `${SITE}/2`]);
    expect(linksOf('stockroom')).toHaveLength(1);
    linked.focus.mockClear();
    await focusApp('stockroom');
    expect(linked.focus).toHaveBeenCalledOnce();
    expect(contents.focus).not.toHaveBeenCalled();
  });

  it('waits for a yes when nobody clicked, and then opens in the same place', async () => {
    const { contents, page } = await openStockroom();
    const caller = browserRouter.createCaller({ getWindow: () => null });
    const answer = (op: 'open' | 'dismiss') =>
      caller.externalLink({ chatId: 'app:stockroom', pageId: page.id, op });
    goTo(contents, SITE);
    expect(page.state().externalLink).toBe(SITE);
    await answer('dismiss');
    expect(linksOf('stockroom')).toEqual([]);
    goTo(contents, SITE);
    await answer('open');
    await vi.waitFor(() => expect(newestContents().loaded).toEqual([SITE]));
    expect(linksOf('stockroom')).toHaveLength(1);
  });

  it('counts a click only for a moment', async () => {
    const { contents, page } = await openStockroom();
    const now = vi.spyOn(Date, 'now');
    click(contents);
    now.mockReturnValue(Date.now() + 6_000);
    goTo(contents, SITE);
    now.mockRestore();
    expect(page.state().externalLink).toBe(SITE);
  });

  it('asks after all when the page could not open, and reports it without the address', async () => {
    const capture = vi.spyOn(sentry, 'captureMainMessage');
    const { contents, page } = await openStockroom();
    vi.spyOn(getBrowserRegistry(), 'ensureSession').mockRejectedValueOnce(new Error('busy'));
    click(contents);
    goTo(contents, SITE);
    await vi.waitFor(() => expect(page.state().externalLink).toBe(SITE));
    expect(capture).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'warning', {
      surface: 'browser-app-link',
    });
    expect(JSON.stringify(capture.mock.calls)).not.toContain('example.com');
    capture.mockRestore();
  });

  it('closes with the app when that is removed', async () => {
    const { contents } = await openStockroom();
    click(contents);
    goTo(contents, SITE);
    await vi.waitFor(() => expect(linksOf('stockroom')).toHaveLength(1));
    const linked = newestContents();
    await removeApp('stockroom');
    expect(linked.destroyed).toBe(true);
    await expect(getBrowserRegistry().ensureSession(appLinksKey('stockroom'))).rejects.toThrow(
      NOT_INSTALLED,
    );
  });
});

describe('removing an open app', () => {
  it('closes its page, and a tab still showing it cannot bring it back', async () => {
    await openApp('stockroom');
    const contents = newestContents();
    await removeApp('stockroom');
    expect(contents.destroyed).toBe(true);
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    presentToSession(getBrowserRegistry(), { chatId: 'app:stockroom', bounds, epoch: 1 }, 1);
    await expect(openApp('stockroom')).rejects.toThrow(NOT_INSTALLED);
    expect(getBrowserRegistry().getSession('app:stockroom')).toBeNull();
  });

  it('leaves nothing behind when it is removed while opening', async () => {
    const opening = openApp('stockroom').catch((error: Error) => error.message);
    await removeApp('stockroom');
    const outcome = await opening;
    expect([undefined, NOT_INSTALLED]).toContain(outcome);
    expect(getBrowserRegistry().getSession('app:stockroom')).toBeNull();
  });
});
