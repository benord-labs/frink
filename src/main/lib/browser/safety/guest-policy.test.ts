import { EventEmitter } from 'node:events';
import type {
  BrowserWindow,
  Certificate,
  ContextMenuParams,
  HandlerDetails,
  MenuItemConstructorOptions,
  WebContents,
  WindowOpenHandlerResponse,
} from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  BROWSER_WEB_PREFERENCES,
  type GuestContents,
  type GuestPolicyDeps,
  installBrowserCertificatePolicy,
  isUnprovenHost,
  installGuestPolicy,
  isNavigationAllowed,
  withoutPopups,
} from './guest-policy';
import { markUnseen } from './unseen';

type OpenHandler = (details: HandlerDetails) => WindowOpenHandlerResponse;
type OpenHandlerSlot = { open?: OpenHandler };

// SAFETY: the policy passes the session on to child windows and follows its service workers.
const SESSION = { serviceWorkers: { getAllRunning: () => ({}), on: () => undefined } } as never;
// SAFETY: the policy only hands the host to Electron as a popup or menu parent.
const HOST = {} as BrowserWindow;

function guest(address = { url: 'https://example.com/' }) {
  const events = new EventEmitter();
  const handler: OpenHandlerSlot = {};
  const wc = {
    events,
    on: events.on.bind(events),
    getURL: () => address.url,
    session: SESSION,
    setWindowOpenHandler: vi.fn((open: OpenHandler) => {
      handler.open = open;
    }),
    copy: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
    selectAll: vi.fn(),
    reload: vi.fn(),
    inspectElement: vi.fn(),
    navigationHistory: {
      canGoBack: () => true,
      canGoForward: () => false,
      goBack: vi.fn(),
      goForward: vi.fn(),
    },
  } satisfies GuestContents & { events: EventEmitter };
  return { wc, open: (details: Partial<HandlerDetails>) => handler.open?.(openDetails(details)) };
}

/** A popup window: its contents, and closing. */
function popupWindow(webContents: ReturnType<typeof guest>['wc']) {
  const events = new EventEmitter();
  const destroy = vi.fn(() => void events.emit('closed'));
  return {
    webContents,
    destroy,
    events,
    on: events.on.bind(events),
    isDestroyed: () => false,
    close: vi.fn(),
    setTitle: vi.fn<(title: string) => void>(),
  };
}

function openDetails(details: Partial<HandlerDetails>): HandlerDetails {
  return {
    url: 'https://example.com/',
    frameName: '',
    features: '',
    disposition: 'foreground-tab',
    referrer: { url: '', policy: 'default' },
    ...details,
  };
}

function harness() {
  const page = guest();
  const openPage = vi.fn<(url: string) => void>();
  const menus: MenuItemConstructorOptions[][] = [];
  const deps: GuestPolicyDeps = {
    showMenu: (template) => menus.push(template),
    writeClipboard: vi.fn(),
  };
  installGuestPolicy(page.wc, { openPage, host: () => HOST }, deps);
  return { ...page, openPage, menus, deps };
}

function navigationEvent(url: string, isMainFrame: boolean) {
  return { url, isMainFrame, preventDefault: vi.fn() };
}

function menuParams(overrides: Partial<ContextMenuParams>): Partial<ContextMenuParams> {
  return {
    x: 10,
    y: 20,
    linkURL: '',
    selectionText: '',
    isEditable: false,
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canDelete: false,
      canSelectAll: true,
      canEditRichly: false,
    },
    ...overrides,
  };
}

function labels(template: MenuItemConstructorOptions[] | undefined): string[] {
  return (template ?? []).map((item) => item.label ?? '-');
}

