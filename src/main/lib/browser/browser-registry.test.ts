import { EventEmitter } from 'node:events';
import type {
  BrowserWindow,
  Input,
  NativeImage,
  NavigationEntry,
  NavigationHistory,
  Session,
  WebContents,
} from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '../../../shared/types/browser';
import { DISCARD_AFTER_MS, FREEZE_AFTER_MS, type BrowserView } from './browser-page';
import { MAX_LIVE_PAGES, Registry } from './browser-registry';
import { BROWSERS_BUSY_MESSAGE, ROOM_WAIT_MS, TOO_MANY_TABS_MESSAGE } from './browser-session';
import { returnPagesTo, takeOver, beginAgentAction } from './control';
import { noteAgentWriting } from './control/typing';
import { LEASE_GRACE_MS } from './driver/agent-lease';
import { emulate } from './emulation';
import { BROWSER_PARTITION } from './profile';
import type { SavedTabs } from './saved-tabs';
import { stub } from './test-stub';
import type {
  BrowserCdp,
  BrowserPage,
  BrowserPagePolicy,
  BrowserSession,
  CdpParams,
} from './types';

const STILL = 'data:image/png;base64,STILL';
const BOUNDS = { x: 10, y: 20, width: 400, height: 300 };

type Listener = Parameters<EventEmitter['on']>[1];

/** The browser session pages of one partition share; it reports downloads. */
class FakeBrowserSession extends EventEmitter {
  readonly fetch = vi.fn(async () => new Response(null, { status: 404 }));
  readonly session: Session = stub<Session>({
    fetch: this.fetch,
    on: (event: string, listener: Listener) => {
      this.on(event, listener);
      return this.session;
    },
    off: (event: string, listener: Listener) => {
      this.off(event, listener);
      return this.session;
    },
  });
}

/** Just enough of a page's WebContents for the host: navigation, history, capture and close. */
class FakeContents extends EventEmitter {
  /** The page's view of these contents; its `on` returns it, as Electron's does. */
  readonly webContents: WebContents;
  constructor(session: Session) {
    super();
    this.webContents = stub<WebContents>({
      session,
      navigationHistory: this.navigationHistory,
      reload: this.reload,
      stop: this.stop,
      on: (event: string, listener: Listener) => {
        this.on(event, listener);
        return this.webContents;
      },
      once: (event: string, listener: Listener) => {
        this.once(event, listener);
        return this.webContents;
      },
      loadURL: (url) => this.loadURL(url),
      getZoomFactor: () => this.zoom,
      getURL: () => this.url,
      getTitle: () => this.url,
      isLoading: () => false,
      isDestroyed: () => this.destroyed,
      isCurrentlyAudible: () => this.audible,
      close: () => {
        this.destroyed = true;
      },
      capturePage: () => this.capturePage(),
    });
  }
  url = '';
  zoom = 1;
  audible = false;
  entries: NavigationEntry[] = [];
  index = -1;
  destroyed = false;
  /** While set, a frame capture waits for it, as a slow capture of a hidden page does. */
  captureHold: Promise<void> | null = null;
  restoredFrom: { entries: NavigationEntry[]; index: number } | null = null;
  readonly navigationHistory = stub<NavigationHistory>({
    canGoBack: () => this.index > 0,
    canGoForward: () => this.index < this.entries.length - 1,
    getAllEntries: () => this.entries,
    getActiveIndex: () => this.index,
    goBack: vi.fn(),
    goForward: vi.fn(),
    restore: (options) => this.restoreHistory(options.entries, options.index ?? 0),
    removeEntryAtIndex: (index) => {
      this.entries = this.entries.filter((_entry, at) => at !== index);
      if (index < this.index) this.index -= 1;
      return true;
    },
  });
  readonly reload = vi.fn();
  readonly stop = vi.fn();

  async loadURL(url: string): Promise<void> {
    this.url = url;
    this.entries = [...this.entries.slice(0, this.index + 1), { url, title: url }];
    this.index = this.entries.length - 1;
    this.emit('did-navigate', {}, url);
  }
  async capturePage(): Promise<NativeImage> {
    if (this.captureHold) await this.captureHold;
    const thumbnail = stub<NativeImage>({ toJPEG: () => Buffer.from('thumb') });
    return stub<NativeImage>({
      isEmpty: () => false,
      toDataURL: () => STILL,
      resize: () => thumbnail,
    });
  }
  async restoreHistory(entries: NavigationEntry[], index: number): Promise<void> {
    this.restoredFrom = { entries, index };
    this.entries = entries;
    this.index = index;
    this.url = entries[index]?.url ?? '';
  }
  crash(): void {
    this.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
  }
}

type FakeView = BrowserView & { contents: FakeContents; visible: boolean };

