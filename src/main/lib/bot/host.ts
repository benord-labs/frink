import { randomUUID } from 'node:crypto';
import { powerMonitor } from 'electron';
import { HIDDEN_WAKE_MARKER } from '../../../shared/lib/message-markers/hidden-wake-marker';
import { BRIEF_CHANGED } from '../../../shared/types/brief';
import type { BrowserPageState } from '../../../shared/types/browser';
import { notify } from '../../windows/notice';
import { isAppRunning } from '../apps/runner';
import { readOnlyTools, toolMarks } from '../apps/tools';
import { disposeChatBrowser, getBrowserRegistry, openUnseenPage, readPage } from '../browser';
import { claudeAccountKey } from '../credentials/detect';
import { getDatabase } from '../db';
import { createAwakeClock } from '../power/awake';
import { broadcastToRenderer, sendMessage } from '../socket/client';
import { getActiveExecution } from '../socket/streaming/execution-registry';
import { isSettling, limitBeforeWork, turnError } from '../socket/streaming/live-stream/turn-error';
import { connectedServices, servicesLookedIn } from './services';

/** A page that stays open from one read to the next. */
export type KeptPage = Pick<ReturnType<typeof openUnseenPage>, 'read' | 'close' | 'isOpen'>;

type JobChat = { chatId: string; subChatId: string };

const awake = createAwakeClock({
  now: () => Date.now(),
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
});

/** The parts of Frink the bot acts on. Injection seam for tests; production keeps the defaults. */
export const botHost = {
  getDatabase: () => getDatabase(),
  isAppRunning,
  readOnlyTools,
  toolMarks,
  connectedServices,
  servicesLookedIn,
  now: (): number => Date.now(),
  awakeMs: awake.awakeMs,
  isAwakeToStay: awake.isAwakeToStay,
  /** Seconds since the last input anywhere on the computer. */
  idleSeconds: (): number => powerMonitor.getSystemIdleTime(),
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
  isSettling,
  turnError,
  limitBeforeWork,
  /** A chat that moved to another login starts its next turn with a new process. */
  dropSession: async (subChatId: string): Promise<void> => {
    const { retireRetainedSession } = await import('../socket/claude-session-registry');
    retireRetainedSession(subChatId, 'credential-change');
  },
  /** Who is signed in to Claude on this computer; undefined when that is unknown. */
  claudeAccount: (): string | undefined => claudeAccountKey(),
  closeBrowser: disposeChatBrowser,
  /** The tabs of a chat's browser, at once and then after every change; returns the unsubscribe. */
  onPages: (
    chatId: string,
    listener: (tabs: Pick<BrowserPageState, 'pageId' | 'url'>[]) => void,
  ): (() => void) => getBrowserRegistry().onState(chatId, ({ pages }) => listener(pages)),
  /** Where a page of the chat's browser is, or the chat's own page; null when there is none. */
  pageUrl: ({ chatId, subChatId }: JobChat, pageId?: string): string | null => {
    const session = getBrowserRegistry().getSession(chatId);
    const page = pageId
      ? session?.pages.find(({ id }) => id === pageId)
      : session?.pageFor(subChatId);
    return page?.state().url ?? null;
  },
  readPage,
  openPage: (): KeptPage => openUnseenPage(),
  /** Runs as the computer goes to sleep; returns the unsubscribe. */
  onSleep: (listener: () => void): (() => void) => {
    powerMonitor.on('suspend', listener);
    return () => powerMonitor.off('suspend', listener);
  },
  notify: (title: string, body: string): void => {
    const open = () =>
      void import('../../windows/tray').then(({ showFrinkAt }) => showFrinkAt({ view: 'bot' }));
    // Some of these are questions, and one must never sound like work that is done.
    notify({ title, body }, open, { sound: 'needsYou' });
  },
  briefChanged: (): void => broadcastToRenderer(BRIEF_CHANGED, {}),
};
