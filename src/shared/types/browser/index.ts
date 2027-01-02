import type { EditProperty } from '../../lib/browser/edit-properties';
import type { BrowserViewportPresetId } from '../../lib/browser/viewport-presets';
import type { PageIssues } from '../chat-artifacts';

/** CSS pixels relative to the host window's content area. */
export type ViewRect = { x: number; y: number; width: number; height: number };

/** Who drives a page. `subChatId` names the agent's sub-chat when `kind` is 'agent'. */
export type BrowserController = { kind: 'agent' | 'human' | 'none'; subChatId?: string };

export type BrowserPageState = {
  pageId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  crashed: boolean;
  /** Unread console errors and failed requests, for the panel badge. */
  errorCount: number;
  /** The sub-chat whose agent opened this page; null when the user opened it. */
  ownerSubChatId: string | null;
  controller: BrowserController;
  /** What the agent is doing right now, e.g. 'Clicking "Save"'. */
  caption: string | null;
  /** The last main-frame load that failed; cleared by the next successful navigation. */
  loadError?: BrowserLoadError | null;
  /** Page zoom from 0.5 to 3; 1 is 100%. */
  zoomFactor?: number;
  /** A link the page wanted another app to open (e.g. mailto:), waiting for the user to decide. */
  externalLink?: string | null;
};

/** Chromium's net error, e.g. code -102 with description 'ERR_CONNECTION_REFUSED'. */
export type BrowserLoadError = { code: number; description: string; url: string };

/** A file a page in this chat downloaded; `at` is when it finished, in ms since the epoch. */
export type BrowserDownloadEntry = {
  id: string;
  name: string;
  path: string;
  status: 'done' | 'failed';
  at: number;
};

/** Where a search of a page is: match `current` of `total`. */
export type BrowserFindResult = { current: number; total: number };

export type BrowserZoomStep = 'in' | 'out' | 'reset';
/** Page zoom moves in steps of 0.1 between these factors. */
export const BROWSER_ZOOM_LIMITS = { min: 0.5, max: 3 } as const;

export type BrowserColorScheme = 'light' | 'dark';
export type BrowserNetworkProfile = 'offline' | 'slow-3g' | 'fast-3g';
export type BrowserCustomViewport = { width: number; height: number; mobile: boolean };

/** Emulation shared by the agent and the panel. An absent field means the browser default. */
export type EmulationState = {
  viewport?: BrowserViewportPresetId | BrowserCustomViewport;
  colorScheme?: BrowserColorScheme;
  reducedMotion?: boolean;
  network?: BrowserNetworkProfile;
  cpuSlowdown?: 2 | 4 | 6;
};

/** A change to `EmulationState`; 'reset' (or cpuSlowdown 1) clears that one setting. */
export type EmulationPatch = {
  viewport?: BrowserViewportPresetId | BrowserCustomViewport | 'reset';
  colorScheme?: BrowserColorScheme | 'reset';
  reducedMotion?: boolean;
  network?: BrowserNetworkProfile | 'reset';
  cpuSlowdown?: 1 | 2 | 4 | 6;
};

/** One chat's browser, as the panel renders it. */
export type BrowserState = {
  chatId: string;
  pages: BrowserPageState[];
  activePageId: string | null;
  emulation: EmulationState;
  /** The last few downloads, newest last. */
  downloads?: BrowserDownloadEntry[];
  /** A page closed in this chat can be opened again. */
  canReopen?: boolean;
  /** Site icons by pageId, as data URLs of at most 64 KB; off the page states, which agents read. */
  favicons?: Record<string, string>;
};

/** A dev server the agent can open by port or label. */
export type DevServerTarget = { port: number; label: string; url: string };

