import { randomUUID } from 'node:crypto';
import { Notification, powerMonitor } from 'electron';
import { HIDDEN_WAKE_MARKER } from '../../../shared/lib/message-markers/hidden-wake-marker';
import { BRIEF_CHANGED } from '../../../shared/types/brief';
import type { BrowserPageState } from '../../../shared/types/browser';
import { isAppRunning } from '../apps/runner';
import { readOnlyTools } from '../apps/tools';
import { disposeChatBrowser, getBrowserRegistry, openUnseenPage, readPage } from '../browser';
import { getDatabase } from '../db';
import { broadcastToRenderer, sendMessage } from '../socket/client';
import { getActiveExecution } from '../socket/streaming/execution-registry';
import { turnError } from '../socket/streaming/live-stream/turn-error';

/** A page that stays open from one read to the next. */
export type KeptPage = Pick<ReturnType<typeof openUnseenPage>, 'read' | 'close' | 'isOpen'>;

type JobChat = { chatId: string; subChatId: string };

/** Held on to, because a notification nothing refers to can lose its click. */
let shown: Notification | null = null;

/** The parts of Frink the bot acts on. Injection seam for tests; production keeps the defaults. */
export const botHost = {
  getDatabase: () => getDatabase(),
  isAppRunning,
  readOnlyTools,
  now: (): number => Date.now(),
  /** Settles once the turn has started; it runs in this process, with no window needed. */
  send: ({ chatId, subChatId }: JobChat, text: string): Promise<void> =>
    sendMessage(
      {
        chatId,
        subChatId,
        projectId: '',
        mode: 'agent',
        userMessage: {
          id: randomUUID(),
          role: 'user',
          parts: [{ type: 'text', text: text.replaceAll(HIDDEN_WAKE_MARKER, '') }],
        },
      },
      { rejectIfBusy: true, fromBot: true },
    ),
  isTurnRunning: (subChatId: string): boolean => getActiveExecution(subChatId) !== undefined,
  /** Ends the turn, and the agent's process once it is idle. */
  stopTurn: async (subChatId: string): Promise<void> => {
    const { abortActiveExecutionsForSubChats } = await import('../socket/executor');
    abortActiveExecutionsForSubChats([subChatId], 'bot job over');
  },
  turnError,
  closeBrowser: disposeChatBrowser,
  /** The tabs of a chat's browser, at once and then after every change; returns the unsubscribe. */
  onPages: (
    chatId: string,
    listener: (tabs: Pick<BrowserPageState, 'pageId' | 'url'>[]) => void,
  ): (() => void) => getBrowserRegistry().onState(chatId, ({ pages }) => listener(pages)),
  readPage,
  openPage: (): KeptPage => openUnseenPage(),
  /** Runs as the computer goes to sleep; returns the unsubscribe. */
  onSleep: (listener: () => void): (() => void) => {
    powerMonitor.on('suspend', listener);
    return () => powerMonitor.off('suspend', listener);
  },
  notify: (title: string, body: string): void => {
    shown = new Notification({ title, body });
    shown.on('click', () => {
      void import('../../windows/tray').then(({ showFrinkAt }) => showFrinkAt({ view: 'bot' }));
    });
    shown.show();
  },
  briefChanged: (): void => broadcastToRenderer(BRIEF_CHANGED, {}),
};