describe('installGuestPolicy', () => {
  it('opens new-tab links as pages of the same browser', () => {
    const { open, openPage } = harness();
    expect(open({ url: 'https://example.com/next', disposition: 'foreground-tab' })).toEqual({
      action: 'deny',
    });
    expect(openPage).toHaveBeenCalledWith('https://example.com/next');
  });

  it('opens a popup as a page while windows are not allowed, and drops a blank one', () => {
    const page = guest();
    const openPage = vi.fn<(url: string) => void>();
    let mayOpenWindow = false;
    const options = { openPage, mayOpenWindow: () => mayOpenWindow, host: () => HOST };
    installGuestPolicy(page.wc, options);
    const popup = { url: 'https://accounts.example/oauth', disposition: 'new-window' as const };
    expect(page.open(popup)).toEqual({ action: 'deny' });
    expect(page.open({ ...popup, url: 'about:blank' })).toEqual({ action: 'deny' });
    expect(openPage.mock.calls).toEqual([['https://accounts.example/oauth']]);
    mayOpenWindow = true;
    expect(page.open(popup)).toMatchObject({ action: 'allow' });
  });

  it('refuses popups to anything but the web', () => {
    const { open, openPage } = harness();
    for (const url of [
      'file:///etc/hosts',
      'javascript:alert(1)',
      'mailto:a@b.c',
      'frink://settings',
    ]) {
      expect(open({ url, disposition: 'new-window' })).toEqual({ action: 'deny' });
    }
    expect(openPage).not.toHaveBeenCalled();
  });

  it('reports new-tab links to other apps so the panel can ask, and nothing else', () => {
    const page = guest();
    const onExternalLink = vi.fn<(url: string) => void>();
    installGuestPolicy(page.wc, { openPage: vi.fn(), onExternalLink, host: () => HOST });
    for (const url of ['mailto:a@b.c', 'tel:+441234', 'https://example.com', 'file:///etc/hosts']) {
      expect(page.open({ url, disposition: 'foreground-tab' })).toEqual({ action: 'deny' });
    }
    expect(onExternalLink.mock.calls).toEqual([['mailto:a@b.c'], ['tel:+441234']]);
  });

  it('lets a sized sign-in popup open as a sandboxed child in the same session, and polices it too', () => {
    const { open, wc } = harness();
    const response = open({
      url: 'https://accounts.example/oauth',
      disposition: 'new-window',
      features: 'width=500',
    });
    expect(response).toEqual({
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent: HOST,
        webPreferences: { ...BROWSER_WEB_PREFERENCES, focusOnNavigation: true, session: SESSION },
      },
    });
    expect(BROWSER_WEB_PREFERENCES).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      disableHtmlFullscreenWindowResize: true,
    });
    expect(BROWSER_WEB_PREFERENCES).not.toHaveProperty('preload');

    const child = guest();
    wc.events.emit('did-create-window', popupWindow(child.wc));
    expect(child.wc.setWindowOpenHandler).toHaveBeenCalledTimes(1);
    expect(child.open({ url: 'file:///x', disposition: 'new-window' })).toEqual({ action: 'deny' });
  });

  it('holds at most two popups open, opens further ones as pages, and closes them with the page', () => {
    const { open, wc, openPage } = harness();
    const signIn = { url: 'https://accounts.example/oauth', disposition: 'new-window' } as const;
    const windows = [popupWindow(guest().wc), popupWindow(guest().wc)];
    for (const popup of windows) {
      expect(open(signIn)?.action).toBe('allow');
      wc.events.emit('did-create-window', popup);
    }
    expect(open(signIn)).toEqual({ action: 'deny' });
    expect(openPage).toHaveBeenCalledWith('https://accounts.example/oauth');

    windows[0].events.emit('closed');
    expect(open(signIn)?.action).toBe('allow');
    wc.events.emit('destroyed');
    expect(windows[1].close).toHaveBeenCalled();
    expect(windows[0].close).not.toHaveBeenCalled();
  });

  it("titles a popup with its page's origin, whatever the page calls itself", () => {
    const { wc } = harness();
    const address = { url: 'https://accounts.example/oauth?client=1' };
    const popup = popupWindow(guest(address).wc);
    wc.events.emit('did-create-window', popup);
    expect(popup.setTitle).toHaveBeenLastCalledWith('https://accounts.example');
    const retitle = { preventDefault: vi.fn() };
    popup.events.emit('page-title-updated', retitle, 'Frink: sign in to continue');
    expect(retitle.preventDefault).toHaveBeenCalled();
    address.url = 'https://evil.example/login';
    popup.webContents.events.emit('did-navigate');
    expect(popup.setTitle).toHaveBeenLastCalledWith('https://evil.example');
  });

  it.each(['will-navigate', 'will-frame-navigate', 'will-redirect'])(
    '%s blocks non-web schemes',
    (eventName) => {
      const { wc } = harness();
      const blocked = navigationEvent('file:///etc/passwd', true);
      const allowed = navigationEvent('https://example.com/', true);
      wc.events.emit(eventName, blocked);
      wc.events.emit(eventName, allowed);
      expect(blocked.preventDefault).toHaveBeenCalled();
      expect(allowed.preventDefault).not.toHaveBeenCalled();
    },
  );

  it('lets beforeunload prompts through without asking', () => {
    const { wc } = harness();
    const event = { preventDefault: vi.fn() };
    wc.events.emit('will-prevent-unload', event);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('shows a link menu that opens in a new page or copies the link', () => {
    const { wc, menus, openPage, deps } = harness();
    wc.events.emit('context-menu', {}, menuParams({ linkURL: 'https://example.com/a' }));
    const menu = menus[0] ?? [];
    expect(labels(menu)).toEqual([
      'Open link in new page',
      'Copy link',
      '-',
      'Select all',
      '-',
      'Back',
      'Forward',
      'Reload',
      '-',
      'Inspect element',
    ]);
    menu[0]?.click?.(...clickArgs());
    menu[1]?.click?.(...clickArgs());
    expect(openPage).toHaveBeenCalledWith('https://example.com/a', true);
    expect(deps.writeClipboard).toHaveBeenCalledWith('https://example.com/a');
    expect(menu.find((item) => item.label === 'Forward')?.enabled).toBe(false);
    menu.find((item) => item.label === 'Inspect element')?.click?.(...clickArgs());
    expect(wc.inspectElement).toHaveBeenCalledWith(10, 20);
  });

  it('offers editing commands in a text field and acts on this page', () => {
    const { wc, menus } = harness();
    const params = menuParams({ isEditable: true });
    if (params.editFlags) params.editFlags = { ...params.editFlags, canPaste: true };
    wc.events.emit('context-menu', {}, params);
    const menu = menus[0] ?? [];
    expect(labels(menu).slice(0, 4)).toEqual(['Cut', 'Copy', 'Paste', 'Select all']);
    expect(menu.map((item) => item.enabled).slice(0, 3)).toEqual([false, false, true]);
    menu[2]?.click?.(...clickArgs());
    expect(wc.paste).toHaveBeenCalled();
  });
});

