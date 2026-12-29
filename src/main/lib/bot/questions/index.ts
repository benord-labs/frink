import { and, eq } from 'drizzle-orm';
import { botJobs } from '../../db/schema/bot-jobs';
import { type BotJobRow, jobsIn } from '../store';
import type { botHost } from '../host';

type Db = ReturnType<typeof botHost.getDatabase>;
export type OpenQuestion = Pick<BotJobRow, 'id' | 'question' | 'startedAt'>;

/** Well under what one block of an app's words may hold, so no question is cut short in it. */
const MOST_TEXT = 12_000;

/** Only whole questions the bot will read: it may not settle one it never saw. */
function thatFit(questions: OpenQuestion[]): OpenQuestion[] {
  let left = MOST_TEXT;
  return questions.filter(({ id, question }) => {
    const size = JSON.stringify({ id, question }).length;
    if (size > left) return false;
    left -= size;
    return true;
  });
}

/** A snapshot of earlier questions from this app, kept for this turn alone. */
export function openQuestions(db: Db, job: BotJobRow): OpenQuestion[] {
  if (job.sourceKind !== 'app') return [];
  const earlier = jobsIn(db, ['needs_you'])
    .filter(
      (other) =>
        other.sourceKind === 'app' &&
        other.sourceId === job.sourceId &&
        other.id !== job.id &&
        other.createdAt <= job.createdAt &&
        other.ask === 'question',
    )
    .map(({ id, question, startedAt }) => ({ id, question, startedAt }));
  return thatFit(earlier);
}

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
        reply: null,
        endedAt: at,
      })
      .where(
        and(
          eq(botJobs.id, id),
          eq(botJobs.sourceKind, 'app'),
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
