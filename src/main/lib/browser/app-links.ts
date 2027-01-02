import type { Input, InputEvent } from 'electron';
import log from 'electron-log';
import { appLinksKey } from '../../../shared/types/apps';
import { findApp } from '../apps/installed';
import { isHumanInput } from './control';
import type { BrowserRegistry } from './types';

/** As long as a web browser takes a page to be acting on a click. */
const CLICK_LASTS_MS = 5_000;
/** As long as a page takes to open what a click asked for; later, its own script may have. */
const FOLLOW_WITHIN_MS = 1_000;
const KEY_TYPES: ReadonlySet<InputEvent['type']> = new Set(['rawKeyDown', 'keyDown']);

/** Whether the person has just clicked or typed in a page, so that a link it follows is theirs. */
export function recentClicks() {
  let last = Number.NEGATIVE_INFINITY;
  let followed = Number.NEGATIVE_INFINITY;
  return {
    note: (input: InputEvent): void => {
      if (!isHumanInput(input)) return;
      last = Date.now();
      if (!KEY_TYPES.has(input.type)) followed = last;
    },
    /** Enter and Space press a link or button as a click does; any other key only types. */
    noteKey: ({ type, key }: Pick<Input, 'type' | 'key'>): void => {
      if (type === 'keyDown' && (key === 'Enter' || key === ' ')) followed = Date.now();
    },
    isRecent: (): boolean => Date.now() - last < CLICK_LASTS_MS,
    /** True once just after a click, so one click does not answer for a run of pages. */
    take: (): boolean => {
      const recent = Date.now() - followed < FOLLOW_WITHIN_MS;
      followed = Number.NEGATIVE_INFINITY;
      return recent;
    },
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