function harness(tabs = new Map<string, SavedTabs>()) {
  const views: FakeView[] = [];
  const browserSession = new FakeBrowserSession();
  const leased = new Set<WebContents>();
  const justReleased = new Set<WebContents>();
  const usesLocks = new Map<WebContents, () => boolean>();
  const cdpCalls: Array<{ wc: WebContents; method: string; state?: string; params?: CdpParams }> =
    [];
  let freezeHold: Promise<void> | null = null;
  const hostEvents = new EventEmitter();
  const hostContentsEvents = new EventEmitter();
  let hostDestroyed = false;
  const hostFake = {
    isDestroyed: () => hostDestroyed,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    once: (event: string, fn: () => void) => hostEvents.once(event, fn),
    webContents: { on: (event: string, fn: () => void) => hostContentsEvents.on(event, fn) },
  };
  // SAFETY: the host only calls the members the fake implements.
  const host = hostFake as BrowserWindow;
  const createView = vi.fn((): BrowserView => {
    const contents = new FakeContents(browserSession.session);
    const view: FakeView = {
      contents,
      visible: true,
      webContents: contents.webContents,
      setBounds: vi.fn(),
      setVisible: (visible) => {
        view.visible = visible;
      },
      attach: vi.fn(),
      detach: vi.fn(),
    };
    views.push(view);
    return view;
  });
  // One CDP per page, as BrowserCdp.for keeps it, so per-page emulation state carries over.
  const cdps = new WeakMap<WebContents, BrowserCdp>();
  const cdpFor = (wc: WebContents): BrowserCdp => {
    const known = cdps.get(wc);
    if (known) return known;
    const cdp = newCdp(wc);
    cdps.set(wc, cdp);
    return cdp;
  };
  const newCdp = (wc: WebContents): BrowserCdp => ({
    send: async <T>(method: string, params?: CdpParams) => {
      cdpCalls.push({ wc, method, state: String(params?.state ?? ''), params });
      if (params?.state === 'frozen' && freezeHold) await freezeHold;
      const value = method === 'Runtime.evaluate' && usesLocks.get(wc)?.();
      // SAFETY: the only result the host reads is whether the page shares locks.
      return { result: { value } } as T;
    },
    on: () => () => {},
    navGen: 0,
    pendingDialog: null,
    dialogOf: () => null,
  });
  const webPreferences = vi.fn((partition: string) => ({ partition }));
  const install = vi.fn<BrowserPagePolicy['install']>();
  const registry = new Registry({
    getHost: () => (hostDestroyed ? null : host),
    createView,
    lease: {
      acquire: (wc) => leased.add(wc),
      release: () => {},
      isHeld: (wc, onlyAtWork) => leased.has(wc) || (!onlyAtWork && justReleased.has(wc)),
    },
    cdpFor,
    policy: { webPreferences, install },
    partitionFor: async (chatId) =>
      chatId.startsWith('app:') ? 'persist:frink-app-x' : BROWSER_PARTITION,
    tabs: {
      read: (chatId) => tabs.get(chatId) ?? null,
      write: (chatId, saved) => (saved ? tabs.set(chatId, saved) : tabs.delete(chatId)),
    },
  });
  const lifecycle = (view: FakeView) =>
    cdpCalls
      .filter((call) => call.wc === view.webContents && call.method === 'Page.setWebLifecycleState')
      .map((call) => call.state);
  const methods = (view: FakeView) =>
    cdpCalls.filter((call) => call.wc === view.webContents).map((call) => call.method);
  const lastParams = (view: FakeView, method: string) =>
    cdpCalls.findLast((call) => call.wc === view.webContents && call.method === method)?.params;
  const holdFreeze = (hold: Promise<void>) => {
    freezeHold = hold;
  };
  const closeHost = () => {
    hostDestroyed = true;
    hostEvents.emit('closed');
  };
  return {
    registry,
    views,
    leased,
    justReleased,
    usesLocks,
    lifecycle,
    methods,
    lastParams,
    holdFreeze,
    install,
    webPreferences,
    hostContentsEvents,
    closeHost,
    browserSession,
    tabs,
  };
}