describe('isNavigationAllowed', () => {
  it.each([
    ['https://a.com', true, true],
    ['about:blank', true, true],
    ['data:text/html,x', true, false],
    ['data:text/html,x', false, true],
    ['blob:https://a.com/1', false, true],
    ['file:///x', false, false],
    ['chrome://settings', false, false],
  ])('%s (main frame %s) → %s', (url, isMainFrame, allowed) => {
    expect(isNavigationAllowed(url, isMainFrame)).toBe(allowed);
  });
});

function clickArgs(): Parameters<NonNullable<MenuItemConstructorOptions['click']>> {
  // SAFETY: the menu's click handlers ignore their arguments.
  return [{}, undefined, {}] as Parameters<NonNullable<MenuItemConstructorOptions['click']>>;
}

describe('withoutPopups', () => {
  const popupLink = { url: 'https://example.com/pop', disposition: 'new-window' as const };
  const reached = (wc: GuestContents) => withoutPopups(wc, async (wasReached) => wasReached);

  it('closes the popups of a page and theirs, and lets no window, tab or app open until the work is done', async () => {
    const { wc, open, openPage } = harness();
    const first = popupWindow(guest().wc);
    const second = popupWindow(guest().wc);
    wc.events.emit('did-create-window', first);
    first.webContents.events.emit('did-create-window', second);
    const links = [popupLink, { url: 'https://example.com/tab' }, { url: 'mailto:a@b.example' }];
    const refused: string[] = [];
    const work = async () => {
      expect(first.destroy).toHaveBeenCalledTimes(1);
      expect(second.destroy).toHaveBeenCalledTimes(1);
      for (const link of links) expect(open(link)).toEqual({ action: 'deny' });
    };
    await withoutPopups(wc, work, ({ url }) => refused.push(url));
    expect(refused).toEqual(links.map(({ url }) => url));
    // A page of its own would be past every check on where a login goes.
    expect(openPage).not.toHaveBeenCalled();
    expect(open(popupLink)?.action).toBe('allow');
  });

  it('lets popups open again after the work failed', async () => {
    const { wc, open } = harness();
    await expect(withoutPopups(wc, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(open(popupLink)?.action).toBe('allow');
  });

  it('tells whether a popup could reach what the page shows now', async () => {
    const { wc } = harness();
    expect(await reached(wc)).toBe(false);
    const popup = popupWindow(guest().wc);
    wc.events.emit('did-create-window', popup);
    // Its link outlives the page it was opened from.
    wc.events.emit('did-navigate');
    // One that closed itself may have left code in the page.
    popup.events.emit('closed');
    expect(await reached(wc)).toBe(true);
    wc.events.emit('did-navigate');
    expect(await reached(wc)).toBe(false);
  });
});

describe('installBrowserCertificatePolicy', () => {
  // SAFETY: the policy reads only these three certificate fields.
  const cert = {
    fingerprint: 'sha256/abc',
    subjectName: 'evil',
    issuerName: 'evil CA',
  } as Certificate;

  function certHarness(answer: boolean) {
    const app = new EventEmitter();
    // SAFETY: the policy compares webContents by identity only.
    const browserPage = {} as WebContents;
    // SAFETY: as above.
    const frinkWindow = {} as WebContents;
    const ask = vi.fn(async () => answer);
    installBrowserCertificatePolicy(app, (wc) => wc === browserPage, ask);
    function certError(
      url: string,
      wc = browserPage,
      error = 'net::ERR_CERT_AUTHORITY_INVALID',
      isMainFrame = true,
    ) {
      const event = { preventDefault: vi.fn() };
      return new Promise<{ trusted: boolean; event: typeof event }>((resolve) => {
        app.emit(
          'certificate-error',
          event,
          wc,
          url,
          error,
          cert,
          (trusted: boolean) => resolve({ trusted, event }),
          isMainFrame,
        );
        if (!event.preventDefault.mock.calls.length) resolve({ trusted: false, event });
      });
    }
    return { app, ask, certError, frinkWindow, browserPage };
  }

  it('leaves Frink’s own windows to Electron’s default', async () => {
    const { certError, frinkWindow, ask } = certHarness(true);
    const { event } = await certError('https://self-signed.example', frinkWindow);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it('accepts any certificate on loopback without asking', async () => {
    const { certError, ask } = certHarness(false);
    expect((await certError('https://localhost:5173/')).trusted).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks once per host and fingerprint, and remembers a yes', async () => {
    const { certError, ask } = certHarness(true);
    expect((await certError('https://staging.example/a')).trusted).toBe(true);
    expect(
      (await certError('https://staging.example/b', undefined, undefined, false)).trusted,
    ).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('knows which hosts never proved who they are', async () => {
    await certHarness(true).certError('https://let-in.example/a');
    await certHarness(false).certError('https://kept-out.example/a');
    expect(isUnprovenHost('let-in.example')).toBe(true);
    expect(isUnprovenHost('kept-out.example')).toBe(false);
  });

  it('keeps a yes to the error it was given for, on the same host and certificate', async () => {
    const { certError, ask } = certHarness(true);
    expect((await certError('https://staging.example/a')).trusted).toBe(true);
    const later = (url: string, error: string) => certError(url, undefined, error);
    expect((await later('https://staging.example/b', 'net::ERR_CERT_REVOKED')).trusted).toBe(false);
    expect((await later('https://staging.example/c', 'net::ERR_CERT_DATE_INVALID')).trusted).toBe(
      true,
    );
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('asks again after a no, and never asks for sub-resources or hard errors', async () => {
    const { certError, ask } = certHarness(false);
    expect((await certError('https://staging.example')).trusted).toBe(false);
    expect((await certError('https://staging.example')).trusted).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
    expect((await certError('https://cdn.example', undefined, undefined, false)).trusted).toBe(
      false,
    );
    expect(
      (await certError('https://pinned.example', undefined, 'net::ERR_CERT_REVOKED')).trusted,
    ).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('asks nothing for a page nobody sees, and keeps to what the owner accepted before', async () => {
    const { certError, ask, browserPage } = certHarness(true);
    await certError('https://staging.example/a');
    markUnseen(browserPage);
    expect((await certError('https://staging.example/b')).trusted).toBe(true);
    expect((await certError('https://other.example')).trusted).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
  });

  it('never hands a browser page a client certificate', () => {
    const { app, browserPage, frinkWindow } = certHarness(true);
    const pageEvent = { preventDefault: vi.fn() };
    const pageCallback = vi.fn();
    app.emit(
      'select-client-certificate',
      pageEvent,
      browserPage,
      'https://a.com',
      [cert],
      pageCallback,
    );
    expect(pageEvent.preventDefault).toHaveBeenCalled();
    expect(pageCallback).toHaveBeenCalledWith();
    const frinkEvent = { preventDefault: vi.fn() };
    app.emit(
      'select-client-certificate',
      frinkEvent,
      frinkWindow,
      'https://a.com',
      [cert],
      vi.fn(),
    );
    expect(frinkEvent.preventDefault).not.toHaveBeenCalled();
  });
});
