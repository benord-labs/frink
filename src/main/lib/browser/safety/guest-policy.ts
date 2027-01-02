// Certificate prompt per host and fingerprint adapted from T3 Code (apps/desktop/src/preview/BrowserSession.ts), MIT licence.
import type { EventEmitter } from 'node:events';
import {
  type BrowserWindow,
  type BrowserWindowConstructorOptions,
  type Certificate,
  type ContextMenuParams,
  clipboard,
  type HandlerDetails,
  Menu,
  type MenuItemConstructorOptions,
  type NavigationHistory,
  type WebContents,
  type WebPreferences,
  type WindowOpenHandlerResponse,
} from 'electron';
import { isLoopbackHost, toOrigin, urlScheme } from '../../../../shared/lib/browser/origin';
import { isExternalAppLink } from '../page-status';
import {
  type AskUser,
  askOnce,
  askUserNatively,
  promptLine,
  type RememberedAnswers,
} from './native-prompt';
import { watchOfflineCopies } from './offline-copies';
import { isUnseen } from './unseen';

type Listenable = { on: EventEmitter['on'] };

/** No preload, sandboxed, isolated: a browser page gets nothing from Frink. */
export const BROWSER_WEB_PREFERENCES: Readonly<WebPreferences> = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  navigateOnDragDrop: false,
  safeDialogs: true,
  autoplayPolicy: 'document-user-activation-required',
  // A page an agent opens must not pull the keyboard out of the message the user is typing.
  focusOnNavigation: false,
  // A page in full screen fills its own pane, never Frink's window or the screen, where it could
  // draw anything Frink itself shows, such as its login popup.
  disableHtmlFullscreenWindowResize: true,
};

export type GuestContents = Pick<
  WebContents,
  | 'copy'
  | 'cut'
  | 'getURL'
  | 'inspectElement'
  | 'paste'
  | 'reload'
  | 'selectAll'
  | 'session'
  | 'setWindowOpenHandler'
> &
  Listenable & {
    navigationHistory: Pick<
      NavigationHistory,
      'canGoBack' | 'canGoForward' | 'goBack' | 'goForward'
    >;
  };

export type GuestPolicyOptions = {
  /** Opens a URL as a new page of the same chat browser. */
  openPage: (url: string, asked?: boolean) => void;
  /** A new-tab or window.open link only another app can open, such as mailto:. */
  onExternalLink?: (url: string) => void;
  /** False keeps a page from opening a window of its own; its link is then opened as a page. */
  mayOpenWindow?: () => boolean;
  host: () => BrowserWindow | null;
};

export type GuestPolicyDeps = {
  showMenu: (template: MenuItemConstructorOptions[], host: BrowserWindow | null) => void;
  writeClipboard: (text: string) => void;
};

const defaultGuestDeps: GuestPolicyDeps = {
  showMenu: (template, host) =>
    Menu.buildFromTemplate(template).popup(host ? { window: host } : {}),
  writeClipboard: (text) => clipboard.writeText(text),
};

const WEB_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);
// Frames may also hold inline documents; the main frame may only show the web or a blank page.
const FRAME_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'about:', 'data:', 'blob:']);

function isWebUrl(url: string): boolean {
  return WEB_SCHEMES.has(urlScheme(url));
}

export function isNavigationAllowed(url: string, isMainFrame: boolean): boolean {
  if (isMainFrame) return isWebUrl(url) || url === 'about:blank';
  return FRAME_SCHEMES.has(urlScheme(url));
}

/** Sign-in popups one page and its popups may hold open at once; more become pages. */
const MAX_POPUPS = 2;

type Popup = Pick<BrowserWindow, 'webContents' | 'isDestroyed' | 'close' | 'destroy' | 'setTitle'> &
  Listenable;

/** The popups of one page and theirs. `reached`: one was open while the page showed what it shows
 * now, so code in it could read that page or leave code there. */
type Popups = {
  open: Set<Popup>;
  reached: boolean;
  /** Hears of each new window or tab the page wants, while it gets none. */
  refuse: ((details: HandlerDetails) => void) | null;
};
const popupsOf = new WeakMap<Listenable, Popups>();

/** Runs `work` with every popup of a page closed, and refuses it any new window, tab or other app.
 * `work` hears whether a popup could have reached the page: it keeps its link through a reload. */