async function openPages(h: ReturnType<typeof harness>, chatId: string, count: number) {
  const session = await h.registry.ensureSession(chatId);
  for (let i = 0; i < count; i++) {
    await session.openPage({
      url: `http://localhost:3000/${i}`,
      ownerSubChatId: null,
      activate: false,
    });
  }
  await vi.advanceTimersByTimeAsync(0);
  return session;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('browser tiers', () => {
  it('freezes a hidden page after a minute, discards it after fifteen, and restores its history', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const [view] = h.views;
    await view.contents.loadURL('http://localhost:3000/next');

    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);
    expect(session.pages[0].tier).toBe('frozen');
    expect(h.lifecycle(view)).toEqual(['frozen']);

    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS - FREEZE_AFTER_MS);
    expect(session.pages[0].tier).toBe('discarded');
    expect(view.contents.destroyed).toBe(true);
    expect(session.pages[0].state()).toMatchObject({
      url: 'http://localhost:3000/next',
      canGoBack: true,
    });

    await session.pages[0].wake();
    const restored = h.views[1].contents;
    expect(restored.restoredFrom?.index).toBe(1);
    expect(session.pages[0].webContents.getURL()).toBe('http://localhost:3000/next');
    expect(session.pages[0].tier).toBe('hidden');
  });

  it('lays out a page no slot has shown, and a restored page at its last shown size', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    expect(h.views[0].setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1280, height: 800 });

    session.present(BOUNDS, 1, 1);
    session.present(null, 1, 2);
    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS);
    await session.pages[0].wake();
    expect(h.views[1].setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 400, height: 300 });
  });

  it('starts no load for a blank page, so the first real load is never cancelled', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    await session.openPage({ url: 'about:blank', ownerSubChatId: 'sub-1', activate: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.views[0].contents.entries).toEqual([]);
  });

  it('never freezes or discards a page an agent holds, and freezes it once the lease ends', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const [view] = h.views;
    h.leased.add(view.webContents);

    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS + FREEZE_AFTER_MS);
    expect(session.pages[0].tier).toBe('hidden');
    expect(h.lifecycle(view)).toEqual([]);

    h.leased.clear();
    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);
    expect(session.pages[0].tier).toBe('frozen');
  });

  it('never freezes a page that shares a lock or does not say, but still discards it', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 3);
    h.usesLocks.set(h.views[0].webContents, () => true);
    h.usesLocks.set(h.views[1].webContents, () => {
      throw new Error('timed out');
    });

    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);
    expect(session.pages.map(({ tier }) => tier)).toEqual(['hidden', 'hidden', 'frozen']);
    expect(h.lifecycle(h.views[0])).toEqual([]);

    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS - FREEZE_AFTER_MS);
    expect(session.pages[0].tier).toBe('discarded');
  });

  it('shows a frozen page at once and thaws it', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);

    session.present(BOUNDS, 1, 1);
    expect(h.views[0].visible).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.lifecycle(h.views[0])).toEqual(['frozen', 'active']);
    expect(session.pages[0].tier).toBe('visible');
  });

  it('thaws a page shown while its freeze was still being sent', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    let release = () => {};
    h.holdFreeze(new Promise<void>((resolve) => (release = resolve)));
    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);

    session.present(BOUNDS, 1, 1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.lifecycle(h.views[0])).toEqual(['frozen', 'active']);
    expect(session.pages[0].tier).toBe('visible');
  });

  it('thaws a page an agent claimed while its freeze was still being sent', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    let release = () => {};
    h.holdFreeze(new Promise<void>((resolve) => (release = resolve)));
    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);

    h.leased.add(h.views[0].webContents);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.lifecycle(h.views[0])).toEqual(['frozen', 'active']);
    expect(session.pages[0].tier).toBe('hidden');
  });

  it('does not count a page as frozen when it crashed while its freeze was being sent', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    let release = () => {};
    h.holdFreeze(new Promise<void>((resolve) => (release = resolve)));
    await vi.advanceTimersByTimeAsync(FREEZE_AFTER_MS);

    h.views[0].contents.crash();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.views).toHaveLength(2);
    expect(session.pages[0].tier).toBe('hidden');
  });

  it('keeps a page an agent claims while its discard is still capturing a thumbnail', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const [view] = h.views;
    let release = () => {};
    view.contents.captureHold = new Promise<void>((resolve) => (release = resolve));
    session.pages[0].discard();
    await vi.advanceTimersByTimeAsync(0);

    h.leased.add(view.webContents);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(view.contents.destroyed).toBe(false);
    expect(session.pages[0].tier).toBe('hidden');
  });

  it('brings a page it wakes in line with emulation set while it slept', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS);
    session.setEmulation({ colorScheme: 'dark' });

    session.present(BOUNDS, 1, 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.methods(h.views[1])).toContain('Emulation.setEmulatedMedia');
  });
});

describe('device emulation', () => {
  it('fits an applied device to the panel again when the panel is resized', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    session.present(BOUNDS, 1, 1);
    await emulate(session, { viewport: 'desktop-1280' });
    session.present({ ...BOUNDS, width: 640 }, 1, 2);
    await vi.advanceTimersByTimeAsync(0);
    const override = h.lastParams(h.views[0], 'Emulation.setDeviceMetricsOverride');
    expect(override).toMatchObject({ width: 1280, scale: 0.5 });
  });
});

describe('live page cap', () => {
  it('discards the least recently used hidden page across chats, skipping leased and shown ones', async () => {
    const h = harness();
    const a = await openPages(h, 'chat-a', 3);
    await vi.advanceTimersByTimeAsync(1000);
    const b = await openPages(h, 'chat-b', 3);
    h.leased.add(a.pages[0].webContents);
    a.selectPage(a.pages[1].id);
    a.present(BOUNDS, 1, 1);

    await b.openPage({ url: 'http://localhost:3000/new', ownerSubChatId: null, activate: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(a.pages.map((page) => page.tier)).toEqual(['hidden', 'visible', 'discarded']);
    expect(h.registry.liveCount).toBe(MAX_LIVE_PAGES);
  });

  it('refuses a new page when every live page is busy, and a seventh tab in one chat', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 6);
    for (const page of session.pages) h.leased.add(page.webContents);
    const other = await h.registry.ensureSession('chat-b');
    await expect(
      other.openPage({ url: 'http://localhost:3000', ownerSubChatId: null, activate: true }),
    ).rejects.toThrow(BROWSERS_BUSY_MESSAGE);

    h.leased.clear();
    await expect(
      session.openPage({ url: 'http://localhost:3000', ownerSubChatId: null, activate: true }),
    ).rejects.toThrow(TOO_MANY_TABS_MESSAGE);
  });
});

describe('slot presentation', () => {
  it('ignores a hide older than the latest show, and a still for a superseded slot', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    session.present(BOUNDS, 2, 5);
    expect(h.views[0].setBounds).toHaveBeenLastCalledWith({
      x: 20,
      y: 40,
      width: 800,
      height: 600,
    });

    session.present(null, 1, 4);
    expect(h.views[0].visible).toBe(true);
    await expect(session.freeze(4)).resolves.toBeNull();
    await expect(session.freeze(5)).resolves.toBe(STILL);

    session.present(null, 1, 5);
    expect(h.views[0].visible).toBe(false);
  });

  it('gives no still to a slot another slot superseded while the still was captured', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    session.present(BOUNDS, 1, 5);
    let release = () => {};
    h.views[0].contents.captureHold = new Promise<void>((resolve) => (release = resolve));
    const still = session.freeze(5);

    session.present(BOUNDS, 1, 6);
    release();
    await expect(still).resolves.toBeNull();
  });

  it('shows a newly selected page where the slot is and hides the previous one', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 2);
    session.present(BOUNDS, 1, 1);
    session.selectPage(session.pages[1].id);
    expect(h.views.map((view) => view.visible)).toEqual([false, true]);
  });

  it('hides every page when the app window reloads, and discards idle ones when it closes', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 2);
    h.leased.add(session.pages[1].webContents);
    session.present(BOUNDS, 1, 1);
    h.hostContentsEvents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(h.views[0].visible).toBe(false);

    h.closeHost();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.pages.map((page) => page.tier)).toEqual(['discarded', 'hidden']);
  });
});

