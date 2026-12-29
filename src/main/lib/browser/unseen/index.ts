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

async function read(wc: WebContents, request: PageRequest): Promise<PageRead> {
  const { url, sites } = request;
  const cdp = await prepare(wc);
  // A page that sends itself elsewhere before it is done also ends up as a problem here, so where
  // it is in the end decides.
  const problem = await wc.loadURL(url).then(
    () => null,
    ({ message }: Error) => /^ERR_\w+/.exec(message)?.[0] ?? 'ERR_FAILED',
  );
  await settled(wc);
  if (!sites.includes(mainFrameOrigin(wc) ?? '')) {
    const why = `The page did not load${problem ? ` (${problem})` : ''}.`;
    return elsewhere(wc, sites) ?? failed('load', why);
  }
  const ran = await runScript(cdp, request);
  if (ran === 'gone') {
    await settled(wc);
    const url = placeOf(wc)?.url;
    return elsewhere(wc, sites) ?? { ...failed('script', MOVED_ON), ...(url && { url }) };
  }
  return 'error' in ran ? failed('script', ran.error) : { end: 'read', ...ran };
}

/** Loads a page nobody sees, runs a script on it and closes it, however that ends. */
export async function readUnseenPage(request: PageRequest, deps: UnseenDeps): Promise<PageRead> {
  request.signal.throwIfAborted();
  const view = deps.createView(PREFERENCES);
  const wc = view.webContents;
  const { ended, stop } = watchEnd(wc, request);
  try {
    markUnseen(wc);
    deps.install(wc);
    wc.setAudioMuted(true);
    return await Promise.race([read(wc, request), ended]);
  } finally {
    stop();
    // Through the view, which has to be held until now: no window holds it, and a view that is
    // garbage takes its page with it.
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }
}