export async function withoutPopups<T>(
  wc: Listenable,
  work: (wasReached: boolean) => Promise<T>,
  refused: (details: HandlerDetails) => void = () => undefined,
): Promise<T> {
  const popups = popupsOf.get(wc);
  if (!popups) return work(false);
  popups.refuse = refused;
  try {
    // Not `close`, which waits for the popup's own page.
    for (const popup of [...popups.open]) if (!popup.isDestroyed()) popup.destroy();
    return await work(popups.reached);
  } finally {
    popups.refuse = null;
  }
}

/** A popup's title is its page's origin, never the title the page sets, so a sign-in window always
 * shows which site it really is. */
function titleWithOrigin(popup: Popup): void {
  const show = () => {
    if (!popup.isDestroyed()) popup.setTitle(toOrigin(popup.webContents.getURL()) ?? 'about:blank');
  };
  popup.on('page-title-updated', (event: Electron.Event) => {
    event.preventDefault();
    show();
  });
  popup.webContents.on('did-navigate', show);
  show();
}

function windowOpenResponse(
  wc: GuestContents,
  details: HandlerDetails,
  options: GuestPolicyOptions,
  popups: Readonly<Popups>,
): WindowOpenHandlerResponse {
  if (popups.refuse) {
    popups.refuse(details);
    return { action: 'deny' };
  }
  // A sized popup (OAuth sign-in) keeps its opener, so it opens as a child window.
  if (
    details.disposition === 'new-window' &&
    popups.open.size < MAX_POPUPS &&
    options.mayOpenWindow?.() !== false &&
    (isWebUrl(details.url) || details.url === 'about:blank')
  ) {
    const popup: BrowserWindowConstructorOptions = {
      webPreferences: { ...BROWSER_WEB_PREFERENCES, focusOnNavigation: true, session: wc.session },
    };
    const parent = options.host();
    if (parent) popup.parent = parent;
    return { action: 'allow', overrideBrowserWindowOptions: popup };
  }
  if (isWebUrl(details.url)) options.openPage(details.url);
  else if (isExternalAppLink(details.url)) options.onExternalLink?.(details.url);
  return { action: 'deny' };
}

/** The right-click menu: link actions, editing, history and Inspect element. */
function guestContextMenu(
  wc: GuestContents,
  params: Pick<
    ContextMenuParams,
    'editFlags' | 'isEditable' | 'linkURL' | 'selectionText' | 'x' | 'y'
  >,
  options: GuestPolicyOptions,
  deps: GuestPolicyDeps,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  const link = isWebUrl(params.linkURL) ? params.linkURL : null;
  if (link) {
    items.push(
      { label: 'Open link in new page', click: () => options.openPage(link, true) },
      { label: 'Copy link', click: () => deps.writeClipboard(link) },
      { type: 'separator' },
    );
  }
  const { editFlags, isEditable } = params;
  if (isEditable) items.push({ label: 'Cut', enabled: editFlags.canCut, click: () => wc.cut() });
  if (isEditable || params.selectionText) {
    items.push({ label: 'Copy', enabled: editFlags.canCopy, click: () => wc.copy() });
  }
  if (isEditable)
    items.push({ label: 'Paste', enabled: editFlags.canPaste, click: () => wc.paste() });
  const history = wc.navigationHistory;
  items.push(
    { label: 'Select all', click: () => wc.selectAll() },
    { type: 'separator' },
    { label: 'Back', enabled: history.canGoBack(), click: () => history.goBack() },
    { label: 'Forward', enabled: history.canGoForward(), click: () => history.goForward() },
    { label: 'Reload', click: () => wc.reload() },
    { type: 'separator' },
    { label: 'Inspect element', click: () => wc.inspectElement(params.x, params.y) },
  );
  return items;
}

/** Popups, navigation and the context menu for one browser page. Its sign-in popups close with
 * it, and get the same policy, sharing the page's popup limit. */
export function installGuestPolicy(
  wc: GuestContents,
  options: GuestPolicyOptions,
  deps: GuestPolicyDeps = defaultGuestDeps,
): void {
  const popups: Popups = { open: new Set(), reached: false, refuse: null };
  popupsOf.set(wc, popups);
  watchOfflineCopies(wc.session);
  wc.on('destroyed', () => {
    for (const popup of popups.open) if (!popup.isDestroyed()) popup.close();
  });
  wc.on('did-navigate', () => {
    popups.reached = popups.open.size > 0;
  });
  policeContents(wc, options, deps, popups);
}

