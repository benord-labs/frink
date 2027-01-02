import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DownloadItem, Session, WebContents } from 'electron';
import { isLoopbackHost, toOrigin, urlScheme } from '../../../shared/lib/browser/origin';
import {
  BROWSER_ZOOM_LIMITS,
  type BrowserDownloadEntry,
  type BrowserZoomStep,
} from '../../../shared/types/browser';
import { watchTyping } from './control';
import type { BrowserPage, BrowserPageStatePatch } from './types';

export const FAVICON_MAX_BYTES = 64 * 1024;
const FAVICON_TIMEOUT_MS = 5_000;
const ERR_ABORTED = -3;
const LINK_MAX_CHARS = 2048;
const IMAGE_TYPE = /^image\/[a-z0-9.+-]+$/;
// Schemes the page handles itself or the guest policy refuses; none of them belongs to another app.
const IN_BROWSER_SCHEMES: ReadonlySet<string> = new Set([
  'http:',
  'https:',
  'about:',
  'data:',
  'blob:',
  'javascript:',
  'file:',
  'chrome:',
  'devtools:',
  'view-source:',
]);

export type FaviconFetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

/** Where a page's status changes go. */
export type PageStatusSink = {
  update: (patch: BrowserPageStatePatch) => void;
  downloaded: (entry: BrowserDownloadEntry) => void;
};

type WillDownload = (event: Electron.Event, item: DownloadItem, source: WebContents) => void;

/** Steps of 0.1 between 0.5 and 3; 'reset' is 100%. */
export function nextZoomFactor(current: number, step: BrowserZoomStep): number {
  if (step === 'reset') return 1;
  const next = Math.round(current * 10) / 10 + (step === 'in' ? 0.1 : -0.1);
  const { min, max } = BROWSER_ZOOM_LIMITS;
  return Math.min(max, Math.max(min, Math.round(next * 10) / 10));
}

/** Zooms the page itself, not the app around it; resolves to the new factor. */
export async function zoomPage(page: BrowserPage, step: BrowserZoomStep): Promise<number> {
  await page.wake();
  const next = nextZoomFactor(page.webContents.getZoomFactor(), step);
  page.webContents.setZoomFactor(next);
  page.update({});
  return next;
}

/** A link only another app can open, such as mailto: or tel:. */
export function isExternalAppLink(url: string): boolean {
  const scheme = urlScheme(url);
  return scheme !== '' && !IN_BROWSER_SCHEMES.has(scheme);
}

/** Records the link so the panel can ask before another app opens it. */
export function reportExternalLink(sink: Pick<PageStatusSink, 'update'>, url: string): void {
  sink.update({ externalLink: url.slice(0, LINK_MAX_CHARS) });
}

/** Icons the page names inline, over https, or from a local dev server; never from a file. */
function usableIcon(url: string): boolean {
  if (url.startsWith('data:image/')) return url.length <= FAVICON_MAX_BYTES;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))
    );
  } catch {
    return false;
  }
}

/** The body, or null when it is empty or over 64 KB; an oversized one is never read in full. */
export async function readCapped(response: Response): Promise<Buffer | null> {
  if (Number(response.headers.get('content-length') ?? 0) > FAVICON_MAX_BYTES) return null;
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > FAVICON_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/** The first usable icon as a data URL, fetched the way the page itself would fetch it. */
export async function readFavicon(
  candidates: readonly string[],
  fetchIcon: FaviconFetch,
): Promise<string | null> {
  const url = candidates.find(usableIcon);
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const response = await fetchIcon(url, { signal: AbortSignal.timeout(FAVICON_TIMEOUT_MS) });
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!response.ok || !IMAGE_TYPE.test(type)) return null;
    const bytes = await readCapped(response);
    return bytes && bytes.length > 0 ? `data:${type};base64,${bytes.toString('base64')}` : null;
  } catch {
    return null;
  }
}

function downloadEntry(item: DownloadItem, state: string): BrowserDownloadEntry {
  const savePath = item.getSavePath();
  return {
    id: randomUUID(),
    name: path.basename(savePath || item.getFilename()),
    path: savePath,
    status: state === 'completed' ? 'done' : 'failed',
    at: Date.now(),
  };
}

/** Load failures, the site icon, links for other apps and finished downloads of one page's
 * contents. Returns a stop for the listener on the shared browser session. */
export function watchPageStatus(
  wc: WebContents,
  sink: PageStatusSink,
  fetchIcon: FaviconFetch = (url, init) => wc.session.fetch(url, init),
): () => void {
  const session: Session = wc.session;
  watchTyping(wc);
  let iconOrigin: string | null = null;
  let iconRequest = 0;
  wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) sink.update({ loadError: { code, description, url } });
  });
  wc.on('did-navigate', (_event, url) => {
    const origin = toOrigin(url);
    const patch: BrowserPageStatePatch = { loadError: null, externalLink: null };
    if (origin !== iconOrigin) iconRequest += 1;
    sink.update(origin === iconOrigin ? patch : { ...patch, favicon: null });
    iconOrigin = origin;
  });
  wc.on('page-favicon-updated', (_event, favicons) => {
    const request = ++iconRequest;
    void readFavicon(favicons, fetchIcon).then((favicon) => {
      if (favicon && request === iconRequest) sink.update({ favicon });
    });
  });
  wc.on('will-navigate', (event) => {
    if (isExternalAppLink(event.url)) reportExternalLink(sink, event.url);
  });
  const onDownload: WillDownload = (_event, item, source) => {
    if (source !== wc) return;
    item.once('done', (_done, state) => sink.downloaded(downloadEntry(item, state)));
  };
  session.on('will-download', onDownload);
  return () => session.off('will-download', onDownload);
}
