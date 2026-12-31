import {
  extractTrailingUsageLimitText,
  type FinalPartLike,
  isUsageLimitText,
} from '../../../claude/stream-classifiers';
import { getDatabase } from '../../../db';
import { readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { answered } from '../../../limit-waits/view';
import { getLiveStreamSeed } from './registry';

/** Why a tab's last turn failed, when it did: its error, or the notice of a usage limit. The error
 * is only kept for a minute, so read it as the turn ends. */
export function turnError(subChatId: string, db = getDatabase()): string | null {
  const error = getLiveStreamSeed(subChatId).terminals.at(-1)?.error;
  const reply = readTranscriptTail(db, subChatId, 1)?.messages.at(-1);
  // SAFETY: persisted parts are UI message parts, each an object whose `type` discriminates.
  const parts = (reply?.parts ?? []) as FinalPartLike[];
  // Frink's own notes, such as how the turn's goal stands, follow what the agent said.
  return (
    error ?? extractTrailingUsageLimitText(parts.filter(({ type }) => !type.startsWith('data-')))
  );
}

/** Whether a turn that is over has yet to write how it ended, which it does a moment later. */
export const isSettling = (subChatId: string): boolean =>
  getLiveStreamSeed(subChatId).streams.some(({ status }) => status !== 'held');

/** The usage limit that ended a tab's last turn before it did anything, so that the turn can simply
 * run again later; null for any other end. Read it as the turn ends too. */
export function limitBeforeWork(
  subChatId: string,
  db = getDatabase(),
): { resetsAt: number | null } | null {
  // Until it has written its end, only the turn before it can be read.
  if (isSettling(subChatId)) return null;
  const why = turnError(subChatId, db);
  if (why === null || !isUsageLimitText(why)) return null;
  const last = readTranscriptTail(db, subChatId, 1)?.messages.at(-1);
  if (last?.role === 'assistant' && answered([last], last.id)) return null;
  const end = getLiveStreamSeed(subChatId).terminals.at(-1);
  // A reply that could not be saved is only here. Without it nobody knows what the turn did.
  if (end?.durability === 'non-durable' && !end.parts) return null;
  const unsaved = { id: subChatId, role: 'assistant' as const, parts: end?.parts ?? [] };
  if (answered([unsaved], unsaved.id)) return null;
  return { resetsAt: end?.resetsAt ?? null };
}
