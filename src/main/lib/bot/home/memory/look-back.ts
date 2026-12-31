import { and, desc, eq, like, notInArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { searchTranscript } from '../../../db/repos/sub-chat-messages';
import { botJobs } from '../../../db/schema/bot-jobs';
import { botHost } from '../../host';
import { isNews, OPEN_STATES } from '../../store';
import { PROOF } from '../../tools';
import { wordsIn } from '../consent';
import { readHome } from '../store';
import { stemsOf } from './words';

const WORDS_MAX = 6;
const READ = 30;
const FOUND_MAX = 8;
const BEFORE = 60;
const SNIPPET = 220;

type Said = { who: string; text: string; at: number | null };

const textPart = z.object({ type: z.literal('text'), text: z.string() });

/** Both sides of the chat; a message Frink or a task wrote is on neither. */
function saidInChat(words: string[]): Said[] {
  const db = botHost.getDatabase();
  const home = readHome(db);
  if (!home) return [];
  return searchTranscript(db, home.subChatId, words, READ).flatMap(({ message, at }) => {
    const theirs = wordsIn(message).map(({ text }) => ({ who: 'they wrote', text, at }));
    if (message.role !== 'assistant') return theirs;
    const parts = (message.parts ?? []).flatMap((part) => textPart.safeParse(part).data ?? []);
    return [...theirs, ...parts.map(({ text }) => ({ who: 'you said', text, at }))];
  });
}

/** What the owner was told of jobs that are over, and by their apps. */
function saidOfJobs(words: string[]): Said[] {
  const has = words.flatMap((each) => [
    like(botJobs.title, `%${each}%`),
    like(botJobs.summary, `%${each}%`),
  ]);
  const isOver = and(eq(botJobs.nothingNew, false), notInArray(botJobs.state, OPEN_STATES));
  return botHost
    .getDatabase()
    .select()
    .from(botJobs)
    .where(and(isOver, or(...has)))
    .orderBy(desc(botJobs.createdAt))
    .limit(READ)
    .all()
    .map((job) => ({
      who: isNews(job) ? `news from ${job.sourceName}` : `a job, ${job.state}`,
      text: [job.title, job.summary?.split(PROOF)[0]].filter(Boolean).join(': '),
      at: job.endedAt ?? job.createdAt,
    }));
}

function snippet(text: string, from: number): string {
  const line = text.replace(/\s/g, ' ');
  const start = from <= BEFORE ? 0 : line.indexOf(' ', from - BEFORE) + 1;
  const end = start + SNIPPET;
  const cut = line.slice(start, end).replace(/ +/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${cut}${end < line.length ? '…' : ''}`;
}

const dayOf = (at: number | null): string =>
  at === null
    ? 'Some time ago'
    : new Date(at).toLocaleDateString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });

/** What was said about something in the bot's chat or came of its jobs, however old: short, dated
 * lines, those with the most of the words first. */
export function findSaid(about: string): string[] {
  const long = stemsOf(about).filter((each) => each.length > 2 || /\d/.test(each));
  const words = [...new Set(long)].slice(0, WORDS_MAX);
  if (words.length === 0) return [];
  // The search finds them inside of words too; here only a word that begins so counts.
  const starts = words.map(
    (each) => new RegExp(`(?<![\\p{L}\\p{N}])${each.replaceAll('.', '\\.')}`, 'iu'),
  );
  return [...saidInChat(words), ...saidOfJobs(words)]
    .map((said) => {
      const hits = starts.map((start) => said.text.search(start)).filter((at) => at !== -1);
      return { ...said, hits };
    })
    .filter(({ hits }) => hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length || (b.at ?? 0) - (a.at ?? 0))
    .slice(0, FOUND_MAX)
    .map(({ who, text, at, hits }) => `${dayOf(at)}, ${who}: ${snippet(text, Math.min(...hits))}`);
}
