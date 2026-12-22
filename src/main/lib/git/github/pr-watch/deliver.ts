import { createHash } from 'node:crypto';
import log from 'electron-log';
import type { getDatabase } from '../../../db';
import { getChatById } from '../../../db/repos/chats';
import { getActiveFlowRunForSubChat } from '../../../db/repos/flow-runs';
import { getChatAiAccount } from '../../../db/repos/project-ai-accounts';
import { getPrWatchRow, type PrWatchRow } from '../../../db/repos/pr-watches';
import { readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import type { sendMessage } from '../../../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../../../socket/execution/send-admission';
import type { Evaluation, WatchState } from './evaluate';
import { buildWakeMessage } from './message';
import type { PrRead } from './read';

/** `changed`: a Stop, Resume or newer sweep owns the watch now, so this news is dropped. */
export type Delivery = 'delivered' | 'held' | 'archived' | 'changed' | 'no-login' | 'not-started';

export type DeliverDeps = {
  db: typeof getDatabase;
  sendMessage: typeof sendMessage;
  isBusy: (subChatId: string) => Promise<boolean>;
  /** Whether the sub-chat is stopped at a usage limit that is still ahead, or is to carry on. */
  awaitsLimit: (subChatId: string) => Promise<boolean>;
  /** Whether a turn in the sub-chat ended after `since`, which makes a read from then stale. */
  completedSince: (subChatId: string, since: number) => boolean;
};

class Refused extends Error {
  constructor(readonly delivery: Delivery) {
    super(delivery);
  }
}

/** The same news in the same round of watching always gets the same id, so a retry never posts it
 * twice; a Resume starts a new round, so it posts again. */
function wakeId(row: PrWatchRow, state: WatchState, read: PrRead, result: Evaluation): string {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([state.startedAt, read.headSha, result.news]))
    .digest('hex')
    .slice(0, 16);
  return `pr-watch-${row.id}-${fingerprint}`;
}

/** Partway through its work: a turn is running, or stopped at a usage limit it will carry on from. */
export async function isMidWork(
  deps: Pick<DeliverDeps, 'isBusy' | 'awaitsLimit'>,
  subChatId: string,
): Promise<boolean> {
  return (await deps.isBusy(subChatId)) || (await deps.awaitsLimit(subChatId));
}

/** Inside the chat's send admission, before the message is saved. */
async function admit(
  deps: DeliverDeps,
  row: PrWatchRow,
  chat: Parameters<typeof getChatAiAccount>[1],
  readAt: number,
) {
  const db = deps.db();
  const current = getPrWatchRow(db, row.id);
  if (current?.status !== 'watching' || current.state !== row.state) throw new Refused('changed');
  // Before the save: a wake kept in a chat with no login would never run.
  if (!(await getChatAiAccount(db, chat))) throw new Refused('no-login');
  const flowRun = await getActiveFlowRunForSubChat(db, row.subChatId);
  const stale = deps.completedSince(row.subChatId, readAt);
  if (stale || flowRun || (await isMidWork(deps, row.subChatId))) throw new ChatBusyError();
}

/** A saved wake alone proves nothing: only a turn running now, or a reply after it, shows the agent
 * started on it. */
async function startedAfter(deps: DeliverDeps, subChatId: string, id: string): Promise<boolean> {
  if (await deps.isBusy(subChatId)) return true;
  const last = readTranscriptTail(deps.db(), subChatId, 1)?.messages.at(-1);
  return last !== undefined && last.id !== id;
}

/** Sends the chat its news as one user message, carrying the transcript card in its metadata. */
export async function deliverWake(
  deps: DeliverDeps,
  row: PrWatchRow,
  state: WatchState,
  read: PrRead,
  result: Evaluation,
  readAt: number,
): Promise<Delivery> {
  const chat = await getChatById(deps.db(), row.chatId);
  if (!chat || chat.archivedAt) return 'archived';
  const id = wakeId(row, state, read, result);
  const { text, summary } = buildWakeMessage(read, result.news, result.ignored);
  try {
    await deps.sendMessage(
      {
        chatId: row.chatId,
        subChatId: row.subChatId,
        projectId: chat.projectId ?? '',
        userMessage: {
          id,
          role: 'user',
          parts: [{ type: 'text', text }],
          metadata: { triggerSummary: summary },
        },
      },
      { rejectIfBusy: true, beforeSend: () => admit(deps, row, chat, readAt) },
    );
    return 'delivered';
  } catch (error) {
    if (error instanceof Refused) return error.delivery;
    if (error instanceof DuplicateMessageError) {
      return (await startedAfter(deps, row.subChatId, id)) ? 'delivered' : 'not-started';
    }
    if (!(error instanceof ChatBusyError)) log.warn('[pr-watch] wake not sent:', error);
    return 'held';
  }
}
