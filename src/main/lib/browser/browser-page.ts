import {
  type BrowserWindow,
  type NativeImage,
  nativeImage,
  type Rectangle,
  type WebContents,
} from 'electron';
import log from 'electron-log';
import type {
  BrowserController,
  BrowserDownloadEntry,
  BrowserPageState,
  EmulationState,
  ViewRect,
} from '../../../shared/types/browser';
import { refitEmulation, syncEmulation } from './emulation';
import { takePicture } from './logins/pictures';
import { watchPageStatus } from './page-status';
import {
  historyToSave,
  readHistory,
  restoreHistory,
  type SavedTab,
  type TabHistory,
} from './saved-tabs';
import { usesSharedLocks } from './shared-locks';
import type {
  AgentLease,
  BrowserCdp,
  BrowserPage,
  BrowserPagePolicy,
  BrowserPageStatePatch,
  BrowserScreenshotOptions,
  BrowserTier,
} from './types';

export const FREEZE_AFTER_MS = 60_000;
export const DISCARD_AFTER_MS = 15 * 60_000;
const CRASH_WINDOW_MS = 30_000;
const MAX_CRASH_RESTORES = 3;
const THUMBNAIL_WIDTH = 480;
const THUMBNAIL_QUALITY = 70;
const NO_CONTROLLER: BrowserController = { kind: 'none' };
/** A page no slot has placed yet still lays out, so an agent can read and capture it. */
const UNPLACED_SIZE = { width: 1280, height: 800 };

/** The native view of one page; `attach`/`detach` add it to or remove it from a window. */
export type BrowserView = {
  readonly webContents: WebContents;
  setBounds(bounds: Rectangle): void;
  setVisible(visible: boolean): void;
  attach(host: BrowserWindow): void;
  detach(host: BrowserWindow): void;
};

export type BrowserPageDeps = {
  getHost: () => BrowserWindow | null;
  createView: (webPreferences: Electron.WebPreferences) => BrowserView;
  lease: AgentLease;
  cdpFor: (wc: WebContents) => BrowserCdp;
  policy: BrowserPagePolicy;
};

/** What a page reports back to its session and the registry. */
export type BrowserPageContext = {
  deps: BrowserPageDeps;
  chatId: string;
  partition: string;
  changed: () => void;
  attached: (host: BrowserWindow) => void;
  /** A discarded or crashed page came back to life, so the live cap may need trimming. */
  revived: (page: Page) => void;
  closed: (page: Page) => void;
  openPopup: (url: string, from: Page, byPerson: boolean) => void;
  downloaded: (entry: BrowserDownloadEntry) => void;
  /** The session's device emulation, which a page catches up on whenever it wakes. */
  emulation: () => EmulationState;
};

type Annotations = Required<BrowserPageStatePatch>;
type ScreenshotParams = {
  format: BrowserScreenshotOptions['format'];
  captureBeyondViewport: boolean;
  quality?: number;
  clip?: ViewRect & { scale: number };
};
type CdpLayoutMetrics = { cssContentSize: { width: number; height: number } };

const pageContents = new WeakSet<WebContents>();

/** True for the contents of an in-app browser page, for app-wide policy such as certificates. */
export function isBrowserPageContents(wc: WebContents): boolean {
  return pageContents.has(wc);
}

/** `Page.captureScreenshot` parameters; a full-page capture reaches past the viewport. */
function captureParams(opts: BrowserScreenshotOptions, clip?: ViewRect): ScreenshotParams {
  const params: ScreenshotParams = {
    format: opts.format,
    captureBeyondViewport: opts.fullPage === true,
  };
  if (opts.format === 'jpeg' && opts.quality !== undefined) params.quality = opts.quality;
  if (clip) params.clip = { ...clip, scale: 1 };
  return params;
}

/** One tab: a main-owned view hidden rather than destroyed, frozen after a minute hidden and
 * discarded after fifteen. Lifecycle steps run one at a time, so a show never races a freeze. */
