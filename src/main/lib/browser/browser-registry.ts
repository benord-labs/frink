import type { BrowserWindow } from 'electron';
import log from 'electron-log';
import type { BrowserState } from '../../../shared/types/browser';
import type { BrowserPageDeps, Page } from './browser-page';
import { Session } from './browser-session';
import { browserPartition } from './partition';
import type { BrowserRegistry } from './types';

export const MAX_LIVE_PAGES = 6;

export const BROWSERS_BUSY_MESSAGE =
  'Too many browsers are busy right now. Close a browser tab or wait for an agent to finish, then try again.';

export type BrowserRegistryDeps = BrowserPageDeps & {
  /** The chat's project, read from its row; rejects when the chat does not exist. */
  projectIdFor: (chatId: string) => Promise<string | null>;
};

type StateListener = (state: BrowserState) => void;

function emptyState(chatId: string): BrowserState {
  return { chatId, pages: [], activePageId: null, emulation: {} };
}

/** Every chat's browser. Owns the app-wide live-page cap (LRU discard) and the host window hooks. */
export class Registry implements BrowserRegistry {
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Map<string, Promise<Session>>();
  private readonly listeners = new Map<string, Set<StateListener>>();
  private readonly observedHosts = new WeakSet<BrowserWindow>();

  constructor(private readonly deps: BrowserRegistryDeps) {}

  get liveCount(): number {
    return this.livePages().length;
  }

  ensureSession(chatId: string): Promise<Session> {
    const existing = this.sessions.get(chatId);
    if (existing) return Promise.resolve(existing);
    const inFlight = this.pending.get(chatId);
    if (inFlight) return inFlight;
    const created = this.createSession(chatId).finally(() => this.pending.delete(chatId));
    this.pending.set(chatId, created);
    return created;
  }

  getSession(chatId: string): Session | null {
    return this.sessions.get(chatId) ?? null;
  }

  disposeSession(chatId: string): void {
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
    fn(this.sessions.get(chatId)?.state() ?? emptyState(chatId));
    return unsubscribe;
  }

  /** Hides every page; the host renderer is reloading and will present its slots again. */
  hideAll(): void {
    for (const session of this.sessions.values()) session.hide();
  }

  private async createSession(chatId: string): Promise<Session> {
    const projectId = await this.deps.projectIdFor(chatId);
    const partition = browserPartition(projectId, chatId);
    const raced = this.sessions.get(chatId);
    if (raced) return raced;
    const session = new Session({
      deps: this.deps,
      chatId,
      projectId,
      partition,
      reserveLivePage: () => this.reserveLivePage(),
      revived: (page) => this.trimLivePages(page),
      attached: (host) => this.observeHost(host),
      publish: (state) => this.publish(chatId, state),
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

  /** Least recently used first: the pages the cap may discard, never shown or leased ones. */
  private discardCandidates(keep?: Page): Page[] {
    return this.livePages()
      .filter((page: Page) => page !== keep && page.canDiscard())
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  }

  private reserveLivePage(): void {
    const excess = this.liveCount + 1 - MAX_LIVE_PAGES;
    if (excess <= 0) return;
    const candidates = this.discardCandidates();
    if (candidates.length < excess) throw new Error(BROWSERS_BUSY_MESSAGE);
    for (const page of candidates.slice(0, excess)) page.discard();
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