describe('crash recovery', () => {
  it('closes the tab of a page whose own script closed it, and never loads it again', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 2);
    const [other] = session.pages;
    const { contents } = h.views[1];
    contents.destroyed = true;
    contents.emit('destroyed');
    await vi.advanceTimersByTimeAsync(0);
    expect(session.pages).toEqual([other]);
    expect(session.state().pages.map(({ pageId }) => pageId)).toEqual([other.id]);
    expect(h.views).toHaveLength(2);
  });

  it('restores a crashed page three times in 30 s, then reports it crashed until reloaded', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const page = session.pages[0];
    for (let crash = 0; crash < 3; crash++) {
      h.views.at(-1)?.contents.crash();
      await vi.advanceTimersByTimeAsync(0);
      expect(page.tier).toBe('hidden');
    }
    h.views.at(-1)?.contents.crash();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.state().crashed).toBe(true);
    expect(page.tier).toBe('discarded');

    page.reload();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.state()).toMatchObject({ crashed: false, url: 'http://localhost:3000/0' });
  });
});

describe('sessions', () => {
  it('gives each sub-chat its own most recent page', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    const first = await session.openPage({
      url: 'http://a.localhost',
      ownerSubChatId: 's1',
      activate: false,
    });
    await session.openPage({ url: 'http://b.localhost', ownerSubChatId: 's2', activate: false });
    expect(session.pageFor('s1')).toBe(first);
    const latest = await session.openPage({
      url: 'http://c.localhost',
      ownerSubChatId: 's1',
      activate: false,
    });
    expect(session.pageFor('s1')).toBe(latest);
    session.closePage(latest.id);
    expect(session.pageFor('s1')).toBe(first);
    expect(session.pageFor('s3')).toBeNull();

    // A page a site opens is the user's, so the agent's default page never changes under it.
    const opener = h.install.mock.calls.at(-1)?.[1];
    opener?.openPage('http://popup.localhost', false);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.pages.at(-1)?.ownerSubChatId).toBeNull();
    expect(session.pageFor('s1')).toBe(first);
  });

  it('creates one session per chat on the shared profile, and emits state coalesced', async () => {
    const h = harness();
    const states: BrowserState[] = [];
    h.registry.onState('chat-a', (state) => states.push(state));
    expect(states).toEqual([{ chatId: 'chat-a', pages: [], activePageId: null, emulation: {} }]);

    const [one, two] = await Promise.all([
      h.registry.ensureSession('chat-a'),
      h.registry.ensureSession('chat-a'),
    ]);
    expect(one).toBe(two);
    await one.openPage({ url: 'http://localhost:5173', ownerSubChatId: null, activate: true });
    h.views[0].contents.emit('did-start-loading');
    h.views[0].contents.emit('page-title-updated');
    h.views[0].contents.emit('did-stop-loading');
    await vi.advanceTimersByTimeAsync(100);
    expect(states).toHaveLength(2);
    expect(states[1].pages[0].url).toBe('http://localhost:5173');
    await openPages(h, 'chat-b', 1);
    expect(h.webPreferences.mock.calls).toEqual([
      ['persist:frink-browser'],
      ['persist:frink-browser'],
    ]);

    h.registry.disposeSession('chat-a');
    expect(h.views[0].contents.destroyed).toBe(true);
    expect(states.at(-1)?.pages).toEqual([]);
  });
});

