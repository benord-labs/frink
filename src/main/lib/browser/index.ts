import { type App, type BrowserWindow, type WebContents, WebContentsView } from 'electron';
import { LAUNCH_FLAGS } from '../../../shared/launch-flags';
import { UNSAFE_REDIRECT } from '../../../shared/lib/browser/load-error';
import { appForBrowserKey } from '../apps/installed';
import { getDatabase } from '../db';
import { getChatById } from '../db/repos/chats';
import { installAppNavigation } from './app-navigation';
import { installGuestInput, registerBrowserIpcHandlers } from './browser-ipc';
import { type BrowserView, isBrowserPageContents } from './browser-page';
import { type BrowserRegistryDeps, Registry } from './browser-registry';
import { agentLease, BrowserCdp } from './driver';
import { reportExternalLink } from './page-status';
import { appPartition, browserPartition } from './partition';
import { BROWSER_SAFETY, installBrowserCertificatePolicy } from './safety';
import type { BrowserGuestContext, BrowserPage, BrowserRegistry } from './types';
import { noteDownload, watchErrorBadge } from './watch';

export type * from './types';

function createView(webPreferences: Electron.WebPreferences): BrowserView {
  const view = new WebContentsView({ webPreferences });
  return {
    webContents: view.webContents,
    setBounds: (bounds) => view.setBounds(bounds),
    setVisible: (visible) => view.setVisible(visible),
    attach: (host) => host.contentView.addChildView(view),
    detach: (host) => host.contentView.removeChildView(view),
  };
}

/** What chat browsers are built from. Injection seam for tests; production keeps the defaults. */
export const browserDeps = { createView, getDatabase };

const profileFor: BrowserRegistryDeps['profileFor'] = async (chatId) => {
  const app = appForBrowserKey(chatId);
  if (app) return { projectId: null, partition: appPartition(app.id, app.origin) };
  const chat = await getChatById(browserDeps.getDatabase(), chatId);
  if (!chat) throw new Error('This chat no longer exists, so its browser cannot open.');
  const projectId = chat.projectId ?? null;
  return { projectId, partition: browserPartition(projectId, chatId) };
};

let getHost: () => BrowserWindow | null = () => null;
let registry: BrowserRegistry | null = null;
// A project's chats share one session, so downloads are routed by the page that started them.
const chatByContentsId = new Map<number, string>();

function livePage(wc: WebContents, chatId: string): BrowserPage | undefined {
  return registry
    ?.getSession(chatId)
    ?.pages.find((candidate) => candidate.tier !== 'discarded' && candidate.webContents === wc);
}

/** Keeps the page's error badge current from its first load, not only once an agent drives it. */
function watchPageErrors(wc: WebContents, ctx: BrowserGuestContext): void {
  wc.once('did-navigate', () => {
    const cdp = BrowserCdp.for(wc);
    cdp.ready().catch(() => undefined);
    watchErrorBadge(cdp.log, (errorCount) => livePage(wc, ctx.chatId)?.update({ errorCount }));
  });
}

/** Sandboxed preferences, the session and guest policies, then the badge and shortcut hooks. */
function installPage(wc: WebContents, ctx: BrowserGuestContext): void {
  const contentsId = wc.id;
  chatByContentsId.set(contentsId, ctx.chatId);
  wc.once('destroyed', () => chatByContentsId.delete(contentsId));
  BROWSER_SAFETY.installSessionPolicy(wc.session, {
    profileId: ctx.projectId ?? ctx.chatId,
    onDownload: (downloadingId) => {
      const chatId = chatByContentsId.get(downloadingId);
      return chatId ? (download) => noteDownload(chatId, download) : null;
    },
  });
  installGuestInput(wc, ctx.chatId, ctx.host);
  const onExternalLink = (url: string): void => {
    const page = livePage(wc, ctx.chatId);
    if (page) reportExternalLink(page, url);
  };
  const nothingToShow = (url: string): void => {
    const loadError = { code: UNSAFE_REDIRECT, description: new URL(url).host, url };
    livePage(wc, ctx.chatId)?.update({ loadError });
  };
  const app = appForBrowserKey(ctx.chatId);
  BROWSER_SAFETY.installGuestPolicy(wc, {
    openPage: app
      ? installAppNavigation(wc, app.origin, { link: onExternalLink, nothingToShow })
      : ctx.openPage,
    onExternalLink,
    host: ctx.host,
  });
  watchPageErrors(wc, ctx);
}

/** The app-wide registry of chat browsers; sessions and pages are created on first use. */
export function getBrowserRegistry(): BrowserRegistry {
  registry ??= new Registry({
    getHost: () => getHost(),
    createView: (webPreferences) => browserDeps.createView(webPreferences),
    lease: agentLease,
    cdpFor: (wc) => BrowserCdp.for(wc),
    policy: {
      webPreferences: (partition) => ({ ...BROWSER_SAFETY.webPreferences, partition }),
      install: installPage,
    },
    profileFor,
  });
  return registry;
}

/** Registers the raw present/freeze IPC and shortcut forwarding for the main window. */
export function registerBrowserIpc(host: () => BrowserWindow | null): void {
  getHost = host;
  registerBrowserIpcHandlers(host, getBrowserRegistry);
}

/** Closes a deleted chat's browser pages. */
export function disposeChatBrowser(chatId: string): void {
  registry?.disposeSession(chatId);
}

/** App-level guest policy: certificate errors and client certificates for browser pages. */
export function installBrowserAppPolicy(app: App): void {
  if (!LAUNCH_FLAGS.inAppBrowser) return;
  installBrowserCertificatePolicy(app, isBrowserPageContents);
}
