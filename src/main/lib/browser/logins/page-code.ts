import type { BrowserPage } from '../types';

// Code an agent runs in a page can read a password there, or wait for one. So a page it ran code in
// is loaded afresh before a login goes in, and none runs where a login went in.

type Contents = BrowserPage['webContents'];

/** By page: the document an agent last ran code in, and the one something secret was last typed into. */
const scripted = new WeakMap<Contents, number>();
const typedInto = new WeakMap<Contents, number>();
let signingIn = 0;

const shows = (seen: WeakMap<Contents, number>, page: BrowserPage): boolean =>
  page.tier !== 'discarded' && seen.get(page.webContents) === page.cdp.navGen;

export const hasPageCode = (page: BrowserPage): boolean => shows(scripted, page);

/** Why an agent may not run code in a page now. Null when it may, and the page then counts as one it
 * ran code in. */
export function refusePageCode(page: BrowserPage): string | null {
  if (signingIn > 0) return 'Frink is signing in to a site. Run your script once that is done.';
  if (shows(typedInto, page)) {
    return 'A login or private details were typed into this page, so no script may run on it. Reload it or go to another page first.';
  }
  scripted.set(page.webContents, page.cdp.navGen);
  return null;
}

/** Runs `work` while no agent can run code in any page. */
export async function withoutPageCode<T>(work: () => Promise<T>): Promise<T> {
  signingIn += 1;
  try {
    return await work();
  } finally {
    signingIn -= 1;
  }
}

export function noteTyped(page: BrowserPage): void {
  typedInto.set(page.webContents, page.cdp.navGen);
}
