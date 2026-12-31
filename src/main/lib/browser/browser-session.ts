import { randomUUID } from 'node:crypto';
import type { BrowserWindow, Rectangle } from 'electron';
import log from 'electron-log';
import type {
  BrowserDownloadEntry,
  BrowserState,
  EmulationState,
  ViewRect,
} from '../../../shared/types/browser';
import { scaleViewBounds } from '../../windows/native-view';
import { type BrowserPageContext, type BrowserPageDeps, Page } from './browser-page';
import { forgetPage } from './control';
import { LEASE_GRACE_MS } from './driver/agent-lease';
import type { SavedTabs } from './saved-tabs';
import type { BrowserSession, OpenBrowserPageOptions } from './types';

const MAX_PAGES_PER_SESSION = 6;
const STATE_COALESCE_MS = 32;
const DOWNLOADS_KEPT = 5;

/** How long an agent waits for a live page to come free. A page stays held for the grace after its
 * turn, so a shorter wait would miss the one that was just let go. */
export const ROOM_WAIT_MS = LEASE_GRACE_MS + 5_000;
const ROOM_POLL_MS = 250;

export const TOO_MANY_TABS_MESSAGE =
  'This chat already has 6 browser tabs open. Close one, then try again.';

export const BROWSERS_BUSY_MESSAGE =
  'Too many browsers are busy right now. Close a browser tab or wait for an agent to finish, then try again.';

/** The registry's side of a session: the live-page cap, host tracking and state fan-out. */
export type BrowserSessionContext = {
  deps: BrowserPageDeps;
  chatId: string;
  partition: string;
  saved: SavedTabs | null;
  /** Makes room for one more live page; false when no page can be discarded for it. */
  reserveLivePage: () => boolean;
  revived: (page: Page) => void;
  attached: (host: BrowserWindow) => void;
  publish: (state: BrowserState) => void;
  /** Keeps the chat's tabs for the next launch; null when none shows a website. */
  save: (tabs: SavedTabs | null) => void;
  subscribe: (fn: (state: BrowserState) => void) => () => void;
};