export class Page implements BrowserPage {
  lastUsedAt = Date.now();
  /** Set while an LRU discard is queued, so the page no longer counts as live. */
  private discardQueued = false;
  private view: BrowserView | null = null;
  private frozen = false;
  private placement: Rectangle | null = null;
  private lastSize = UNPLACED_SIZE;
  private attachedHost: BrowserWindow | null = null;
  private history: TabHistory;
  private thumbnail: string | null = null;
  private crashTimes: number[] = [];
  private crashed = false;
  private disposed = false;
  private annotations: Annotations = {
    controller: NO_CONTROLLER,
    caption: null,
    errorCount: 0,
    loadError: null,
    favicon: null,
    externalLink: null,
  };
  private zoomFactor = 1;
  private stopStatus: (() => void) | null = null;
  private lifecycle: Promise<void> = Promise.resolve();
  private freezeTimer: ReturnType<typeof setTimeout> | null = null;
  private discardTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: BrowserPageContext,
    readonly id: string,
    readonly ownerSubChatId: string | null,
    /** Where a tab from before a restart was; it stays discarded until someone uses it. */
    saved?: TabHistory,
  ) {
    this.history = saved ?? { entries: [], index: -1 };
    if (saved) return;
    this.createView();
    this.scheduleTiers();
  }

  get tier(): BrowserTier {
    if (!this.view) return 'discarded';
    if (this.frozen) return 'frozen';
    return this.placement && this.attachedHost ? 'visible' : 'hidden';
  }

  get isLive(): boolean {
    return this.view !== null && !this.discardQueued;
  }

  get webContents(): WebContents {
    if (!this.view) throw new Error('This browser page is asleep; call wake() first');
    return this.view.webContents;
  }

  get cdp(): BrowserCdp {
    return this.ctx.deps.cdpFor(this.webContents);
  }

  isLeased(onlyAtWork = false): boolean {
    return this.view !== null && this.ctx.deps.lease.isHeld(this.view.webContents, onlyAtWork);
  }

  /** A hidden, unleased live page the LRU may discard. */
  canDiscard(onlyAtWork = false): boolean {
    return this.isLive && !this.placement && !this.isLeased(onlyAtWork);
  }

  wake({ blank = false } = {}): Promise<void> {
    this.lastUsedAt = Date.now();
    return this.enqueue(async () => {
      if (!this.view) await this.restore(blank);
      else if (this.frozen) await this.thaw();
      await syncEmulation(this, this.ctx.emulation()).catch(() => undefined);
    });
  }

  state(): BrowserPageState {
    const wc = this.view?.webContents;
    const { entries, index } = this.history;
    return {
      pageId: this.id,
      url: wc ? wc.getURL() : (entries[index]?.url ?? ''),
      title: wc ? wc.getTitle() : (entries[index]?.title ?? ''),
      loading: wc?.isLoading() ?? false,
      canGoBack: wc ? wc.navigationHistory.canGoBack() : index > 0,
      canGoForward: wc ? wc.navigationHistory.canGoForward() : index < entries.length - 1,
      crashed: this.crashed,
      errorCount: this.annotations.errorCount,
      ownerSubChatId: this.ownerSubChatId,
      controller: this.annotations.controller,
      caption: this.annotations.caption,
      loadError: this.annotations.loadError,
      zoomFactor: wc ? wc.getZoomFactor() : this.zoomFactor,
      externalLink: this.annotations.externalLink,
    };
  }

  /** The tab as it is kept across restarts; null when it shows no website. */
  saved(): SavedTab | null {
    if (this.view) this.history = readHistory(this.view.webContents, this.history);
    const history = historyToSave(this.history);
    return history && { id: this.id, ownerSubChatId: this.ownerSubChatId, ...history };
  }

  /** The site's icon as a data URL, for the session's icon map. */
  get favicon(): string | null {
    return this.annotations.favicon;
  }

  update(patch: BrowserPageStatePatch): void {
    this.annotations = { ...this.annotations, ...patch };
    this.ctx.changed();
  }

  async screenshot(opts: BrowserScreenshotOptions): Promise<NativeImage> {
    await this.wake();
    const clip = opts.clip ?? (opts.fullPage ? await this.fullPageClip() : undefined);
    const data = await takePicture(this.webContents, this.cdp, captureParams(opts, clip));
    return nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
  }

  async navigate(url: string, started?: () => void): Promise<void> {
    await this.wake();
    const loaded = this.webContents.loadURL(url);
    started?.();
    await loaded;
  }

  goBack(): void {
    this.whenAwake((wc) => wc.navigationHistory.goBack());
  }

  goForward(): void {
    this.whenAwake((wc) => wc.navigationHistory.goForward());
  }

  reload(): void {
    this.whenAwake((wc) => wc.reload());
  }

  stop(): void {
    this.view?.webContents.stop();
  }

  /** Places the page at `rect` (device-independent px of the host's content area). */
  show(rect: Rectangle): void {
    this.placement = rect;
    this.lastUsedAt = Date.now();
    this.clearTimers();
    this.applyPlacement();
    // Always queued: a freeze already under way finishes first, and this wake then thaws it.
    this.wakeInBackground();
    this.ctx.changed();
  }

  hide(): void {
    if (!this.placement) return;
    this.placement = null;
    this.view?.setVisible(false);
    this.scheduleTiers();
    this.ctx.changed();
  }

  /** The visible frame for the renderer's still; the thumbnail when the page is not on screen. */
  async still(): Promise<string | null> {
    if (!this.view || !this.placement || this.frozen) return this.thumbnail;
    try {
      const image = await this.view.webContents.capturePage();
      return image.isEmpty() ? this.thumbnail : image.toDataURL();
    } catch {
      return this.thumbnail;
    }
  }

  /** Queues a discard; the LRU calls this for pages past the live cap. */
  discard(): void {
    this.discardQueued = true;
    void this.enqueue(() => this.discardNow());
  }

  /** The host window closed: the view goes with it, so keep only what a later window can restore. */
  releaseHost(host: BrowserWindow): void {
    if (this.attachedHost !== host) return;
    this.attachedHost = null;
    this.placement = null;
    if (this.isLeased()) this.scheduleTiers();
    else this.discard();
  }

  dispose(): void {
    this.disposed = true;
    this.closeView();
  }

  private enqueue(step: () => Promise<void>): Promise<void> {
    const run = this.lifecycle.then(step);
    this.lifecycle = run.catch(() => undefined);
    return run;
  }

  private whenAwake(act: (wc: WebContents) => void): void {
    if (this.view && !this.frozen) act(this.view.webContents);
    else
      this.wake()
        .then(() => act(this.webContents))
        .catch((error) => log.warn('[browser] page action after wake failed', error));
  }

  private wakeInBackground(): void {
    this.wake().catch((error) => log.warn('[browser] page wake failed', error));
  }

  private async fullPageClip() {
    const metrics = await this.cdp.send<CdpLayoutMetrics>('Page.getLayoutMetrics');
    const { width, height } = metrics.cssContentSize;
    return { x: 0, y: 0, width, height };
  }

  private createView(): void {
    const { deps, partition } = this.ctx;
    const view = deps.createView(deps.policy.webPreferences(partition));
    view.setVisible(false);
    view.setBounds({ x: 0, y: 0, ...this.lastSize });
    const wc = view.webContents;
    pageContents.add(wc);
    deps.policy.install(wc, {
      chatId: this.ctx.chatId,
      openPage: (url, byPerson) => this.ctx.openPopup(url, this, byPerson),
      host: deps.getHost,
    });
    const recordAndPush = (): void => {
      this.history = readHistory(wc, this.history);
      this.ctx.changed();
    };
    wc.on('did-navigate', recordAndPush);
    wc.on('did-navigate-in-page', recordAndPush);
    const push = (): void => this.ctx.changed();
    wc.on('page-title-updated', push);
    wc.on('did-start-loading', push);
    wc.on('did-stop-loading', push);
    wc.on('render-process-gone', () => this.onCrash(wc));
    // window.close() closes the tab. Loading the address again could repeat a one-time sign-in.
    wc.on('destroyed', () => this.view === view && this.ctx.closed(this));
    this.stopStatus = watchPageStatus(wc, {
      update: (patch) => this.update(patch),
      downloaded: this.ctx.downloaded,
    });
    this.view = view;
    this.attachTo(deps.getHost());
  }

  private attachTo(host: BrowserWindow | null): void {
    const view = this.view;
    if (!view || !host || host.isDestroyed() || host === this.attachedHost) return;
    if (this.attachedHost && !this.attachedHost.isDestroyed()) view.detach(this.attachedHost);
    view.attach(host);
    this.attachedHost = host;
    this.ctx.attached(host);
  }

  private applyPlacement(): void {
    if (!this.view || !this.placement) return;
    this.attachTo(this.ctx.deps.getHost());
    if (!this.attachedHost) return;
    this.view.setBounds(this.placement);
    const { width, height } = this.placement;
    if (width !== this.lastSize.width)
      void refitEmulation(this.cdp, { width, height }).catch(() => undefined);
    this.lastSize = { width, height };
    this.view.setVisible(true);
  }

  private async restore(blank: boolean): Promise<void> {
    if (this.disposed) return;
    this.discardQueued = false;
    this.createView();
    this.crashed = false;
    this.ctx.revived(this);
    await restoreHistory(this.webContents, this.history, blank);
    this.applyPlacement();
    if (!this.placement) this.scheduleTiers();
    this.ctx.changed();
  }

  private async thaw(): Promise<void> {
    await this.cdp.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => undefined);
    this.frozen = false;
    this.ctx.changed();
  }

  private async freezeNow(): Promise<void> {
    if (this.frozen || !this.isIdle()) return;
    await this.captureThumbnail();
    // Meanwhile an agent may have claimed the page, or a slot shown it.
    if ((await usesSharedLocks(this.cdp)) || !this.isIdle()) return;
    const view = this.view;
    await this.cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    // A crash meanwhile closed this view; the one restored in its place is not frozen.
    this.frozen = this.view === view;
    // Claimed or shown while the freeze was sent: thawed at once, never left frozen in use.
    if (this.frozen && !this.isIdle()) await this.thaw();
    this.ctx.changed();
  }

  private async discardNow(): Promise<void> {
    if (this.isIdle() && !this.frozen) await this.captureThumbnail();
    // The page may have been shown, claimed or crashed during the capture.
    const view = this.isIdle() ? this.view : null;
    if (!view) {
      this.discardQueued = false;
      // Counted as gone when the discard was queued; a page that stays may push others out.
      this.ctx.revived(this);
      return;
    }
    this.history = readHistory(view.webContents, this.history);
    this.closeView();
    this.ctx.changed();
  }

  /** Awake, shown nowhere and held by no lease: only then may a page freeze or be discarded. */
  private isIdle(): boolean {
    return this.view !== null && !this.placement && !this.isLeased();
  }

  private async captureThumbnail(): Promise<void> {
    try {
      const image = await this.webContents.capturePage();
      if (image.isEmpty()) return;
      const jpeg = image.resize({ width: THUMBNAIL_WIDTH }).toJPEG(THUMBNAIL_QUALITY);
      this.thumbnail = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
    } catch {
      // A hidden page may have no frame to capture; keep the previous thumbnail.
    }
  }

  private onCrash(wc: WebContents): void {
    if (this.disposed || this.view?.webContents !== wc) return;
    const now = Date.now();
    this.crashTimes = [...this.crashTimes.filter((at) => now - at < CRASH_WINDOW_MS), now];
    this.history = readHistory(wc, this.history);
    this.closeView();
    if (this.crashTimes.length > MAX_CRASH_RESTORES) {
      this.crashed = true;
      this.ctx.changed();
      return;
    }
    this.wakeInBackground();
  }

  private closeView(): void {
    this.clearTimers();
    const view = this.view;
    if (!view) return;
    this.view = null;
    this.frozen = false;
    this.stopStatus?.();
    this.stopStatus = null;
    if (!view.webContents.isDestroyed()) this.zoomFactor = view.webContents.getZoomFactor();
    if (this.attachedHost && !this.attachedHost.isDestroyed()) view.detach(this.attachedHost);
    this.attachedHost = null;
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  private scheduleTiers(): void {
    this.clearTimers();
    if (!this.view || this.disposed) return;
    this.freezeTimer = setTimeout(() => this.onTierDue('freeze'), FREEZE_AFTER_MS);
    this.discardTimer = setTimeout(() => this.onTierDue('discard'), DISCARD_AFTER_MS);
  }

  private onTierDue(step: 'freeze' | 'discard'): void {
    const delay = step === 'freeze' ? FREEZE_AFTER_MS : DISCARD_AFTER_MS;
    if (this.isLeased()) {
      const timer = setTimeout(() => this.onTierDue(step), delay);
      if (step === 'freeze') this.freezeTimer = timer;
      else this.discardTimer = timer;
      return;
    }
    if (step === 'freeze') void this.enqueue(() => this.freezeNow()).catch(() => undefined);
    else this.discard();
  }

  private clearTimers(): void {
    if (this.freezeTimer) clearTimeout(this.freezeTimer);
    if (this.discardTimer) clearTimeout(this.discardTimer);
    this.freezeTimer = null;
    this.discardTimer = null;
  }
}
