import { createHash } from 'node:crypto';
import { eq, isNull } from 'drizzle-orm';
import type { BriefReplyKey } from '../../../shared/types/brief';
import { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import type { NewestReply } from '../db/repos/sub-chat-messages';
import { chats, subChats } from '../db/schema';

const ROWS_KEY = 'brief.rows';
const CLOSED_KEY = 'brief.closedAt';
const NOT_NEEDED_KEY = 'brief.unfinishedNotNeeded';
const AGENT_WORKTREES_KEY = 'brief.agentWorktrees';
const PLAIN_WORDS_KEY = 'brief.plainWords';
const CATCH_UP_KEY = 'brief.catchUp';
const LEFT_OUT_KEY = 'brief.leftOut';
const TALK_ACCEPTED_KEY = 'talk.accepted';

/** A row's plain-words text. */
export type WrittenLine = { title: string; why: string | null; options: string[] };
/** What the brief remembers about a tab, for the reply `textHash` names and no later one. */
export type StoredRow = { textHash: string; line?: WrittenLine; dismissed?: true };

export const hashText = (text: string) =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);

export const replyKey = ({ messageId, text }: NewestReply): BriefReplyKey => ({
  messageId,
  textHash: hashText(text),
});

export function readStoredRows(): Record<string, StoredRow> {
  return getPreference<Record<string, StoredRow>>(getDatabase(), ROWS_KEY) ?? {};
}

/** Adds to what each tab's row remembers, dropping tabs whose chat was archived or deleted. */
export function storeRows(updates: Array<StoredRow & { subChatId: string }>): void {
  const db = getDatabase();
  const rows = new Map(Object.entries(readStoredRows()));
  for (const { subChatId, ...update } of updates) {
    const known = rows.get(subChatId);
    rows.set(subChatId, known?.textHash === update.textHash ? { ...known, ...update } : update);
  }
  const open = db
    .select({ id: subChats.id })
    .from(subChats)
    .innerJoin(chats, eq(chats.id, subChats.chatId))
    .where(isNull(chats.archivedAt))
    .all();
  const kept = open.flatMap(({ id }) => {
    const row = rows.get(id);
    return row ? [[id, row] as const] : [];
  });
  setPreference(db, ROWS_KEY, Object.fromEntries(kept));
}

export const readClosedAt = () => getPreference<number>(getDatabase(), CLOSED_KEY);
export const saveClosedAt = (at: number) => setPreference(getDatabase(), CLOSED_KEY, at);

/** Unfinished work the person does not need, by its row key: the state it was in when they said so. */
export const readNotNeeded = () =>
  getPreference<Record<string, string>>(getDatabase(), NOT_NEEDED_KEY) ?? {};
export const saveNotNeeded = (key: string, state: string) =>
  setPreference(getDatabase(), NOT_NEEDED_KEY, { ...readNotNeeded(), [key]: state });

/** Worktrees agents made with their own git commands: each path, and the chat that made it. */
export const readAgentWorktrees = () =>
  getPreference<Record<string, string>>(getDatabase(), AGENT_WORKTREES_KEY) ?? {};
export const saveAgentWorktrees = (worktrees: Record<string, string>) =>
  setPreference(getDatabase(), AGENT_WORKTREES_KEY, worktrees);

export const readPlainWords = () => getPreference<boolean>(getDatabase(), PLAIN_WORDS_KEY) ?? true;
export const savePlainWords = (on: boolean) => setPreference(getDatabase(), PLAIN_WORDS_KEY, on);

/** Whether coming back after a while away brings a recap by itself. */
export const readCatchUp = () => getPreference<boolean>(getDatabase(), CATCH_UP_KEY) ?? true;
export const saveCatchUp = (on: boolean) => setPreference(getDatabase(), CATCH_UP_KEY, on);

/** Chats the person keeps out of recaps, by id. */
export const readLeftOut = () => getPreference<string[]>(getDatabase(), LEFT_OUT_KEY) ?? [];
export const saveLeftOut = (chatId: string, leftOut: boolean) => {
  const others = readLeftOut().filter((id) => id !== chatId);
  setPreference(getDatabase(), LEFT_OUT_KEY, leftOut ? [...others, chatId] : others);
};

/** Whether the person has read what Talk sends to Claude, and agreed to it. */
export const readTalkAccepted = () =>
  getPreference<boolean>(getDatabase(), TALK_ACCEPTED_KEY) ?? false;
export const saveTalkAccepted = () => setPreference(getDatabase(), TALK_ACCEPTED_KEY, true);