export class Session implements BrowserSession {
  readonly chatId: string;
  private readonly pageList: Page[] = [];
  private activeId: string | null = null;
  private placement: Rectangle | null = null;
  private showEpoch = -1;
  private emulation: EmulationState = {};
  private downloads: BrowserDownloadEntry[] = [];
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private readonly ctx: BrowserSessionContext) {
    this.chatId = ctx.chatId;
    for (const { id, ownerSubChatId, entries, index } of ctx.saved?.tabs ?? []) {
      this.pageList.push(new Page(this.pageContext(), id, ownerSubChatId, { entries, index }));
    }
    this.activeId = ctx.saved?.activePageId ?? null;
  }

  get pages(): readonly Page[] {
    return this.pageList;
  }

  get activePageId(): string | null {
    return this.activeId;
  }

  pageFor(subChatId: string): Page | null {
    for (let i = this.pageList.length - 1; i >= 0; i--) {
      if (this.pageList[i].ownerSubChatId === subChatId) return this.pageList[i];
    }
    return null;
  }

  async openPage(opts: OpenBrowserPageOptions): Promise<Page> {
    const giveUpAt = Date.now() + (opts.ownerSubChatId ? ROOM_WAIT_MS : 0);
    let room = this.roomForPage();
    while (!room) {
      if (Date.now() >= giveUpAt) throw new Error(BROWSERS_BUSY_MESSAGE);
      await new Promise((resolve) => setTimeout(resolve, ROOM_POLL_MS));
      opts.signal?.throwIfAborted();
      room = this.roomForPage();
    }
    const { stale } = room;
    if (stale) this.closePage(stale.id);
    const page = new Page(this.pageContext(), randomUUID(), opts.ownerSubChatId);
    this.pageList.push(page);
    if (opts.activate || this.activeId === null) this.selectPage(page.id);
    // A new page is already blank; loading about:blank anyway can cancel the caller's own first load.
    if (opts.url !== 'about:blank') {
      page.navigate(opts.url).catch((error) => log.info('[browser] first load ended early', error));
    }
    this.scheduleEmit();
    return page;
  }

  closePage(pageId: string): void {
    const index = this.pageList.findIndex((page) => page.id === pageId);
    if (index < 0) return;
    const [page] = this.pageList.splice(index, 1);
    page.dispose();
    forgetPage(page);
    if (this.activeId === pageId) {
      const next = this.pageList[index] ?? this.pageList[index - 1] ?? null;
      this.activeId = next?.id ?? null;
      if (next && this.placement) next.show(this.placement);
    }
    this.scheduleEmit();
  }

  selectPage(pageId: string): void {
    const page = this.pageList.find((candidate) => candidate.id === pageId);
    if (!page) throw new Error('That browser tab is already closed.');
    if (this.activeId === pageId) return;
    this.activePage()?.hide();
    this.activeId = pageId;
    if (this.placement) page.show(this.placement);
    this.scheduleEmit();
  }

  present(bounds: ViewRect | null, zoom: number, epoch: number): void {
    if (bounds === null) {
      if (epoch < this.showEpoch) return;
      this.placement = null;
      this.activePage()?.hide();
      return;
    }
    const host = this.ctx.deps.getHost();
    if (!host || host.isDestroyed()) return;
    this.showEpoch = Math.max(this.showEpoch, epoch);
    this.placement = scaleViewBounds(bounds, zoom, host.getContentBounds());
    this.activePage()?.show(this.placement);
  }

  async freeze(epoch: number): Promise<string | null> {
    if (epoch < this.showEpoch) return null;
    const still = (await this.activePage()?.still()) ?? null;
    // A slot that showed the page during the capture has superseded this one.
    return epoch < this.showEpoch ? null : still;
  }

  setEmulation(next: EmulationState): void {
    this.emulation = next;
    this.scheduleEmit();
  }

  state(): BrowserState {
    return {
      chatId: this.chatId,
      pages: this.pageList.map((page) => page.state()),
      activePageId: this.activeId,
      emulation: this.emulation,
      downloads: this.downloads,
      favicons: Object.fromEntries(
        this.pageList.flatMap((page) => (page.favicon ? [[page.id, page.favicon]] : [])),
      ),
    };
  }

  onState(fn: (state: BrowserState) => void): () => void {
    return this.ctx.subscribe(fn);
  }

  /** The renderer that placed the page is gone or reloading; it presents again once it mounts. */
  hide(): void {
    this.placement = null;
    this.activePage()?.hide();
  }

  releaseHost(host: BrowserWindow): void {
    this.placement = null;
    for (const page of this.pageList) page.releaseHost(host);
  }

  dispose(): void {
    this.disposed = true;
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    for (const page of this.pageList.splice(0)) {
      page.dispose();
      forgetPage(page);
    }
    this.activeId = null;
  }

  private pageContext(): BrowserPageContext {
    return {
      deps: this.ctx.deps,
      chatId: this.chatId,
      partition: this.ctx.partition,
      changed: () => this.scheduleEmit(),
      attached: this.ctx.attached,
      revived: this.ctx.revived,
      closed: ({ id }) => this.closePage(id),
      openPopup: (url) => this.openPopup(url),
      downloaded: (entry) => {
        this.downloads = [...this.downloads, entry].slice(-DOWNLOADS_KEPT);
        this.scheduleEmit();
      },
      emulation: () => this.emulation,
    };
  }

  /** Room for one more page, and the tab that has to go for it; null while every live page is busy. */
  private roomForPage(): { stale: Page | null } | null {
    // A page a site opens while the chat's browser is closing would outlive it.
    if (this.disposed) throw new Error("This chat's browser was closed.");
    const stale = this.pageList.length >= MAX_PAGES_PER_SESSION ? this.staleAgentPage() : null;
    return this.ctx.reserveLivePage() ? { stale } : null;
  }

  /** What can make room at the tab limit: the tab an agent opened that has gone unused longest. */
  private staleAgentPage(): Page {
    const [stale] = this.pageList
      .filter(
        (page) => page.tier === 'discarded' && page.ownerSubChatId && page.id !== this.activeId,
      )
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    if (!stale) throw new Error(TOO_MANY_TABS_MESSAGE);
    return stale;
  }

  private savedTabs(): SavedTabs | null {
    const tabs = this.pageList.flatMap((page) => page.saved() ?? []);
    if (tabs.length === 0) return null;
    const active = tabs.find((tab) => tab.id === this.activeId) ?? tabs[0];
    return { tabs, activePageId: active.id };
  }

  private activePage(): Page | null {
    return this.pageList.find((page) => page.id === this.activeId) ?? null;
  }

  /** A page a site opened is the user's: it never becomes an agent's default page unasked. */
  private openPopup(url: string): void {
    this.openPage({ url, ownerSubChatId: null, activate: true }).catch((error) =>
      log.info('[browser] popup not opened', error),
    );
  }

  private scheduleEmit(): void {
    if (this.emitTimer || this.disposed) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.ctx.publish(this.state());
      this.ctx.save(this.savedTabs());
    }, STATE_COALESCE_MS);
  }
}