describe('tabs across a restart', () => {
  it('brings back tabs asleep, each with its history, owner and place, and loads one when used', async () => {
    const before = harness();
    const session = await before.registry.ensureSession('chat-a');
    const mine = await session.openPage({
      url: 'https://site.test/a',
      ownerSubChatId: 's1',
      activate: false,
    });
    await mine.navigate('https://site.test/b');
    const shown = await session.openPage({
      url: 'https://site.test/c',
      ownerSubChatId: null,
      activate: true,
    });
    await session.openPage({ url: 'about:blank', ownerSubChatId: null, activate: false });
    before.views[0].contents.entries[1] = stub<NavigationEntry>({
      url: 'https://site.test/b',
      title: 'B',
      pageState: 'what the user typed',
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(JSON.stringify(before.tabs.get('chat-a'))).not.toContain('typed');

    const after = harness(before.tabs);
    const states: BrowserState[] = [];
    after.registry.onState('chat-a', (state) => states.push(state));
    expect(states[0].activePageId).toBe(shown.id);
    expect(states[0].pages.map((page) => page.url)).toEqual([
      'https://site.test/b',
      'https://site.test/c',
    ]);
    expect(after.views).toHaveLength(0);

    const restored = after.registry.getSession('chat-a')?.pageFor('s1');
    expect(restored?.id).toBe(mine.id);
    await restored?.wake();
    expect(after.views[0].contents.restoredFrom).toMatchObject({ index: 1 });
  });

  it('wakes a tab bound for another address without loading its old one, and keeps the way back', async () => {
    const before = harness();
    await openPages(before, 'chat-a', 1);
    await vi.advanceTimersByTimeAsync(100);
    const after = harness(before.tabs);
    const page = after.registry.getSession('chat-a')?.pages[0];
    await page?.wake({ blank: true });
    expect(page?.state()).toMatchObject({ url: 'about:blank', canGoBack: true });
    await page?.navigate('https://new.test');
    expect(after.views[0].contents.entries.map(({ url }) => url)).toEqual([
      'http://localhost:3000/0',
      'https://new.test',
    ]);
  });

  it('forgets the tabs of a chat deleted before its browser was used again', async () => {
    const before = harness();
    await openPages(before, 'chat-a', 1);
    await vi.advanceTimersByTimeAsync(100);
    const after = harness(before.tabs);
    after.registry.disposeSession('chat-a');
    expect(after.tabs.size).toBe(0);
    expect(after.registry.getSession('chat-a')).toBeNull();
  });

  it('drops a pending save when the chat is deleted, and the row once every tab is closed', async () => {
    const h = harness();
    const deleted = await openPages(h, 'chat-a', 1);
    deleted.setEmulation({});
    h.registry.disposeSession('chat-a');
    const emptied = await openPages(h, 'chat-b', 1);
    await vi.advanceTimersByTimeAsync(100);
    expect([...h.tabs.keys()]).toEqual(['chat-b']);
    emptied.closePage(emptied.pages[0].id);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.tabs.size).toBe(0);
  });

  it("never saves an added app's page or the sites it linked to, as it opens at its start page", async () => {
    const h = harness();
    await openPages(h, 'app:x', 1);
    await openPages(h, 'app-links:x', 1);
    await openPages(h, 'chat-a', 1);
    await vi.advanceTimersByTimeAsync(100);
    expect([...h.tabs.keys()]).toEqual(['chat-a']);
  });

  it('stops waiting for a restored address that never answers', async () => {
    const before = harness();
    await openPages(before, 'chat-a', 1);
    await vi.advanceTimersByTimeAsync(100);
    const after = harness(before.tabs);
    vi.spyOn(FakeContents.prototype, 'restoreHistory').mockReturnValue(new Promise(() => {}));
    const page = after.registry.getSession('chat-a')?.pages[0];
    const woken = page?.wake();
    await vi.advanceTimersByTimeAsync(5_000);
    await woken;
    expect(page?.tier).toBe('hidden');
    vi.restoreAllMocks();
  });

  it("makes room at the tab limit by closing an agent's sleeping tab, never the user's", async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    for (const owner of [null, null, 's1', 's2', null, null]) {
      await session.openPage({ url: 'https://site.test', ownerSubChatId: owner, activate: false });
    }
    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS);
    await session.openPage({ url: 'https://new.test', ownerSubChatId: 's3', activate: false });
    expect(session.pages.map((page) => page.ownerSubChatId)).toEqual([
      null,
      null,
      's2',
      null,
      null,
      's3',
    ]);
  });

  it('closes no tab to make room when the new one cannot open anyway', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    for (const owner of ['s1', null, null, null, null, null]) {
      await session.openPage({ url: 'https://site.test', ownerSubChatId: owner, activate: false });
    }
    session.selectPage(session.pages[1].id);
    await vi.advanceTimersByTimeAsync(DISCARD_AFTER_MS);
    const busy = await openPages(h, 'chat-b', MAX_LIVE_PAGES);
    for (const page of busy.pages) h.leased.add(page.webContents);
    await expect(
      session.openPage({ url: 'https://new.test', ownerSubChatId: null, activate: false }),
    ).rejects.toThrow(BROWSERS_BUSY_MESSAGE);
    expect(session.pages).toHaveLength(6);
  });
});

