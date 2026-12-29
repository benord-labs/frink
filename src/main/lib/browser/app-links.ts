import type { InputEvent } from 'electron';
import log from 'electron-log';
import { appLinksKey } from '../../../shared/types/apps';
import { findApp } from '../apps/installed';
import { isHumanInput } from './control';
import type { BrowserRegistry } from './types';

/** As long as a web browser takes a page to be acting on a click. */
const CLICK_LASTS_MS = 5_000;

/** Whether the person has just clicked or typed in a page, so that a link it follows is theirs. */
export function recentClicks() {
  let last = Number.NEGATIVE_INFINITY;
  return {
    note: (input: InputEvent): void => {
      if (isHumanInput(input)) last = Date.now();
    },
    isRecent: (): boolean => Date.now() - last < CLICK_LASTS_MS,
  };
}

/** Shows an app's link to another site in the app's place, signed in as in every chat. A second
 * click takes the page along rather than opening another. */
export async function showAppLink(
  registry: BrowserRegistry,
  appId: string,
  url: string,
): Promise<void> {
  const session = await registry.ensureSession(appLinksKey(appId));
  // Nothing is awaited from here to openPage, so two clicks at once still make one page.
  if (!findApp(appId)) return registry.disposeSession(session.chatId);
  const shown = session.pages.find(({ id }) => id === session.activePageId);
  if (shown) {
    // The page itself says when a site does not load, and a second click ends the first early.
    shown.navigate(url).catch((error) => log.info('[browser] app link ended early', error));
    return;
  }
  const page = await session.openPage({ url, ownerSubChatId: null, activate: true });
  page.webContents.focus();
}
