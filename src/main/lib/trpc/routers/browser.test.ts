import type { NativeImage, Session, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserController, BrowserPageState } from '../../../../shared/types/browser';
import { isFocusUnknown } from '../../browser/control';
import * as pageFind from '../../browser/find';
import * as browserModule from '../../browser';
import type {
  BrowserPage,
  BrowserPageStatePatch,
  BrowserRegistry,
  BrowserSession,
  BrowserTier,
} from '../../browser/types';
import { agentLease } from '../../browser/driver';
import { stub } from '../../browser/test-stub';
import * as guarded from '../../open-external-guarded';
import { browserRouter } from './browser';

/** One page as the router sees it: what it was told to load and who drives it. */
function fakePage(id: string, url: string, tier: BrowserTier = 'visible') {
  let controller: BrowserController = { kind: 'none' };
  let externalLink: string | null = null;
  const loaded: string[] = [];
  const scripts: string[] = [];
  const cleared: string[] = [];
  const contents = {
    session: stub<Session>({
      clearStorageData: async (options) => {
        cleared.push(options?.origin ?? '');
      },
    }),
    zoom: 1,
    getZoomFactor: () => contents.zoom,
    setZoomFactor: (factor: number) => {
      contents.zoom = factor;
    },
    isDestroyed: () => false,
    focus: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    executeJavaScriptInIsolatedWorld: async (_world: number, code: Array<{ code: string }>) => {
      scripts.push(code[0]?.code ?? '');
      return null;
    },
  };
  const image = {
    getSize: () => ({ width: 200, height: 100 }),
    toJPEG: () => Buffer.from('jpeg'),
  };
  const page = {
    id,
    ownerSubChatId: null,
    tier,
    webContents: stub<WebContents>(contents),
    loaded,
    scripts,
    cleared,
    wake: async () => {},
    state: (): BrowserPageState => ({
      pageId: id,
      url,
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      crashed: false,
      errorCount: 0,
      ownerSubChatId: null,
      controller,
      caption: null,
      externalLink,
    }),
    // toComposerCopy only reads the size and encodes; this image is already small enough.
    screenshot: async () => stub<NativeImage>(image),
    navigate: async (next: string, started?: () => void) => {
      loaded.push(next);
      started?.();
    },
    update: (patch: BrowserPageStatePatch) => {
      if (patch.controller) controller = patch.controller;
      if (patch.externalLink !== undefined) externalLink = patch.externalLink;
    },
    stop: () => {},
    reload: () => {},
  };
  return { ...page, contents };
}

function useRegistry(pages: Array<ReturnType<typeof fakePage>>) {
  const opened: string[] = [];
  const session = {
    chatId: 'c1',
    get pages() {
      return pages.map((page) => stub<BrowserPage>(page));
    },
    get activePageId() {
      return pages[0]?.id ?? null;
    },
    openForPerson: async (url: string) => {
      opened.push(url);
      const page = fakePage('new', url);
      pages.push(page);
      return stub<BrowserPage>(page);
    },
    selectPage: vi.fn(),
    reopenPage: vi.fn(async (): Promise<BrowserPage | null> => null),
    state: () => ({ chatId: 'c1', pages: [], activePageId: null, emulation: {} }),
  };
  // The procedures under test only open and read pages through these members.
  const registry = stub<BrowserRegistry>({
    ensureSession: async () => stub<BrowserSession>(session),
  });
  vi.spyOn(browserModule, 'getBrowserRegistry').mockReturnValue(registry);
  return { opened, session };
}