/** One element the user picked in the page, handed to the composer. */
export type PickedElement = {
  /** Unique per pick: names the chip and its cropped picture in the composer. */
  id: string;
  /** What it is in plain words, e.g. `Button “Start free trial”`. Page-derived. */
  label: string;
  url: string;
  selector: string;
  tag: string;
  /** Visible text, at most 120 characters. */
  text: string;
  /** The opening markup, cut after a whole tag, inside page-content delimiters. */
  outerHtml: string;
  rect: ViewRect;
  /** Framework component names, innermost first (React, Vue, Svelte). */
  components: string[];
  /** Source location when the dev build exposes it; `approximate` when read from a stack frame. */
  source: { file: string; line?: number; approximate: boolean } | null;
  /** A handful of computed styles, e.g. color, font-size, padding. */
  styles: Record<string, string>;
  /** JPEG crop of the element. */
  cropDataUrl: string | null;
};

/** The part selected in edit mode, as the inspector shows it. */
export type BrowserEditPart = {
  id: string;
  /** Its outline's number on the page. */
  number: number;
  label: string;
  /** `PricingCard · src/components/Card.tsx:12`, or null when no file was found. */
  source: string | null;
  /** Each property's longhands as computed and formatted; `words` only when they can change. */
  values: Partial<Record<EditProperty, string[]>>;
  layout: 'flex-row' | 'flex-column' | 'grid' | 'other';
  hasText: boolean;
  /** It left the page, so it can no longer be changed. */
  gone: boolean;
};

/** One pending edit: each longhand's value before it, and what the user set. */
export type BrowserEditChange = {
  id: string;
  part: number;
  label: string;
  property: EditProperty;
  before: string[];
  after: string;
  /** The part left the page; the change is still sent. */
  gone: boolean;
};

export type BrowserEditState = {
  selected: BrowserEditPart | null;
  changes: BrowserEditChange[];
  confirmingLeave: boolean;
  notice: 'framed' | 'limit' | 'stuck' | null;
};

/** What Apply hands to the chat: the changed parts, and the page before and after as JPEGs. */
export type BrowserEditHandoff = {
  parts: Array<{ element: PickedElement; changes: BrowserEditChange[] }>;
  before: string | null;
  after: string | null;
  viewport: { width: number; height: number };
  /** The theme the page measurably showed; null when it could not tell. */
  appearance: 'light' | 'dark' | null;
};

/** The element picker running on one of the chat's pages; `edit` only in edit mode. */
export type BrowserPickState = {
  pageId: string;
  count: number;
  max: number;
  edit?: BrowserEditState;
};

/** The picker's state (null when not picking) and, once a pick ends, the parts it picked.
 * `editLost` counts the changes undone when edit mode ended without Apply. */
export type BrowserPickEvent = {
  state: BrowserPickState | null;
  picked?: PickedElement[];
  editLost?: number;
};

/** Raw IPC between the browser slot in the renderer and main. */
export const BROWSER_CHANNELS = {
  /** renderer → main, fire-and-forget: place the active page, or hide it with null bounds. */
  present: 'browser:present',
  /** renderer → main, invoke: a still of the active page; the renderer hides the page after. */
  freeze: 'browser:freeze',
  /** main → renderer: an app shortcut pressed while the page had focus. */
  shortcut: 'browser:shortcut',
  /** renderer → main, fire-and-forget: the app's Cmd/Ctrl chords a focused page hands back. */
  shortcuts: 'browser:shortcuts',
} as const;

/** Platform hotkey strings as the shortcut registry writes them, e.g. 'cmd+alt+b' or 'ctrl+k'. */
/** `browserHotkeys` are the ones a web browser has; an added app's page keeps those. */
export type BrowserShortcutsRequest = { hotkeys: string[]; browserHotkeys: string[] };

/** `epoch` grows with every slot change; main ignores a hide older than the latest show. */
export type BrowserPresentRequest = { chatId: string; bounds: ViewRect | null; epoch: number };
export type BrowserFreezeRequest = { chatId: string; epoch: number };
/** Mirrors the fields of Electron's `Input` that hotkey matching reads. */
export type BrowserShortcutEvent = {
  chatId: string;
  key: string;
  code: string;
  alt: boolean;
  control: boolean;
  meta: boolean;
  shift: boolean;
  /** Sent again because the key is held down. */
  repeat: boolean;
};

