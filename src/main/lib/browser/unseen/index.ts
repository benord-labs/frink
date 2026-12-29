import type { WebContents, WebPreferences } from 'electron';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import type { BrowserView } from '../browser-page';
import { BrowserCdp, mainFrameOrigin } from '../driver';
import { markUnseen } from '../safety';
import { forbidPrinting } from './no-printing';
import { runScript, type ScriptRun } from './run-script';

const SIZE = { width: 1280, height: 1600 };
/** Drawn off screen. A page in no window counts as hidden otherwise, and a list that loads as it
 * comes into view would stay empty. */
const PREFERENCES: WebPreferences = {
  offscreen: true,
  backgroundThrottling: false,
  disableDialogs: true,
};
/** Drawn this often a second once its first script is done: a page kept open for hours is only read. */
const KEPT_FRAME_RATE = 1;
const MOVED_ON = 'The page went to another address, or closed, while the script ran.';
const CLOSED = 'The page closed itself or crashed.';

export type PageRequest = ScriptRun & {
  url: string;
  /** Ends the read at once, which then rejects with the reason. */
  signal: AbortSignal;
};

/** `left`: the page ended on another site, where the script does not run or was cut off. */
export type PageRead =
  | { end: 'read'; url: string; json: string }
  | { end: 'left'; url: string }
  /** `url`: where the page went, when it moved on within the sites. */
  | { end: 'failed'; at: 'load' | 'script' | 'time'; why: string; url?: string };

type UnseenDeps = {
  createView: (preferences: WebPreferences) => BrowserView;
  /** The browser's own safety policy for a page's contents and profile. */
  install: (wc: WebContents) => void;
};

type Failure = Extract<PageRead, { end: 'failed' }>;
const failed = (at: Failure['at'], why: string): Failure => ({ end: 'failed', at, why });

/** Settles when the read has to stop, however far it got. */
function watchEnd(wc: WebContents, { timeoutMs, signal }: PageRequest) {
  const { promise: ended, resolve, reject } = Promise.withResolvers<PageRead>();
  const tooLong = failed('time', `The page and the script took over ${timeoutMs} ms.`);
  const timer = setTimeout(() => resolve(tooLong), timeoutMs);
  const onAbort = (): void => reject(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  const onGone = (): void => resolve(failed('load', CLOSED));
  wc.once('destroyed', onGone);
  wc.once('render-process-gone', onGone);
  const stop = (): void => {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    wc.off('destroyed', onGone);
    wc.off('render-process-gone', onGone);
  };
  return { ended, stop };
}

/** Waits out the addresses a page sends itself to. */
async function settled(wc: WebContents): Promise<void> {
  while (wc.isLoadingMainFrame()) {
    await new Promise<void>((resolve) => wc.once('did-stop-loading', () => resolve()));
  }
}

/** The debugger can only size a page that has a document, so it starts on a blank one. */
async function prepare(wc: WebContents): Promise<BrowserCdp> {
  await wc.loadURL('about:blank');
  const cdp = BrowserCdp.for(wc);
  const metrics = { ...SIZE, deviceScaleFactor: 0, mobile: false };
  await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
  await forbidPrinting(cdp);
  return cdp;
}

/** Where the page is. What follows its path stays out: it can hold a secret of that site. */
function placeOf(wc: WebContents): { origin: string; url: string } | null {
  const origin = toOrigin(wc.getURL());
  return origin ? { origin, url: origin + new URL(wc.getURL()).pathname } : null;
}

/** Where the page is, when that is another site. */
function elsewhere(wc: WebContents, sites: readonly string[]): PageRead | null {
  const place = placeOf(wc);
  return !place || sites.includes(place.origin) ? null : { end: 'left', url: place.url };
}

/** Opens the address. What came of it when no script can run there, null when one can. */
async function load(wc: WebContents, { url, sites }: PageRequest): Promise<PageRead | null> {
  // A page that sends itself elsewhere before it is done also ends up as a problem here, so where
  // it is in the end decides.
  const problem = await wc.loadURL(url).then(
    () => null,
    ({ message }: Error) => /^ERR_\w+/.exec(message)?.[0] ?? 'ERR_FAILED',
  );
  await settled(wc);
  if (sites.includes(mainFrameOrigin(wc) ?? '')) return null;
  const why = `The page did not load${problem ? ` (${problem})` : ''}.`;
  return elsewhere(wc, sites) ?? failed('load', why);
}

/** A page nobody sees. The first read loads its address; later ones run on the page as it is. */
export class UnseenPage {
  // Held for as long as the page is: no window holds the view, and a view that is garbage takes its
  // page with it.
  private readonly view: BrowserView;
  private cdp: BrowserCdp | null = null;
  private world: string | null = null;
  /** Origins the last read was allowed on. */
  private sites: readonly string[] = [];
  private isReading = false;
  private isClosed = false;

  constructor(deps: UnseenDeps) {
    this.view = deps.createView(PREFERENCES);
    const wc = this.view.webContents;
    markUnseen(wc);
    deps.install(wc);
    wc.setAudioMuted(true);
    wc.on('did-navigate', () => this.movedOn());
  }

  get isOpen(): boolean {
    return !this.isClosed && !this.view.webContents.isDestroyed();
  }

  /** A new document needs a new world for the next script. On another site the page closes, unless a
   * read is on, which has to tell the app where the page went. */
  private movedOn(): void {
    this.world = null;
    if (!this.isReading && elsewhere(this.view.webContents, this.sites)) this.close();
  }

  /** Once a read did not end in `read`, the page is of no more use. */
  async read(request: PageRequest): Promise<PageRead> {
    request.signal.throwIfAborted();
    const { ended, stop } = watchEnd(this.view.webContents, request);
    this.sites = request.sites;
    this.isReading = true;
    try {
      return await Promise.race([this.run(request), ended]);
    } finally {
      this.isReading = false;
      stop();
    }
  }

  close(): void {
    this.isClosed = true;
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
  }

  private async run(request: PageRequest): Promise<PageRead> {
    const wc = this.view.webContents;
    if (!this.cdp) {
      this.cdp = await prepare(wc);
      const problem = await load(wc, request);
      if (problem) return problem;
    } else await settled(wc);
    const { ran, world } = await runScript(this.cdp, request, this.world);
    this.world = world;
    if (ran === 'gone') {
      await settled(wc);
      const url = placeOf(wc)?.url;
      return elsewhere(wc, request.sites) ?? { ...failed('script', MOVED_ON), ...(url && { url }) };
    }
    if ('error' in ran) return failed('script', ran.error);
    // From here on it is drawn only now and then, in case it stays open
    wc.setFrameRate(KEPT_FRAME_RATE);
    return { end: 'read', ...ran };
  }
}