function policeContents(
  wc: GuestContents,
  options: GuestPolicyOptions,
  deps: GuestPolicyDeps,
  popups: Popups,
): void {
  wc.setWindowOpenHandler((details) => windowOpenResponse(wc, details, options, popups));
  wc.on('did-create-window', (child: Popup) => {
    popups.open.add(child);
    popups.reached = true;
    child.on('closed', () => popups.open.delete(child));
    titleWithOrigin(child);
    policeContents(child.webContents, options, deps, popups);
  });
  const guardNavigation = (event: Electron.Event<{ url: string; isMainFrame: boolean }>): void => {
    if (!isNavigationAllowed(event.url, event.isMainFrame)) event.preventDefault();
  };
  wc.on('will-navigate', guardNavigation);
  wc.on('will-frame-navigate', guardNavigation);
  wc.on('will-redirect', guardNavigation);
  wc.on('will-prevent-unload', (event: Electron.Event) => event.preventDefault());
  wc.on('context-menu', (_event: Electron.Event, params: ContextMenuParams) =>
    deps.showMenu(guestContextMenu(wc, params, options, deps), options.host()),
  );
}

// Errors a person may accept, with the reason shown. Every other error keeps Chromium's refusal.
const OVERRIDABLE_CERTIFICATE_ERRORS: ReadonlyMap<string, string> = new Map([
  ['net::ERR_CERT_AUTHORITY_INVALID', 'No trusted authority issued this certificate.'],
  ['net::ERR_CERT_COMMON_NAME_INVALID', 'This certificate is for a different address.'],
  ['net::ERR_CERT_DATE_INVALID', 'This certificate has expired or is not valid yet.'],
]);

type CertificateErrorListener = (
  event: Electron.Event,
  webContents: WebContents,
  url: string,
  error: string,
  certificate: Certificate,
  callback: (trusted: boolean) => void,
  isMainFrame: boolean,
) => void;

function certificatePrompt(host: string, reason: string, certificate: Certificate) {
  return {
    type: 'warning' as const,
    buttons: ['Continue anyway', 'Go back'],
    defaultId: 1,
    cancelId: 1,
    message: `${promptLine(host)} has a security certificate Frink cannot trust`,
    detail: [
      reason,
      '',
      `Issued to: ${promptLine(certificate.subjectName)}`,
      `Issued by: ${promptLine(certificate.issuerName)}`,
      `Fingerprint: ${promptLine(certificate.fingerprint)}`,
      '',
      'Only continue if you know this site and expected this, for example your own test server. Frink remembers your choice until it restarts.',
    ].join('\n'),
  };
}

/** Hosts the user let through with a certificate that proves nothing, until Frink quits. */
const unproven = new Set<string>();
export const isUnprovenHost = (host: string): boolean => unproven.has(host);

function certificateErrorHandler(
  isBrowserContents: (wc: WebContents) => boolean,
  ask: AskUser,
): CertificateErrorListener {
  const trusted: RememberedAnswers = new Map();
  return (event, wc, url, error, certificate, callback, isMainFrame) => {
    if (!isBrowserContents(wc)) return;
    event.preventDefault();
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      callback(false);
      return;
    }
    if (isLoopbackHost(parsed.hostname)) {
      callback(true);
      return;
    }
    // Classified first: an error nobody may accept stays refused whatever was accepted before.
    const reason = OVERRIDABLE_CERTIFICATE_ERRORS.get(error);
    if (!reason) {
      callback(false);
      return;
    }
    // A yes covers only the error it was given for, on that host and certificate.
    const key = `${parsed.host}|${certificate.fingerprint}|${error}`;
    if (trusted.get(key) === true) {
      callback(true);
      return;
    }
    // Only the load of a page someone sees asks; anything else nobody accepted stays blocked.
    if (!isMainFrame || isUnseen(wc)) {
      callback(false);
      return;
    }
    void askOnce(
      trusted,
      key,
      () => ask(certificatePrompt(parsed.host, reason, certificate)),
      true,
    ).then((isYes) => {
      if (isYes) unproven.add(parsed.host);
      callback(isYes);
    });
  };
}

/** App-wide certificate handling for browser pages; every other webContents keeps the default. */
export function installBrowserCertificatePolicy(
  app: Listenable,
  isBrowserContents: (wc: WebContents) => boolean,
  ask: AskUser = askUserNatively,
): void {
  app.on('certificate-error', certificateErrorHandler(isBrowserContents, ask));
  app.on(
    'select-client-certificate',
    (
      event: Electron.Event,
      wc: WebContents | null,
      _url: string,
      _list: Certificate[],
      callback: (certificate?: Certificate) => void,
    ) => {
      if (!wc || !isBrowserContents(wc)) return;
      // Never hand a page one of the person's client certificates.
      event.preventDefault();
      callback();
    },
  );
}