const caller = () => browserRouter.createCaller({ getWindow: () => null });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('browser router', () => {
  it('turns address-bar text into a search on a new page when no page is open', async () => {
    const { opened } = useRegistry([]);
    await caller().navigate({ chatId: 'c1', input: 'flexbox gap' });
    expect(opened).toEqual(['https://duckduckgo.com/?q=flexbox%20gap']);
  });

  it('moves the user to the page they typed an address for, and leaves the agent in control', async () => {
    const page = fakePage('p1', 'http://localhost:3000/');
    page.update({ controller: { kind: 'agent', subChatId: 's1' } });
    useRegistry([page]);
    await caller().navigate({ chatId: 'c1', input: 'localhost:3000/settings' });
    expect(page.loaded).toEqual(['http://localhost:3000/settings']);
    expect(page.contents.focus).toHaveBeenCalledOnce();
    expect(page.state().controller).toEqual({ kind: 'agent', subChatId: 's1' });
  });

  it('gives a page it opens the keyboard, unless that page is still asleep', async () => {
    const { session } = useRegistry([]);
    const page = fakePage('p1', 'https://docs.test/');
    const open = vi.spyOn(session, 'openForPerson');
    const input = { chatId: 'c1', url: 'https://docs.test/' };
    open.mockResolvedValue(stub<BrowserPage>({ ...page, tier: 'discarded' }));
    await caller().openPage(input);
    expect(page.contents.focus).not.toHaveBeenCalled();
    open.mockResolvedValue(stub<BrowserPage>(page));
    await caller().openPage(input);
    expect(page.contents.focus).toHaveBeenCalledOnce();
  });

  it('wakes a reopened page, and does nothing when none was closed', async () => {
    const { session } = useRegistry([]);
    await caller().reopenPage({ chatId: 'c1' });
    const page = fakePage('p1', 'https://docs.test/');
    const wake = vi.spyOn(page, 'wake');
    session.reopenPage.mockResolvedValue(stub<BrowserPage>(page));
    await caller().reopenPage({ chatId: 'c1' });
    expect(wake).toHaveBeenCalledOnce();
  });

  it('hands the keyboard to the page shown, unless it is blank or asleep', async () => {
    const page = fakePage('p1', 'https://docs.test/');
    useRegistry([page]);
    const wake = vi.spyOn(page, 'wake');
    await caller().tabKey({ chatId: 'c1', key: 'next' });
    expect(wake).toHaveBeenCalled();
    await caller().focusPage({ chatId: 'c1' });
    expect(page.contents.focus).toHaveBeenCalledOnce();

    const blank = fakePage('p2', 'about:blank');
    useRegistry([blank]);
    await caller().focusPage({ chatId: 'c1' });
    const asleep = fakePage('p3', 'https://docs.test/', 'discarded');
    useRegistry([asleep]);
    await caller().focusPage({ chatId: 'c1' });
    expect([blank.contents.focus, asleep.contents.focus].flatMap((f) => f.mock.calls)).toEqual([]);
  });

  it('refuses addresses that are not web pages in plain words', async () => {
    useRegistry([fakePage('p1', 'about:blank')]);
    await expect(caller().navigate({ chatId: 'c1', input: 'file:///etc/passwd' })).rejects.toThrow(
      'The browser can only open web pages',
    );
  });

  it('captures a composer JPEG with the overlay hidden, and gives the lease back', async () => {
    const page = fakePage('p1', 'http://localhost:3000/');
    useRegistry([page]);
    const release = vi.spyOn(agentLease, 'release');
    const capture = await caller().capture({ chatId: 'c1', pageId: 'p1', fullPage: false });
    expect(capture.dataUrl).toBe(
      `data:image/jpeg;base64,${Buffer.from('jpeg').toString('base64')}`,
    );
    expect(capture.filename).toMatch(/^localhost-3000-.+\.jpg$/);
    expect(page.scripts).toEqual([
      'globalThis.__frinkHidden = true; globalThis.__frinkOverlay?.setHidden(true)',
      'globalThis.__frinkHidden = false; globalThis.__frinkOverlay?.setHidden(false)',
    ]);
    expect(release).toHaveBeenCalledWith(expect.stringMatching(/^capture:/));
  });

  it('zooms the page itself within 50% to 300%', async () => {
    const page = fakePage('p1', 'http://localhost:3000/');
    useRegistry([page]);
    page.contents.zoom = 3;
    await expect(caller().zoom({ chatId: 'c1', pageId: 'p1', step: 'in' })).resolves.toBe(3);
    await caller().zoom({ chatId: 'c1', pageId: 'p1', step: 'reset' });
    await caller().zoom({ chatId: 'c1', pageId: 'p1', step: 'out' });
    expect(page.contents.zoom).toBe(0.9);
  });

  it('finds text on a page, and has nothing to end once the page is closed', async () => {
    const page = fakePage('p1', 'http://localhost:3000/');
    useRegistry([page]);
    const find = vi.spyOn(pageFind, 'findOnPage').mockResolvedValue({ current: 1, total: 2 });
    const stop = vi.spyOn(pageFind, 'stopFinding').mockReturnValue(undefined);
    const shown = { chatId: 'c1', pageId: 'p1' };
    await expect(caller().find({ ...shown, text: 'price', forward: false })).resolves.toEqual({
      current: 1,
      total: 2,
    });
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), 'price', false);
    // A search is the person using the page, so an agent's next action waits for them.
    expect(isFocusUnknown(find.mock.calls[0][0])).toBe(true);
    await caller().stopFind({ ...shown, focus: true });
    await caller().stopFind({ chatId: 'c1', pageId: 'closed', focus: true });
    expect(stop).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'p1' }), true);
  });

  it("clears a blob: page's data under the site that made it, and refuses a non-web page", async () => {
    const blob = fakePage('p1', 'blob:https://shop.example/5f0c');
    const data = fakePage('p2', 'data:text/html,hi');
    useRegistry([blob, data]);
    await caller().clearSiteData({ chatId: 'c1', pageId: 'p1' });
    expect(blob.cleared).toEqual(['https://shop.example']);
    await expect(caller().clearSiteData({ chatId: 'c1', pageId: 'p2' })).rejects.toThrow(
      'This page has no site data.',
    );
    expect(data.cleared).toEqual([]);
  });

  it('opens only the link the page asked for, once, through the guarded opener', async () => {
    const open = vi.spyOn(guarded, 'shellOpenExternalGuarded').mockResolvedValue({ success: true });
    const page = fakePage('p1', 'http://localhost:3000/');
    useRegistry([page]);
    page.update({ externalLink: 'mailto:ada@example.com' });
    await caller().externalLink({ chatId: 'c1', pageId: 'p1', op: 'open' });
    await caller().externalLink({ chatId: 'c1', pageId: 'p1', op: 'open' });
    expect(open.mock.calls).toEqual([['mailto:ada@example.com']]);
    expect(page.state().externalLink).toBeNull();

    page.update({ externalLink: 'tel:+441234' });
    open.mockResolvedValue({ success: false, error: 'blocked_url' });
    await expect(caller().externalLink({ chatId: 'c1', pageId: 'p1', op: 'open' })).rejects.toThrow(
      "Frink can't open this kind of link",
    );
  });
});