describe('a page the person opens', () => {
  const urls = (session: { pages: readonly BrowserPage[] }) =>
    session.pages.map((page) => page.state().url.replace('http://localhost:3000/', ''));

  /** Opens numbered pages the way a clicked link does, a second apart. */
  async function clickLinks(h: ReturnType<typeof harness>, count: number) {
    const session = await h.registry.ensureSession('chat-a');
    session.present(BOUNDS, 1, 1);
    for (let i = 0; i < count; i++) {
      await session.openForPerson(`http://localhost:3000/${i}`);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    return session;
  }

  async function click(session: BrowserSession, url: string) {
    const page = await session.openForPerson(url);
    await vi.advanceTimersByTimeAsync(0);
    return page;
  }

  const press = (view: FakeView, key: string, chord: Partial<Input> = {}) =>
    view.contents.emit('before-input-event', {}, { type: 'keyDown', key, ...chord });

  it('goes back to the tab on that address, as it was left, even when clicked twice at once', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    const twice = await Promise.all([
      session.openForPerson('https://site.test'),
      session.openForPerson('https://site.test/'),
    ]);
    expect(twice[0]).toBe(twice[1]);
    await click(session, 'https://site.test/other');
    await click(session, 'https://site.test/#part');
    expect(session.pages).toHaveLength(3);

    await session.openForPerson('https://site.test');
    expect(session.activePageId).toBe(twice[0].id);
    expect(session.pages).toHaveLength(3);
    expect(h.views[0].contents.entries).toHaveLength(1);
    expect(h.views[0].contents.reload).not.toHaveBeenCalled();
  });

  it('knows a link by where it led, until the tab moves on', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    const first = await session.openForPerson('http://site.test/');
    const { contents } = h.views[0];
    vi.spyOn(contents, 'loadURL').mockImplementation(async () => {
      contents.url = 'https://site.test/home';
    });
    await vi.advanceTimersByTimeAsync(0);
    await session.openForPerson('https://other.test/');
    expect(await session.openForPerson('http://site.test/')).toBe(first);

    contents.url = 'https://site.test/elsewhere';
    expect(await session.openForPerson('http://site.test/')).not.toBe(first);
  });

  it('tries a page again that did not load', async () => {
    const h = harness();
    const session = await clickLinks(h, 1);
    const url = 'http://localhost:3000/0';
    session.pages[0].update({ loadError: { code: -102, description: 'REFUSED', url } });
    await session.openForPerson(url);
    expect(h.views[0].contents.reload).toHaveBeenCalledOnce();
    expect(session.pages).toHaveLength(1);
  });

  it("leaves an agent's page to the agent, and opens the person's own", async () => {
    const h = harness();
    const session = await clickLinks(h, 1);
    beginAgentAction(session.pages[0], 's1');
    await click(session, 'http://localhost:3000/0');
    expect(urls(session)).toEqual(['0', '0']);
  });

  it('closes the tab unused longest for a seventh, without unloading another', async () => {
    const h = harness();
    const session = await clickLinks(h, 7);
    expect(urls(session)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(session.pages.map(({ tier }) => tier)).not.toContain('discarded');
  });

  it('keeps every tab that is typed in, in use, taken over or shown, and says so when none is left', async () => {
    const h = harness();
    const session = await clickLinks(h, 6);
    press(h.views[0], 'h');
    press(h.views[1], 'v', { meta: true });
    takeOver(session.pages[2]);
    h.leased.add(h.views[3].webContents);
    press(h.views[4], 'Tab', { control: true });
    await click(session, 'http://localhost:3000/6');
    expect(urls(session)).toEqual(['0', '1', '2', '3', '5', '6']);

    press(h.views[5], 'Backspace', { meta: true });
    await expect(session.openForPerson('http://localhost:3000/7')).rejects.toThrow(
      TOO_MANY_TABS_MESSAGE,
    );
    expect(session.pages).toHaveLength(6);

    await h.views[0].contents.loadURL('http://localhost:3000/sent');
    h.views[0].contents.emit('context-menu', {}, { isEditable: true });
    await expect(session.openForPerson('http://localhost:3000/7')).rejects.toThrow(
      TOO_MANY_TABS_MESSAGE,
    );
    await h.views[0].contents.loadURL('http://localhost:3000/sent');
    await click(session, 'http://localhost:3000/7');
    expect(urls(session)).toEqual(['1', '2', '3', '5', '6', '7']);
  });

  it('keeps a tab that plays sound, and unloads one typed in last', async () => {
    const h = harness();
    const session = await clickLinks(h, 6);
    h.views[0].contents.audible = true;
    press(h.views[1], 'h');
    await click(session, 'http://localhost:3000/6');
    expect(urls(session)).toEqual(['0', '1', '3', '4', '5', '6']);

    const other = await h.registry.ensureSession('chat-b');
    for (let i = 0; i < 4; i++) await click(other, `https://other.test/${i}`);
    const awake = session.pages.filter(({ tier }) => tier !== 'discarded');
    expect(awake.map((page) => page.state().url)).toEqual([
      'http://localhost:3000/1',
      'http://localhost:3000/6',
    ]);
  });

  it('closes a sleeping tab before one still loaded', async () => {
    const h = harness();
    const session = await clickLinks(h, 6);
    session.pages[3].discard();
    await vi.advanceTimersByTimeAsync(0);
    await click(session, 'http://localhost:3000/6');
    expect(urls(session)).toEqual(['0', '1', '2', '4', '5', '6']);
  });

  it('keeps the tab in front, even one still asleep after a restart', async () => {
    const before = harness();
    const old = await clickLinks(before, 6);
    old.selectPage(old.pages[0].id);
    await vi.advanceTimersByTimeAsync(100);
    const session = await harness(before.tabs).registry.ensureSession('chat-a');
    await click(session, 'http://localhost:3000/6');
    expect(urls(session)).toEqual(['0', '2', '3', '4', '5', '6']);
  });

  it("closes a finished agent's loaded tab before the person's own, never one written in or in use", async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    session.present(BOUNDS, 1, 1);
    await clickLinks(h, 1);
    for (const name of ['form', 'read', 'busy', 'later']) {
      const url = `http://localhost:3000/${name}`;
      await session.openPage({ url, ownerSubChatId: 's1', activate: false });
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await click(session, 'http://localhost:3000/1');
    noteAgentWriting(h.views[1].webContents, { action: 'type', text: 'Ada' });
    noteAgentWriting(h.views[2].webContents, { action: 'click' });
    h.justReleased.add(h.views[2].webContents);
    h.leased.add(h.views[3].webContents);
    await click(session, 'http://localhost:3000/2');
    expect(urls(session)).toEqual(['0', 'form', 'busy', 'later', '1', '2']);
    await click(session, 'http://localhost:3000/3');
    await click(session, 'http://localhost:3000/4');
    expect(urls(session)).toEqual(['form', 'busy', '1', '2', '3', '4']);
  });

  it('closes none of the tabs of the person, nor a loaded one, for a page they did not ask for', async () => {
    const h = harness();
    const session = await clickLinks(h, 5);
    const url = 'http://localhost:3000/agent';
    await session.openPage({ url, ownerSubChatId: 's1', activate: false });
    session.pages[0].discard();
    await vi.advanceTimersByTimeAsync(0);
    for (const ownerSubChatId of ['s1', null]) {
      const opened = session.openPage({ url: `${url}/2`, ownerSubChatId, activate: false });
      await expect(opened).rejects.toThrow(TOO_MANY_TABS_MESSAGE);
    }
    expect(session.pages).toHaveLength(6);
  });

  it("opens a page's own new-tab link by the same rules, if the person clicked and no agent has it", async () => {
    const h = harness();
    const session = await clickLinks(h, 6);
    const openFrom = (at: number, url: string, byPerson = true) =>
      h.install.mock.calls[at][1].openPage(url, byPerson);
    openFrom(5, 'http://localhost:3000/2');
    expect(session.activePageId).toBe(session.pages[2].id);
    openFrom(2, 'http://localhost:3000/new', false);
    beginAgentAction(session.pages[5], 's1');
    openFrom(5, 'http://localhost:3000/new');
    await vi.advanceTimersByTimeAsync(0);
    expect(urls(session)).toEqual(['0', '1', '2', '3', '4', '5']);
    openFrom(2, 'http://localhost:3000/2');
    await vi.advanceTimersByTimeAsync(0);
    expect(urls(session)).toEqual(['1', '2', '3', '4', '5', '2']);
  });

  it('can bring back the tab it closed for room, even one still loading', async () => {
    const hang = vi.spyOn(FakeContents.prototype, 'loadURL');
    hang.mockImplementationOnce(() => new Promise(() => {}));
    const h = harness();
    const session = await clickLinks(h, 7);
    expect(session.state().canReopen).toBe(true);
    const page = await session.reopenPage();
    expect(page?.state().url).toBe('http://localhost:3000/0');
    expect(session.activePageId).toBe(page?.id);
    expect(session.pages).toHaveLength(6);
    hang.mockRestore();
  });
});

