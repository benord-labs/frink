import { and, desc, eq, gte, isNotNull, lte, not, sql } from 'drizzle-orm';
import { clip } from '../../brief/asks';
import { subChats } from '../../db/schema';
import { botJobs } from '../../db/schema/bot-jobs';
import { botHost } from '../host';
import { type BotJobRow, isNews, NEWS_KEY, SETTLED } from '../store';
import { PROOF } from '../tools';

type Db = ReturnType<typeof botHost.getDatabase>;

/** What was found longer ago is seldom still so. */
const KNOWN_MS = 14 * 86_400_000;
const KNOWN_MAX = 160;

/** Long and mostly digits, so that the name of a model is not taken for one. */
const isId = (part: string): boolean =>
  part.length >= 10 && part.replace(/\D/g, '').length * 2 >= part.length;

/** The ids in the key an app gave its news. Only the key is read: the rest may be a stranger's words,
 * and two things that merely sound alike must never count as one. */
const idsIn = (key: string): string[] =>
  key
    .slice(NEWS_KEY.length)
    .split(/[^a-z\d]+/i)
    .filter(isId);

/** When a job found what it says: a look from the night gets a later end once the owner is told, but
 * the last words in its own chat stay as old as they are. */
const foundAt = sql<number>`min(${botJobs.endedAt}, coalesce((select ${subChats.updatedAt} * 1000 from ${subChats} where ${subChats.id} = ${botJobs.subChatId}), ${botJobs.endedAt}))`;

/** What the last job that ran and ended well between two times says, if it names this id by itself and
 * not as a part of a longer one. The id is letters and digits only. Words put in the chat without a
 * run, such as a reminder, tell of nothing that was found. */
function resultNaming(db: Db, id: string, from: number, to: number) {
  const ran = and(eq(botJobs.state, 'done'), isNotNull(botJobs.startedAt));
  const isSettled = sql`substr(${botJobs.summary}, 1, ${SETTLED.length}) = ${SETTLED}`;
  const alone = `*[^a-zA-Z0-9]${id}[^a-zA-Z0-9]*`;
  const names = sql`' ' || ${botJobs.summary} || ' ' glob ${alone}`;
  return db
    .select({ summary: botJobs.summary, at: foundAt })
    .from(botJobs)
    .where(and(ran, not(isSettled), names, gte(foundAt, from), lte(foundAt, to)))
    .orderBy(desc(foundAt))
    .get();
}

/** What the bot itself last found about the very thing an app's news is about, in its own words;
 * null when it knows nothing of it. */
export function foundBefore(news: BotJobRow): string | null {
  if (!isNews(news)) return null;
  const { key, createdAt } = news;
  const [found] = idsIn(key)
    .flatMap((id) => resultNaming(botHost.getDatabase(), id, createdAt - KNOWN_MS, createdAt) ?? [])
    .toSorted((a, b) => b.at - a.at);
  if (!found?.summary) return null;
  const day = new Date(found.at).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
  return `What I last found, ${day}: ${clip(found.summary.split(PROOF)[0], KNOWN_MAX)}`;
}
