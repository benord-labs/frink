import {
  isMachineSource,
  isMachineText,
} from '../../../../../shared/lib/message-markers/person-authored';
import { readTrayLive } from '../../../../windows/tray/sources';
import { getDatabase } from '../../../db';
import { listProjectsByRecentActivity } from '../../../db/repos/projects';
import { readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { subChatActivity, subChatBusy } from '../../../mobile/domain/chat';
import { executionReady, record, text } from '../../../mobile/domain/context';
import { getLiveStreamSeed } from '../../../socket/streaming/live-stream';
import { subscribeSessionCompletions } from '../../../socket/streaming/live-stream/completion-events';
import { gatherBrief, listOpenTabs, waitLineOf, waitLines } from '../../gather';
import type { ChatSources } from '../chats';
import type { NewsSources } from '../news';

/** Enough of a chat's end to hold the person's last message and the reply to it. */
const TAIL_MESSAGES = 6;

/** What is read of a saved message to tell who wrote it. */
type SavedMessage = { metadata?: unknown };

/** Frink may have written for the person, such as to wake a chat up. */
const isMachineWritten = ({ metadata }: SavedMessage, firstWords = ''): boolean =>
  isMachineSource(text(record(metadata).source)) || isMachineText(firstWords);

/** The last prose of the newest message of each side. */
function readLast(subChatId: string) {
  const messages = readTranscriptTail(getDatabase(), subChatId, TAIL_MESSAGES)?.messages ?? [];
  const last = { person: '', reply: '' };
  for (const message of messages) {
    const saved = record(message);
    const { role, parts } = saved;
    const texts = (Array.isArray(parts) ? parts : [])
      .map(record)
      // Not its reasoning, which has text as well.
      .filter(({ type }) => type === 'text')
      .map((part) => text(part.text).trim())
      .filter(Boolean);
    const prose = texts.at(-1);
    if (role === 'user' && isMachineWritten(saved, texts[0])) continue;
    if (prose) last[role === 'user' ? 'person' : 'reply'] = prose;
  }
  return last;
}

/** The person's real chats. */
export const liveChats: ChatSources = {
  gather: () => gatherBrief(false),
  tabs: () => listOpenTabs(getDatabase()),
  projects: () => listProjectsByRecentActivity(getDatabase()),
  isWorking: (subChatId) => subChatActivity(subChatId) !== 'idle',
  waits: waitLines,
  read: readLast,
};

/** What Frink's own running chats report. */
export const liveNews: NewsSources = {
  onCompletion: subscribeSessionCompletions,
  live: () => readTrayLive(executionReady()),
  isBusy: subChatBusy,
  hasFailed: (subChatId) => getLiveStreamSeed(subChatId).terminals.at(-1)?.status === 'error',
  waitOf: waitLineOf,
};