describe('reopening a closed tab', () => {
  const urls = (session: { pages: readonly BrowserPage[] }) =>
    session.pages.map((page) => page.state().url);

  it('opens the tab closed last again, shown and with its way back, for the person', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const agents = await session.openPage({
      url: 'https://docs.test/',
      ownerSubChatId: 's1',
      activate: true,
    });
    await agents.navigate('https://docs.test/two');
    session.closePage(agents.id);
    expect(session.state().canReopen).toBe(true);
    const page = await session.reopenPage();
    await vi.advanceTimersByTimeAsync(0);
    expect(page?.state()).toMatchObject({ url: 'https://docs.test/two', canGoBack: true });
    expect(page?.ownerSubChatId).toBeNull();
    expect(session.activePageId).toBe(page?.id);
    expect(session.state().canReopen).toBe(false);
    expect(await session.reopenPage()).toBeNull();
  });

  it('never brings back a page that closed itself, as that could repeat a sign-in', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 2);
    h.views[1].contents.emit('destroyed');
    expect(session.pages).toHaveLength(1);
    expect(await session.reopenPage()).toBeNull();
  });

  it('keeps the last ten, and loses none to a full chat', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    for (let i = 0; i < 11; i++) {
      const url = `https://site.test/${i}`;
      const page = await session.openPage({ url, ownerSubChatId: null, activate: true });
      await vi.advanceTimersByTimeAsync(0);
      session.closePage(page.id);
    }
    await openPages(h, 'chat-a', 6);
    for (const page of session.pages) takeOver(page);
    await expect(session.reopenPage()).rejects.toThrow(TOO_MANY_TABS_MESSAGE);
    while (session.pages.length > 0) session.closePage(session.pages[0].id, { remember: false });
    for (let i = 0; i < 6; i++) await session.reopenPage();
    expect(urls(session)).toEqual([10, 9, 8, 7, 6, 5].map((i) => `https://site.test/${i}`));
    while (session.pages.length > 0) session.closePage(session.pages[0].id, { remember: false });
    while (await session.reopenPage());
    expect(urls(session)).toEqual([4, 3, 2, 1].map((i) => `https://site.test/${i}`));
  });
});

describe('an agent opening a page while every live page is busy', () => {
  /** Every live page held by another chat's agent, and an agent of `chat-a` asking for one more. */
  async function allBusy(signal?: AbortSignal) {
    const h = harness();
    const busy = await openPages(h, 'chat-b', MAX_LIVE_PAGES);
    for (const page of busy.pages) h.leased.add(page.webContents);
    const session = await h.registry.ensureSession('chat-a');
    const opts = { url: 'https://new.test', ownerSubChatId: 's1', activate: false, signal };
    // An agent holds its page as soon as it has it.
    const opening = session.openPage(opts).then(
      (page) => {
        h.leased.add(page.webContents);
        return 'opened';
      },
      (error: Error) => error.message,
    );
    return { h, busy, session, opening };
  }

  it('gets the page another agent lets go of just after its turn', async () => {
    const { h, busy, session, opening } = await allBusy();
    await vi.advanceTimersByTimeAsync(LEASE_GRACE_MS);
    h.leased.delete(busy.pages[0].webContents);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await opening).toBe('opened');
    expect(session.pages).toHaveLength(1);
    expect(h.registry.liveCount).toBe(MAX_LIVE_PAGES);
  });

  it('gives one freed page to one of two agents that wait', async () => {
    const { h, busy, session, opening } = await allBusy();
    const second = session
      .openPage({ url: 'https://other.test', ownerSubChatId: 's2', activate: false })
      .catch((error: Error) => error.message);
    h.leased.delete(busy.pages[0].webContents);
    await vi.advanceTimersByTimeAsync(ROOM_WAIT_MS + 1_000);
    expect(await opening).toBe('opened');
    expect(await second).toBe(BROWSERS_BUSY_MESSAGE);
    expect(h.registry.liveCount).toBe(MAX_LIVE_PAGES);
  });

  it('gives up after the wait, and at once when its turn is stopped', async () => {
    const { opening } = await allBusy();
    await vi.advanceTimersByTimeAsync(ROOM_WAIT_MS + 1_000);
    expect(await opening).toBe(BROWSERS_BUSY_MESSAGE);

    const turn = new AbortController();
    const stopped = await allBusy(turn.signal);
    turn.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await stopped.opening).not.toBe('opened');
    expect(stopped.session.pages).toHaveLength(0);
  });

  it('opens nothing once its chat is closed', async () => {
    const { h, busy, session, opening } = await allBusy();
    h.registry.disposeSession('chat-a');
    h.leased.delete(busy.pages[0].webContents);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await opening).toContain('closed');
    expect(session.pages).toHaveLength(0);
  });
});