/** Exposed as `window.desktopApi.browser`. */
export type BrowserBridgeApi = {
  present: (request: BrowserPresentRequest) => void;
  /** Resolves to a data URL of the still, or null when nothing could be captured. */
  freeze: (request: BrowserFreezeRequest) => Promise<string | null>;
  onShortcut: (callback: (event: BrowserShortcutEvent) => void) => () => void;
  /** The app's hotkeys, as platform strings, that a focused page should hand back to the app. */
  setShortcuts: (request: BrowserShortcutsRequest) => void;
};

/** What a key does with a chat's tabs. */
export type BrowserTabKey = 'close' | 'reopen' | 'next' | 'previous' | 'back' | 'forward';

/** How a gated browser tool reached an origin. */
export type BrowserGrantVia = 'loopback' | 'rule' | 'user' | 'auto';

/** Permission-rule tools for a site (`BrowserOrigin(https://github.com)`), for running code on it, and
 * for the bot sending there what the owner has not seen. */
export const BROWSER_GRANT_TOOLS = {
  site: 'BrowserOrigin',
  script: 'BrowserEval',
  send: 'BrowserSend',
} as const;
export type BrowserGrantKind = keyof typeof BROWSER_GRANT_TOOLS;
export type BrowserGrantTool = (typeof BROWSER_GRANT_TOOLS)[BrowserGrantKind];

/** Page summary returned by browser_open, browser_navigate and browser_pages. */
export type BrowserPageSummary = {
  pageId: string;
  url: string;
  loading: boolean;
  via?: BrowserGrantVia;
};

export type BrowserDialogInfo = {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
  message: string;
  defaultPrompt?: string;
};

// structuredContent shapes of the browser_* tools; the text block carries the same JSON.
export type BrowserStatusOutput = {
  pages: BrowserPageState[];
  activePageId: string | null;
  /** This sub-chat's own page, the default target of every tool. */
  yourPageId: string | null;
  dialog: BrowserDialogInfo | null;
  emulation: EmulationState;
  devServers: DevServerTarget[];
};

export type BrowserActOutput = {
  pageId: string;
  ok: boolean;
  /** One line, e.g. '✓ clicked e5 "Save"'. */
  summary: string;
  navigated: boolean;
  url: string;
};

export type BrowserScreenshotOutput = {
  artifactId: string;
  pageId: string;
  /** The site captured; the page's title and path stay out of the model's plain text. */
  origin: string | null;
  /** The model-sized JPEG the agent can open with its own file tools. */
  path: string;
  fullPath: string;
  width: number;
  height: number;
  /** CSS pixels per image pixel, to map image coordinates back to the page. */
  scale: number;
  truncated: boolean;
  issues: { console: number; network: number };
};

export type BrowserEvaluateOutput = { pageId: string; value: unknown; truncated: boolean };

export type BrowserEmulateOutput = { emulation: EmulationState };

export type BrowserPagesOutput = { pages: BrowserPageState[]; activePageId: string | null };

export type BrowserConsoleOutput = { pageId: string; issues: PageIssues; omitted: number };

export type BrowserProofRegion = { x: number; y: number; w: number; h: number; near?: string };

export type BrowserProofOutput =
  | { step: 'baseline'; pageId: string; path: string }
  | {
      step: 'compare';
      pageId: string;
      artifactId: string;
      changedPct: number;
      /** Viewport CSS px; `near` is page-derived text. */
      regions: BrowserProofRegion[];
      path: string;
      /** Why the comparison may mislead, e.g. the page moved to another URL. */
      notes?: string[];
    };

export type BrowserSheetOutput = {
  artifactId: string;
  pageId: string;
  cells: Array<{ viewport: BrowserViewportPresetId; theme: BrowserColorScheme; path: string }>;
};
