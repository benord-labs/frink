import type { BrowserWindow } from 'electron';
import log from 'electron-log';
import { appOfLinksKey } from '../../../shared/types/apps';
import type { BrowserState } from '../../../shared/types/browser';
import type { BrowserPageDeps, Page } from './browser-page';
import { Session } from './browser-session';
import { mayHoldTyping } from './control';
import { BROWSER_PARTITION } from './profile';
import type { SavedTabs, SavedTabsStore } from './saved-tabs';
import type { BrowserRegistry } from './types';

export const MAX_LIVE_PAGES = 6;

export type BrowserRegistryDeps = BrowserPageDeps & {
  /** Where the pages of a chat or an added app keep their data; rejects once it is gone. */
  partitionFor: (chatId: string) => Promise<string>;
  tabs: SavedTabsStore;
};

type StateListener = (state: BrowserState) => void;

const typedIn = (page: Page): number => Number(mayHoldTyping(page.webContents));

function emptyState(chatId: string): BrowserState {
  return { chatId, pages: [], activePageId: null, emulation: {} };
}

/** Every chat's browser. Owns the app-wide live-page cap (LRU discard) and the host window hooks. */
export class Registry implements BrowserRegistry {
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Map<string, Promise<Session>>();
  private readonly listeners = new Map<string, Set<StateListener>>();
  /** Each chat's tabs as last read or written, so a chat without any is looked up only once. */
  private readonly savedTabs = new Map<string, string>();
  private readonly observedHosts = new WeakSet<BrowserWindow>();

  constructor(private readonly deps: BrowserRegistryDeps) {}

  get liveCount(): number {
    return this.livePages().length;
  }

  ensureSession(chatId: string): Promise<Session> {
    const existing = this.getSession(chatId);
    if (existing) return Promise.resolve(existing);
    const inFlight = this.pending.get(chatId);
    if (inFlight) return inFlight;
    const created = this.createSession(chatId).finally(() => this.pending.delete(chatId));
    this.pending.set(chatId, created);
    return created;
  }

  getSession(chatId: string): Session | null {
    return this.sessions.get(chatId) ?? this.restoreSession(chatId);
  }

  disposeSession(chatId: string): void {
    this.saveTabs(chatId, null);
    const session = this.sessions.get(chatId);
    if (!session) {
      // A session still being created is disposed once it exists.
      void this.pending.get(chatId)?.then(
        () => this.disposeSession(chatId),
        () => undefined,
      );
      return;
    }
    this.sessions.delete(chatId);
    session.dispose();
    this.publish(chatId, emptyState(chatId));
  }

  onState(chatId: string, fn: StateListener): () => void {
    const unsubscribe = this.subscribe(chatId, fn);
    fn(this.getSession(chatId)?.state() ?? emptyState(chatId));
    return unsubscribe;
  }

  /** Hides every page; the host renderer is reloading and will present its slots again. */
  hideAll(): void {
    for (const session of this.sessions.values()) session.hide();
  }

  private async createSession(chatId: string): Promise<Session> {
    const partition = await this.deps.partitionFor(chatId);
    return this.sessions.get(chatId) ?? this.addSession(chatId, partition, null);
  }

  /** The chat's browser from before a restart, its tabs asleep until used; null when it had none. */
  private restoreSession(chatId: string): Session | null {
    if (this.savedTabs.has(chatId)) return null;
    const saved = this.deps.tabs.read(chatId);
    this.savedTabs.set(chatId, JSON.stringify(saved));
    return saved && this.addSession(chatId, BROWSER_PARTITION, saved);
  }

  private saveTabs(chatId: string, saved: SavedTabs | null): void {
    const next = JSON.stringify(saved);
    if (this.savedTabs.get(chatId) === next) return;
    try {
      this.deps.tabs.write(chatId, saved);
      this.savedTabs.set(chatId, next);
    } catch (error) {
      log.warn('[browser] tabs not saved', error);
    }
  }

  private addSession(chatId: string, partition: string, saved: SavedTabs | null): Session {
    const session = new Session({
      deps: this.deps,
      chatId,
      partition,
      saved,
      reserveLivePage: (leaving) => this.reserveLivePage(leaving),
      revived: (page) => this.trimLivePages(page),
      attached: (host) => this.observeHost(host),
      publish: (state) => this.publish(chatId, state),
      save: (tabs) => {
        // An added app always opens at its own start page, without the sites it linked to.
        const isChat = partition === BROWSER_PARTITION && appOfLinksKey(chatId) === null;
        if (isChat) this.saveTabs(chatId, tabs);
      },
      subscribe: (fn) => this.subscribe(chatId, fn),
    });
    this.sessions.set(chatId, session);
    return session;
  }

  private subscribe(chatId: string, fn: StateListener): () => void {
    let set = this.listeners.get(chatId);
    if (!set) {
      set = new Set();
      this.listeners.set(chatId, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0 && this.listeners.get(chatId) === set) this.listeners.delete(chatId);
    };
  }

  private publish(chatId: string, state: BrowserState): void {
    for (const fn of this.listeners.get(chatId) ?? []) {
      try {
        fn(state);
      } catch (error) {
        log.warn('[browser] state listener failed', error);
      }
    }
  }

  private livePages(): Page[] {
    return [...this.sessions.values()].flatMap((session) => session.pages.filter((p) => p.isLive));
  }

  /** Least recently used first, those typed in last: the pages the cap may discard, never shown or
   * leased ones. */
  private discardCandidates(keep?: Page): Page[] {
    return this.livePages()
      .filter((page: Page) => page !== keep && page.canDiscard())
      .sort((a, b) => typedIn(a) - typedIn(b) || a.lastUsedAt - b.lastUsedAt);
  }

  /** `leaving` is about to be closed for the new page, so its place counts as free. */
  private reserveLivePage(leaving: Page | null): boolean {
    const excess = this.liveCount + (leaving?.isLive ? 0 : 1) - MAX_LIVE_PAGES;
    if (excess <= 0) return true;
    const candidates = this.discardCandidates(leaving ?? undefined);
    if (candidates.length < excess) return false;
    for (const page of candidates.slice(0, excess)) page.discard();
    return true;
  }

  /** A revived page may push the app past the cap; it is kept even when nothing else can go. */
  private trimLivePages(revived: Page): void {
    const excess = this.liveCount - MAX_LIVE_PAGES;
    if (excess <= 0) return;
    for (const page of this.discardCandidates(revived).slice(0, excess)) page.discard();
  }

  private observeHost(host: BrowserWindow): void {
    if (this.observedHosts.has(host)) return;
    this.observedHosts.add(host);
    host.once('closed', () => {
      for (const session of this.sessions.values()) session.releaseHost(host);
    });
    host.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.hideAll();
    });
    host.webContents.on('render-process-gone', () => this.hideAll());
  }
}
