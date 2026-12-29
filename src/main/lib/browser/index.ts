import {
  type App,
  type BrowserWindow,
  type Session,
  type WebContents,
  WebContentsView,
} from 'electron';
import log from 'electron-log';
import { LAUNCH_FLAGS } from '../../../shared/launch-flags';
import { UNSAFE_REDIRECT } from '../../../shared/lib/browser/load-error';
import { appForBrowserKey } from '../apps/installed';
import { installBotNavigation } from '../bot/scope';
import { getDatabase } from '../db';
import { getChatById } from '../db/repos/chats';
import { installAppNavigation } from './app-navigation';
import { installGuestInput, registerBrowserIpcHandlers } from './browser-ipc';
import { type BrowserView, isBrowserPageContents } from './browser-page';
import { type BrowserRegistryDeps, Registry } from './browser-registry';
import { isHumanInput, onGuestInput } from './control';
import { agentLease, BrowserCdp } from './driver';
import { reportExternalLink } from './page-status';
import { appPartition, BROWSER_PARTITION, keepSignedIn } from './profile';
import { BROWSER_SAFETY, installBrowserCertificatePolicy, isUnseen } from './safety';
import { savedTabsStore } from './saved-tabs';
import type { BrowserGuestContext, BrowserPage, BrowserRegistry } from './types';
import { type PageRead, type PageRequest, readUnseenPage } from './unseen';
import { noteDownload, watchErrorBadge } from './watch';

export type * from './types';
export type { PageRead, PageRequest } from './unseen';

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

const partitionFor: BrowserRegistryDeps['partitionFor'] = async (chatId) => {
  const app = appForBrowserKey(chatId);
  if (app) return appPartition(app.id, app.origin);
  const chat = await getChatById(browserDeps.getDatabase(), chatId);
  if (!chat) throw new Error('This chat no longer exists, so its browser cannot open.');
  return BROWSER_PARTITION;
};

let getHost: () => BrowserWindow | null = () => null;
let registry: BrowserRegistry | null = null;
/** The profiles of the pages opened since launch: the one chats share, and each added app's. */
const profiles = new Set<Session>();
// Every chat shares one session, so downloads are routed by the page that started them.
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

/** The policy of a profile, installed once by whichever page is the first to use it. */
function installProfile(profile: Session): void {
  profiles.add(profile);
  BROWSER_SAFETY.installSessionPolicy(profile, {
    onDownload: (downloadingId) => {
      const chatId = chatByContentsId.get(downloadingId);
      return chatId ? (download) => noteDownload(chatId, download) : null;
    },
  });
}

/** Sandboxed preferences, the session and guest policies, then the badge and shortcut hooks. */
function installPage(wc: WebContents, ctx: BrowserGuestContext): void {
  const contentsId = wc.id;
  chatByContentsId.set(contentsId, ctx.chatId);
  wc.once('destroyed', () => chatByContentsId.delete(contentsId));
  installProfile(wc.session);
  installGuestInput(wc, ctx.chatId, ctx.host);
  wc.on('input-event', (_event, input) => {
    const page = isHumanInput(input) && livePage(wc, ctx.chatId);
    if (page) onGuestInput(page, input);
  });
  const onExternalLink = (url: string): void => {
    const page = livePage(wc, ctx.chatId);
    if (page) reportExternalLink(page, url);
  };
  const nothingToShow = (url: string): void => {
    const loadError = { code: UNSAFE_REDIRECT, description: new URL(url).host, url };
    livePage(wc, ctx.chatId)?.update({ loadError });
  };
  const app = appForBrowserKey(ctx.chatId);
  const bot = installBotNavigation(wc, ctx.chatId);
  BROWSER_SAFETY.installGuestPolicy(wc, {
    openPage: app
      ? installAppNavigation(wc, app.origin, { link: onExternalLink, nothingToShow })
      : (url) => {
          if (bot.mayOpen(url)) ctx.openPage(url);
        },
    mayOpenWindow: bot.mayOpenWindow,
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
    partitionFor,
    tabs: savedTabsStore(() => browserDeps.getDatabase()),
  });
  return registry;
}

/** Runs a script on a page of its own that nobody sees, signed in as the owner is in every chat. It
 * is no chat's page, so it takes no place from theirs. */
export function readPage(request: PageRequest): Promise<PageRead> {
  return readUnseenPage(request, {
    createView: (preferences) =>
      browserDeps.createView({
        ...BROWSER_SAFETY.webPreferences,
        ...preferences,
        partition: BROWSER_PARTITION,
      }),
    install: (wc) => {
      installProfile(wc.session);
      BROWSER_SAFETY.installGuestPolicy(wc, {
        openPage: () => undefined,
        mayOpenWindow: () => false,
        host: () => null,
      });
    },
  });
}

/** Registers the raw present/freeze IPC and shortcut forwarding for the main window. */
export function registerBrowserIpc(host: () => BrowserWindow | null): void {
  getHost = host;
  registerBrowserIpcHandlers(host, getBrowserRegistry);
}

/** Closes a deleted chat's browser pages and forgets its saved tabs. */
export function disposeChatBrowser(chatId: string): void {
  getBrowserRegistry().disposeSession(chatId);
}

/** Frink is quitting: sites signed in to during this run stay signed in on the next one. */
export async function keepBrowserSignedIn(): Promise<void> {
  const kept = await Promise.allSettled([...profiles].map(keepSignedIn));
  for (const result of kept) {
    if (result.status === 'rejected') log.warn('[browser] sign-ins not kept', result.reason);
  }
}

/** App-level guest policy: certificate errors and client certificates for browser pages. */
export function installBrowserAppPolicy(app: App): void {
  if (!LAUNCH_FLAGS.inAppBrowser) return;
  installBrowserCertificatePolicy(app, (wc) => isBrowserPageContents(wc) || isUnseen(wc));
}
