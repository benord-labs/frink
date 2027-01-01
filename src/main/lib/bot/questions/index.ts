import { and, eq } from 'drizzle-orm';
import { botJobs } from '../../db/schema/bot-jobs';
import {
  type BotJobRow,
  changeRoutine,
  isNewsRun,
  jobsIn,
  lookNumber,
  readRoutines,
} from '../store';
import { botHost } from '../host';
import type { BotOutcome } from '../scope';
import { asksToSend } from '../sends/setting';

type Db = ReturnType<typeof botHost.getDatabase>;
export type OpenQuestion = Pick<BotJobRow, 'id' | 'question' | 'about' | 'startedAt'>;

/** Well under what one block of an app's words may hold, so no question is cut short in it. */
const MOST_TEXT = 12_000;

/** Open questions of one task before it waits for an answer, so that they do not pile up. */
const MOST_ASKED = 3;

/** What a task asked that the owner has yet to answer, oldest first. */
export const askedBy = (id: string): BotJobRow[] =>
  jobsIn(botHost.getDatabase(), ['needs_you']).filter(({ sourceId }) => sourceId === id);

/** Whether a task waits for its owner. */
export const isHeld = (asks: BotJobRow[]): boolean =>
  asks.length >= MOST_ASKED || asks.some(holdsUp);

/** A task's time that came while it waited for the owner is not used up by that wait. */
export function noteAnswered({ id, state, sourceKind, sourceId }: BotJobRow): void {
  if (sourceKind !== 'routine') return;
  const db = botHost.getDatabase();
  const before = readRoutines(db).find((each) => each.id === sourceId)?.answeredRuns ?? [];
  // More than it can have open at a time.
  const answeredRuns = state === 'queued' ? [...before, id].slice(-5) : before;
  changeRoutine(db, sourceId, { answeredAt: botHost.now(), answeredRuns });
}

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

/** Whether a task's next run would only meet this again: a login, a check, a warning, or a message that
 * is stopped. With the choice off none is, so that run gets on with the rest. */
export const holdsUp = ({ ask, preview }: BotJobRow): boolean =>
  ask !== 'question' || (preview !== null && asksToSend(botHost.getDatabase()));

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

/** Closes the earlier questions the agent saw were settled, and the pages they were asked from. */
export function closeSettled(
  sourceId: string,
  given: OpenQuestion[],
  outcome: BotOutcome | null,
): void {
  if (!outcome || 'question' in outcome) return;
  const ids = outcome.settledQuestionIds ?? [];
  const closed = settleQuestions(botHost.getDatabase(), sourceId, given, ids, botHost.now());
  for (const { chatId } of closed) if (chatId) botHost.closeBrowser(chatId);
}
