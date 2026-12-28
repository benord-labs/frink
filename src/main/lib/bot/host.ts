import { randomUUID } from 'node:crypto';
import { Notification } from 'electron';
import { HIDDEN_WAKE_MARKER } from '../../../shared/lib/message-markers/hidden-wake-marker';
import { BRIEF_CHANGED } from '../../../shared/types/brief';
import { isAppRunning } from '../apps/runner';
import { readOnlyTools } from '../apps/tools';
import { disposeChatBrowser } from '../browser';
import { extractTrailingUsageLimitText, type FinalPartLike } from '../claude/stream-classifiers';
import { getDatabase } from '../db';
import { readTranscriptTail } from '../db/repos/sub-chat-messages';
import { broadcastToRenderer, sendMessage } from '../socket/client';
import { getActiveExecution } from '../socket/streaming/execution-registry';
import { getLiveStreamSeed } from '../socket/streaming/live-stream';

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
  /** Why the last turn failed, when it did: its error, or the notice of a usage limit. */
  turnError: (subChatId: string): string | null => {
    const error = getLiveStreamSeed(subChatId).terminals.at(-1)?.error;
    const reply = readTranscriptTail(getDatabase(), subChatId, 1)?.messages.at(-1);
    // SAFETY: persisted parts are UI message parts, each an object whose `type` discriminates.
    const parts = (reply?.parts ?? []) as FinalPartLike[];
    // Frink's own notes, such as how the turn's goal stands, follow what the agent said.
    return (
      error ?? extractTrailingUsageLimitText(parts.filter(({ type }) => !type.startsWith('data-')))
    );
  },
  closeBrowser: disposeChatBrowser,
  notify: (title: string, body: string): void => {
    shown = new Notification({ title, body });
    shown.on('click', () => {
      void import('../../windows/tray').then(({ showFrinkAt }) => showFrinkAt({ view: 'bot' }));
    });
    shown.show();
  },
  briefChanged: (): void => broadcastToRenderer(BRIEF_CHANGED, {}),
};
