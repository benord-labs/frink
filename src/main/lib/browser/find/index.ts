import type { Event, Result, WebContents } from 'electron';
import type { BrowserFindResult } from '../../../../shared/types/browser';
import type { BrowserPage } from '../types';

/** A page that never answers, such as one stuck on a dialog, must not keep the search waiting. */
const ANSWER_WAIT_MS = 3_000;

/** What each page was last searched for, and in which document, so Enter goes on from there. */
const searches = new WeakMap<WebContents, { text: string; navGen: number }>();

/** How often finding was stopped on each page, so a search still waking its page can tell. */
const stops = new WeakMap<BrowserPage, number>();

/** Highlights `text` on the page and moves to the next match, or the one before. Null when a later
 * search took this one's place, or the person stopped before it began. */
export async function findOnPage(
  page: BrowserPage,
  text: string,
  forward: boolean,
): Promise<BrowserFindResult | null> {
  const stopsBefore = stops.get(page);
  await page.wake();
  if (stops.get(page) !== stopsBefore) return null;
  const wc = page.webContents;
  const { navGen } = page.cdp;
  const last = searches.get(wc);
  searches.set(wc, { text, navGen });
  // Electron's `findNext` means "begin a new search", not "go to the next match".
  const findNext = last?.text !== text || last.navGen !== navGen;
  return new Promise((resolve) => {
    const finish = (result: BrowserFindResult | null): void => {
      clearTimeout(timer);
      wc.off('found-in-page', onFound);
      resolve(result);
    };
    const onFound = (_event: Event, found: Result): void => {
      if (found.requestId > request) finish(null);
      else if (found.requestId === request && found.finalUpdate)
        finish({ current: found.activeMatchOrdinal, total: found.matches });
    };
    const timer = setTimeout(() => finish(null), ANSWER_WAIT_MS);
    wc.on('found-in-page', onFound);
    const request = wc.findInPage(text, { forward, findNext });
  });
}

/** Ends the search and its highlights; `focus` gives the page the keyboard back. */
export function stopFinding(page: BrowserPage, focus: boolean): void {
  stops.set(page, (stops.get(page) ?? 0) + 1);
  if (page.tier === 'discarded') return;
  const wc = page.webContents;
  if (searches.delete(wc)) wc.stopFindInPage('clearSelection');
  if (focus) wc.focus();
}
