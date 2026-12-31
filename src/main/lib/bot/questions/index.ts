import { and, eq } from 'drizzle-orm';
import { botJobs } from '../../db/schema/bot-jobs';
import { type BotJobRow, isNewsRun, jobsIn, lookNumber } from '../store';
import type { botHost } from '../host';

type Db = ReturnType<typeof botHost.getDatabase>;
export type OpenQuestion = Pick<BotJobRow, 'id' | 'question' | 'about' | 'startedAt'>;

/** Well under what one block of an app's words may hold, so no question is cut short in it. */
const MOST_TEXT = 12_000;

/** One question as the bot reads it. */
export const questionText = ({ id, question, about }: OpenQuestion): string =>
  JSON.stringify({ id, question, about: about ?? undefined });

/** Only whole questions the bot will read: it may not settle one it never saw. */
function thatFit(questions: OpenQuestion[]): OpenQuestion[] {
  let left = MOST_TEXT;
  return questions.filter((each) => {
    const size = questionText(each).length;
    if (size > left) return false;
    left -= size;
    return true;
  });
}

/** A snapshot of earlier questions from this app or task, kept for this turn alone. What a task does on
 * an app's news stands by itself, and so does a look: closing its question would alert the owner. */
export function openQuestions(db: Db, job: BotJobRow): OpenQuestion[] {
  if (isNewsRun(job) || lookNumber(job) > 0) return [];
  const earlier = jobsIn(db, ['needs_you'])
    .filter(
      (other) =>
        other.sourceKind === job.sourceKind &&
        other.sourceId === job.sourceId &&
        other.id !== job.id &&
        other.createdAt <= job.createdAt &&
        other.ask === 'question',
    )
    .map(({ id, question, about, startedAt }) => ({ id, question, about, startedAt }));
  return thatFit(earlier);
}

/** Whether another job of the same app or task waits for the owner's answer about the same thing. */
export const isAsked = (db: Db, { id, sourceId }: BotJobRow, about: string): boolean =>
  jobsIn(db, ['needs_you']).some(
    (other) => other.sourceId === sourceId && other.id !== id && other.about === about,
  );

/** Ends only the very asks this turn was given. No answer or new turn is made. */
export function settleQuestions(
  db: Db,
  sourceId: string,
  offered: OpenQuestion[],
  ids: string[],
  at: number,
): BotJobRow[] {
  const wanted = new Set(ids);
  return offered.flatMap(({ id, question, startedAt }) => {
    if (!wanted.has(id) || question === null || startedAt === null) return [];
    return db
      .update(botJobs)
      .set({
        state: 'done',
        summary: `Already settled: ${question}`,
        question: null,
        ask: null,
        about: null,
        reply: null,
        endedAt: at,
        dismissed: true,
      })
      .where(
        and(
          eq(botJobs.id, id),
          eq(botJobs.sourceId, sourceId),
          eq(botJobs.state, 'needs_you'),
          eq(botJobs.ask, 'question'),
          eq(botJobs.question, question),
          eq(botJobs.startedAt, startedAt),
        ),
      )
      .returning()
      .all();
  });
}
