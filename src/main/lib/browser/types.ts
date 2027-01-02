import type { BrowserWindow, NativeImage, WebContents, WebPreferences } from 'electron';
import type {
  BrowserController,
  BrowserDialogInfo,
  BrowserLoadError,
  BrowserPageState,
  BrowserState,
  EmulationState,
  ViewRect,
} from '../../../shared/types/browser';

// The contract between the host, driver, tools and router slices of the in-app browser.

export type BrowserTier = 'visible' | 'hidden' | 'frozen' | 'discarded';

/** One value of a CDP command's parameters or of an event's payload: the protocol's plain JSON. */
export type CdpValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly CdpValue[]
  | { readonly [key: string]: CdpValue };
export type CdpParams = { readonly [key: string]: CdpValue };

export type BrowserCdpListener = (method: string, params: CdpParams, sessionId?: string) => void;

/** The only `webContents.debugger` attachment for a page; screencast, emulation and input all go through it. */
export interface BrowserCdp {
  /** Default timeout 10 s. Rejects fast while a JavaScript dialog is open, except for dialog handling. */
  send<T>(method: string, params?: CdpParams, sessionId?: string, timeoutMs?: number): Promise<T>;
  /** Every CDP event, including those of out-of-process iframe sessions. Returns an unsubscribe. */
  on(fn: BrowserCdpListener): () => void;
  /** Grows when the main frame commits a new document; refs from an older generation are stale. */
  readonly navGen: number;
  readonly pendingDialog: BrowserDialogInfo | null;
  /** The open dialog, only while the page still shows that document and that document opened it. */
  dialogOf(document: { navGen: number; origin: string | null }): BrowserDialogInfo | null;
}

/**
 * Background throttling off while an agent drives a page. Counted per execution: the page is
 * released 15 s after its last call or when the last holding execution ends.
 */
export interface AgentLease {
  acquire(wc: WebContents, executionId: string): void;
  release(executionId: string): void;
  /** Also for 15 s after the last release, unless only an agent still at work counts. */
  isHeld(wc: WebContents, onlyAtWork?: boolean): boolean;
}

export type BrowserScreenshotOptions = {
  format: 'jpeg' | 'png';
  /** JPEG quality 0–100. */
  quality?: number;
  fullPage?: boolean;
  /** CSS pixels in page coordinates. */
  clip?: ViewRect;
  /** 'hide' removes the agent cursor, halo and caption for the capture. Default 'hide'. */
  overlay?: 'hide' | 'keep';
};

/** One tab of a chat's browser. Call `wake()` before using `webContents` or `cdp`: it thaws a
 * frozen page and restores a discarded one. A leased page is never frozen or discarded. */
export interface BrowserPage {
  readonly id: string;
  /** The sub-chat whose agent opened the page; null when the user opened it. */
  readonly ownerSubChatId: string | null;
  readonly webContents: WebContents;
  readonly cdp: BrowserCdp;
  readonly tier: BrowserTier;
  /** `blank` wakes a discarded page without loading where it was, for a caller about to load
   * another address; its way back is kept. */
  wake(opts?: { blank?: boolean }): Promise<void>;
  state(): BrowserPageState;
  /** Always CDP `Page.captureScreenshot`, so hidden and covered pages capture current pixels. */
  screenshot(opts: BrowserScreenshotOptions): Promise<NativeImage>;
  /** Loads an already-normalized and permission-checked URL; `started` runs once the load is issued. */
  navigate(url: string, started?: () => void): Promise<void>;
  goBack(): void;
  goForward(): void;
  /** Also brings a crashed page back. */
  reload(): void;
  stop(): void;
  /** Sets what the panel shows about the page's driver and issues, and pushes the new state. */
  update(patch: BrowserPageStatePatch): void;
}

export type BrowserPageStatePatch = Partial<{
  controller: BrowserController;
  caption: string | null;
  errorCount: number;
  loadError: BrowserLoadError | null;
  favicon: string | null;
  externalLink: string | null;
}>;

/** What the guest policy needs to know about the page it is applied to. */
export type BrowserGuestContext = {
  chatId: string;
  /** Opens a popup's URL as a new page of the same chat; `byPerson` when their click asked for it. */
  openPage: (url: string, byPerson: boolean) => void;
  host: () => BrowserWindow | null;
};

/** Hardening for every page: its webPreferences, and the session and guest policy for its contents. */
export type BrowserPagePolicy = {
  webPreferences: (partition: string) => WebPreferences;
  install: (wc: WebContents, ctx: BrowserGuestContext) => void;
};

export type OpenBrowserPageOptions = {
  url: string;
  ownerSubChatId: string | null;
  /** Make it the page the panel shows. */
  activate: boolean;
  /** Ends an agent's wait for room, once its turn is stopped. */
  signal?: AbortSignal;
};

/** `remember` false keeps the tab out of what the person can reopen. */
export type ClosePageOptions = { remember?: boolean };

/**
 * One chat's browser: up to 6 pages shared by its sub-chats and sub-agents. Sub-chats default to
 * their own page (`pageFor`), never the page the user is looking at.
 */
export interface BrowserSession {
  readonly chatId: string;
  readonly pages: readonly BrowserPage[];
  readonly activePageId: string | null;
  /** The page this sub-chat's agent opened most recently, or null before its first browser_open. */
  pageFor(subChatId: string): BrowserPage | null;
  /** Resolves once the page exists and its load has started. Rejects with a plain message when
   * the chat already has 6 pages or every live page stays leased; an agent waits a while for one. */
  openPage(opts: OpenBrowserPageOptions): Promise<BrowserPage>;
  /** For an address the person opens: shows the tab already on it, else opens one, closing their
   * longest unused tab at the limit. Never one in use or typed in. */
  openForPerson(url: string): Promise<BrowserPage>;
  closePage(pageId: string, opts?: ClosePageOptions): void;
  /** Opens the tab closed last, with its way back, and shows it; null when none is remembered. */
  reopenPage(): Promise<BrowserPage | null>;
  selectPage(pageId: string): void;
  /**
   * Places the active page at `bounds` (CSS px, scaled by the host `zoom`), or hides it for null.
   * A hide whose `epoch` is older than the latest show is ignored.
   */
  present(bounds: ViewRect | null, zoom: number, epoch: number): void;
  /** A still of the active page as a data URL; the renderer shows it, then sends a hide. Null when
   * a newer show superseded `epoch` or nothing could be captured. */
  freeze(epoch: number): Promise<string | null>;
  /** Records emulation the emulation module has applied, so `state()` reports it. */
  setEmulation(next: EmulationState): void;
  state(): BrowserState;
  onState(fn: (state: BrowserState) => void): () => void;
}

/** Every chat's browser, created on first use, or with its saved tabs asleep after a restart.
 * Tiers: frozen after 60 s hidden, discarded after 15 min or past 6 live pages; leased pages exempt. */
export interface BrowserRegistry {
  ensureSession(chatId: string): Promise<BrowserSession>;
  getSession(chatId: string): BrowserSession | null;
  /** Closes every page of the chat and forgets its saved tabs; called on chat delete. */
  disposeSession(chatId: string): void;
  /** Emits the current state at once (empty pages when no session exists), then every change. */
  onState(chatId: string, fn: (state: BrowserState) => void): () => void;
  /** Pages with a live renderer process, across all chats. */
  readonly liveCount: number;
}
