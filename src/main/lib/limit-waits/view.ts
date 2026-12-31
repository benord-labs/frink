import { aiProvider } from '../../../shared/lib/ai-providers';
import { hasTurnOutput } from '../../../shared/lib/turn-output';
import {
  type LimitRecoveryKind,
  type LimitWait,
  MAX_AUTO_CARRY_ONS,
} from '../../../shared/types/limit-wait';
import { extractTrailingUsageLimitText, type FinalPartLike } from '../claude/stream-classifiers';
import { readTranscriptTail } from '../db/repos/sub-chat-messages';
import type { Message } from '../db/repos/sub-chats';
import {
  chatOfTab,
  type Db,
  deleteWaitRow,
  KEEP_AWAKE_HORIZON_MS,
  type LimitWaitDeps,
  type LimitWaitRow,
  listWaitRows,
  loginKey,
} from './store';

type TurnMessage = Pick<Message, 'id' | 'role' | 'parts'>;

/** The tab's newest messages: enough to see its last turn and anything after it. */
export function lastTurnMessages(db: Db, subChatId: string): TurnMessage[] {
  return readTranscriptTail(db, subChatId, 3)?.messages ?? [];
}

/** The message the tab's newest turn came after (its prompt, or the reply a self-started turn
 * followed) when `messageId` is that turn or is not saved yet; null once anything newer landed. */
export function turnAnchor(messages: readonly TurnMessage[], messageId: string): string | null {
  const at = messages.findIndex((message) => message.id === messageId);
  if (at !== -1 && at !== messages.length - 1) return null;
  return messages[(at === -1 ? messages.length : at) - 1]?.id ?? null;
}

/** Ids of the Continue nudges a wait on `messageId` sends. */
export const nudgePrefix = (messageId: string) => `limit-carry-on:${messageId}:`;

/** Whether the reply `messageId` answered anything; the limit notice itself is not an answer. */
export function answered(messages: readonly TurnMessage[], messageId: string): boolean {
  // SAFETY: persisted parts are UI message parts, each an object whose `type` discriminates.
  const all = (messages.find((m) => m.id === messageId)?.parts ?? []) as FinalPartLike[];
  // Frink's own notes, such as how the turn's goal stands, follow what the agent said.
  const parts = all.filter(({ type }) => !type.startsWith('data-'));
  const notice = extractTrailingUsageLimitText(parts);
  const at = parts.findLastIndex((part) => part.type === 'text' && part.text === notice);
  const answer = notice === null ? parts : parts.filter((_, index) => index !== at);
  return hasTurnOutput([{ parts: answer }]);
}

/** A wait still stopped where it was recorded: undecided (null) while a turn runs, and deleted
 * once the chat moved past it. A saved Continue nudge this wait sent is part of its turn. */
export function checkWait(row: LimitWaitRow, deps: LimitWaitDeps) {
  // A running turn is moving the chat on, and its end settles the row.
  if (deps.tabBusy(row)) return null;
  const db = deps.db();
  const chat = chatOfTab(db, row.subChatId);
  const messages = lastTurnMessages(db, row.subChatId);
  const last = messages.at(-1);
  const nudge = last?.id.startsWith(nudgePrefix(row.messageId)) ? last : null;
  const turn = nudge ? messages.slice(0, -1) : messages;
  const newest = turn.at(-1)?.id;
  if (chat && !chat.archivedAt && (newest === row.messageId || newest === row.afterId)) {
    const prompt = turn.find((m) => m.id === row.afterId && m.role === 'user') ?? null;
    return { row, chat, turn, prompt, nudge, ownLogin: loginKey(chat) === row.limitKey };
  }
  if (deleteWaitRow(db, row.subChatId)) deps.broadcast({ subChatId: row.subChatId });
  return null;
}

export type CheckedWait = NonNullable<ReturnType<typeof checkWait>>;

/** The one recovery a person would get: Retry re-sends a prompt no session answered, else
 * Continue (always, for a turn the agent started by itself). A reply cut off by Frink closing may
 * have changed things, so with no session its work is told to a new one, never sent again. */
export function recoveryKind({ row, chat, turn, prompt }: CheckedWait): LimitRecoveryKind {
  const resumable = Boolean(chat.sessionId) || row.restart !== null;
  return prompt && !(resumable && answered(turn, row.messageId)) ? 'retry' : 'continue';
}

function stateOf({ row, ownLogin }: CheckedWait): LimitWait['state'] {
  if (!ownLogin) return row.restart ? 'off' : 'moved';
  if (row.armed) return 'waiting';
  if (row.resetsAt === null && !row.restart) return 'unknown';
  return row.attempts >= MAX_AUTO_CARRY_ONS ? 'stopped' : 'off';
}

export function listWaits(deps: LimitWaitDeps, keepAwake: boolean): LimitWait[] {
  return listWaitRows(deps.db()).flatMap((row) => {
    const provider = aiProvider(row.provider)?.id;
    const wait = checkWait(row, deps);
    if (!provider || !wait) return [];
    const resumeAt = wait.ownLogin && row.armed ? row.resumeAt : null;
    return {
      chatId: wait.chat.chatId,
      subChatId: row.subChatId,
      provider,
      state: stateOf(wait),
      kind: recoveryKind(wait),
      restart: row.restart,
      resetsAt: row.resetsAt,
      resumeAt,
      keepsAwake: keepAwake && resumeAt !== null && resumeAt - deps.now() <= KEEP_AWAKE_HORIZON_MS,
    };
  });
}
