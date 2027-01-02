import { useCallback, useEffect } from 'react';
import type { BrowserPageState, BrowserTabKey } from '../../../../shared/types/browser';
import type { BrowserActions } from '../browser-actions';
import { requestAddressFocus, takeAddressFocusRequest } from '../browser-shortcuts';
import { type BrowserKeyCommand, hasBrowserFocusToGive, useBrowserKeys } from './browser-keys';

const TAB_KEYS = {
  'close-page': 'close',
  'reopen-page': 'reopen',
  'next-page': 'next',
  'previous-page': 'previous',
  back: 'back',
  forward: 'forward',
} satisfies Partial<Record<BrowserKeyCommand, BrowserTabKey>>;

let presses = 0;

/** Runs one key, then hands the keyboard to the page shown. */
async function runKey(
  command: Exclude<BrowserKeyCommand, 'find'>,
  chatId: string,
  actions: BrowserActions,
): Promise<void> {
  const press = ++presses;
  if (command === 'new-page') return actions.openPage();
  // With the last page closed, the empty panel's address field takes the keyboard.
  if (command === 'close-page') requestAddressFocus(chatId);
  await actions.tabKey(TAB_KEYS[command]);
  // Meanwhile the person may have pressed another key, or clicked into something else.
  if (press === presses && hasBrowserFocusToGive()) actions.focusPage();
}

/** Answers the browser's own keys, and gives a new blank page's address field the keyboard. */
export function useTabCommands(
  chatId: string,
  isActive: boolean,
  page: BrowserPageState | null,
  actions: BrowserActions,
  focusAddress: () => void,
  onFind: () => void,
): void {
  const pageId = page?.pageId;
  const isBlank = page !== null && (page.url === '' || page.url === 'about:blank');
  useEffect(() => {
    if (pageId && isBlank && takeAddressFocusRequest(chatId)) focusAddress();
  }, [chatId, pageId, isBlank, focusAddress]);
  const onKey = useCallback(
    (command: BrowserKeyCommand) =>
      command === 'find' ? onFind() : void runKey(command, chatId, actions),
    [actions, chatId, onFind],
  );
  useBrowserKeys(chatId, isActive, onKey);
}