describe('closing a chat', () => {
  it('lets go of pages the user had taken once their tab or chat is closed', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 2);
    const pages = [...session.pages];
    for (const page of pages) {
      const action = beginAgentAction(page, 's1');
      if ('end' in action) action.end();
      takeOver(page);
    }
    session.closePage(pages[0].id);
    h.registry.disposeSession('chat-a');
    // A page still remembered would be handed back here.
    returnPagesTo('s1');
    expect(pages.map((page) => page.state().controller.kind)).toEqual(['human', 'human']);
  });

  it('removes a session the chat was still creating when it closed', async () => {
    const h = harness();
    const creating = h.registry.ensureSession('chat-a');
    h.registry.disposeSession('chat-a');
    await creating;
    await vi.advanceTimersByTimeAsync(0);
    expect(h.registry.getSession('chat-a')).toBeNull();
  });

  it('opens no page and publishes no state once the session is disposed', async () => {
    const h = harness();
    const session = await h.registry.ensureSession('chat-a');
    const states: BrowserState[] = [];
    h.registry.onState('chat-a', (state) => states.push(state));
    h.registry.disposeSession('chat-a');
    const published = states.length;
    // A page's window.open while it is closing, and a late state change.
    await expect(
      session.openPage({ url: 'http://localhost:3000', ownerSubChatId: null, activate: true }),
    ).rejects.toThrow();
    session.setEmulation({ colorScheme: 'dark' });
    await vi.advanceTimersByTimeAsync(100);
    expect(h.views).toHaveLength(0);
    expect(states).toHaveLength(published);
  });
});

describe('discarding a page', () => {
  it('keeps the live cap when a page queued for discard is shown and stays', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', MAX_LIVE_PAGES - 1);
    const other = await openPages(h, 'chat-b', 1);
    const [oldest] = h.views;
    let release = () => {};
    oldest.contents.captureHold = new Promise<void>((resolve) => (release = resolve));
    await other.openPage({
      url: 'http://localhost:3000/new',
      ownerSubChatId: null,
      activate: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    // The least recently used page is shown while its discard captures a thumbnail.
    session.selectPage(session.pages[0].id);
    session.present(BOUNDS, 1, 1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.pages[0].tier).toBe('visible');
    expect(h.registry.liveCount).toBe(MAX_LIVE_PAGES);
  });
});

describe('page status', () => {
  it('reports a failed main-frame load and a link for another app until the next navigation', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const [page] = session.pages;
    const { contents } = h.views[0];
    const refused = {
      code: -102,
      description: 'ERR_CONNECTION_REFUSED',
      url: 'http://localhost:9/',
    };
    contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', refused.url, true);
    contents.emit(
      'did-fail-load',
      {},
      refused.code,
      refused.description,
      'http://ads.test/',
      false,
    );
    expect(page.state().loadError).toBeNull();
    contents.emit('did-fail-load', {}, refused.code, refused.description, refused.url, true);
    contents.emit('will-navigate', { url: 'https://example.com/' });
    contents.emit('will-navigate', { url: 'mailto:ada@example.com' });
    expect(page.state()).toMatchObject({
      loadError: refused,
      externalLink: 'mailto:ada@example.com',
    });

    await contents.loadURL('http://localhost:3000/ok');
    expect(page.state()).toMatchObject({ loadError: null, externalLink: null, zoomFactor: 1 });
  });

  it('keeps the site icon in the session icon map, never in the page state agents read', async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 1);
    const icon = 'data:image/png;base64,AAAA';
    h.views[0].contents.emit('page-favicon-updated', {}, ['file:///icon.png', icon]);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state().favicons).toEqual({ [session.pages[0].id]: icon });
    expect(JSON.stringify(session.pages[0].state())).not.toContain('base64');
  });

  it("lists a download once, under the page that started it, in the session's state", async () => {
    const h = harness();
    const session = await openPages(h, 'chat-a', 2);
    const item = Object.assign(new EventEmitter(), {
      getSavePath: () => '/downloads/report.pdf',
      getFilename: () => 'report.pdf',
    });
    h.browserSession.emit('will-download', {}, item, h.views[1].webContents);
    item.emit('done', {}, 'completed');
    await vi.advanceTimersByTimeAsync(100);
    expect(session.state().downloads).toEqual([
      expect.objectContaining({
        name: 'report.pdf',
        path: '/downloads/report.pdf',
        status: 'done',
      }),
    ]);

    session.closePage(session.pages[1].id);
    expect(h.browserSession.listenerCount('will-download')).toBe(1);
  });
});
