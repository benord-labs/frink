import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import { clip } from '../../../brief/asks';
import { listOpenTabs } from '../../../brief/open-tabs';
import { newestReplies, readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { botHost } from '../../host';
import { localTime } from '../../when';
import { wordsIn } from '../consent';
import { homeHost } from '../host';
import { asData } from './refusal';

const CHATS_LISTED = 60;
/** Whole messages are read, so no more chats than it takes. */
const CHATS_READ = 15;
const CHATS_TOLD = 10;
const MESSAGES_READ = 20;
const WROTE_TOLD = 3;
const WORDS_MAX = 200;

const timesSchema = z.object({ startedAt: z.number() }).optional().catch(undefined);

type Wrote = { at: number | null; words: string };

/** What the owner wrote in a chat, newest first. Only replies keep a time, and not every one does, so
 * a message has that of the reply to it. For the newest, `changedAt` of the chat makes up for it. */
function wroteIn(subChatId: string, changedAt: number): Wrote[] {
  const messages = readTranscriptTail(botHost.getDatabase(), subChatId, MESSAGES_READ)?.messages;
  const wrote: Wrote[] = [];
  let at: number | null = changedAt;
  for (const message of (messages ?? []).toReversed()) {
    if (message.role === 'assistant') {
      const startedAt = timesSchema.parse(message.metadata)?.startedAt;
      at = startedAt ?? (wrote.length === 0 ? changedAt : null);
    }
    const words = wordsIn(message).map(({ text }) => text);
    if (words.length > 0) wrote.push({ at, words: clip(words.join('\n'), WORDS_MAX) });
  }
  return wrote;
}

async function standsNow(subChatId: string): Promise<string> {
  if (homeHost.isAsking(subChatId)) return 'waits for the owner';
  if (await homeHost.isMidWork(subChatId)) return 'working';
  const newest = newestReplies(botHost.getDatabase(), [subChatId]).get(subChatId);
  if (!newest) return 'unknown';
  const read = homeHost.isUnread(subChatId, newest) ? 'not read yet' : 'read';
  return `${newest.failed ? 'stopped early' : 'answered'}, ${read}`;
}

/** What the owner was doing in Frink: the chats they last wrote in themselves. */
export async function theirChats(): Promise<string> {
  const db = botHost.getDatabase();
  const tabs = listOpenTabs(db);
  const own = tabs.find(({ isBotHome }) => isBotHome);
  const theirs: Array<(typeof tabs)[number] & { wrote: Wrote[] }> = [];
  for (const tab of tabs.slice(0, CHATS_LISTED)) {
    if (theirs.length === CHATS_READ) break;
    if (tab.isBotHome) continue;
    const wrote = wroteIn(tab.id, tab.at);
    if (wrote.length > 0) theirs.push({ ...tab, wrote });
    // Frink goes on between two chats.
    await setImmediate();
  }
  const newest = theirs
    .sort((a, b) => (b.wrote[0]?.at ?? 0) - (a.wrote[0]?.at ?? 0))
    .slice(0, CHATS_TOLD);
  const told = await Promise.all(
    newest.map(async ({ id, chat, project, accountId, provider, wrote }) => {
      // What is written with one login is not passed on to another.
      const isSameLogin = accountId === own?.accountId && provider === own?.provider;
      return {
        chat,
        project,
        theyWrote: wrote.slice(0, WROTE_TOLD).map(({ at, words }) => ({
          at: at === null ? 'unknown' : localTime(at),
          words: isSameLogin ? words : 'Not shown to you: that chat uses another login.',
        })),
        now: await standsNow(id),
      };
    }),
  );
  return `${JSON.stringify({ now: localTime(botHost.now()) })}\n${asData(JSON.stringify(told))}`;
}
