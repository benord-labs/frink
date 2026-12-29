import {
  extractTrailingUsageLimitText,
  type FinalPartLike,
} from '../../../claude/stream-classifiers';
import { getDatabase } from '../../../db';
import { readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { getLiveStreamSeed } from './registry';

/** Why a tab's last turn failed, when it did: its error, or the notice of a usage limit. The error
 * is only kept for a minute, so read it as the turn ends. */
export function turnError(subChatId: string): string | null {
  const error = getLiveStreamSeed(subChatId).terminals.at(-1)?.error;
  const reply = readTranscriptTail(getDatabase(), subChatId, 1)?.messages.at(-1);
  // SAFETY: persisted parts are UI message parts, each an object whose `type` discriminates.
  const parts = (reply?.parts ?? []) as FinalPartLike[];
  // Frink's own notes, such as how the turn's goal stands, follow what the agent said.
  return (
    error ?? extractTrailingUsageLimitText(parts.filter(({ type }) => !type.startsWith('data-')))
  );
}
