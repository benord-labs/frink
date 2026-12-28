import { and, count, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { BotJob, BotJobState, BotRoutine } from '../../../shared/types/bot';
import { canRunBot } from '../../../shared/lib/ai-providers';
import type { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { chats, claudeCodeCredentials, subChats } from '../db/schema';
import { botJobs } from '../db/schema/bot-jobs';
import { createId } from '../db/utils';

type Db = ReturnType<typeof getDatabase>;
export type BotJobRow = typeof botJobs.$inferSelect;
/** `since`: when it was last saved. Its times count from there, and so do its failures. */
export type StoredRoutine = Omit<BotRoutine, 'nothingNew' | 'retryAt'> & { since: number };

const PAUSED_KEY = 'bot.paused';
const MEMORY_KEY = 'bot.memory';
const ROUTINES_KEY = 'bot.routines';
const JOBS_SHOWN = 50;

/** States a job can still leave. */
export const OPEN_STATES: BotJobState[] = ['waiting', 'queued', 'running', 'needs_you'];

export const readPaused = (db: Db): boolean => getPreference<boolean>(db, PAUSED_KEY) ?? false;
export const savePaused = (db: Db, paused: boolean): void => setPreference(db, PAUSED_KEY, paused);
export const readMemory = (db: Db): string => getPreference<string>(db, MEMORY_KEY) ?? '';
export const saveMemory = (db: Db, text: string): void => setPreference(db, MEMORY_KEY, text);
export const readRoutines = (db: Db): StoredRoutine[] =>
  getPreference<StoredRoutine[]>(db, ROUTINES_KEY) ?? [];
export const saveRoutines = (db: Db, routines: StoredRoutine[]): void =>
  setPreference(db, ROUTINES_KEY, routines);

export function toJob(row: BotJobRow): BotJob {
  const { sourceKind, sourceId, sourceName: name } = row;
  return {
    id: row.id,
    from:
      sourceKind === 'app'
        ? { kind: 'app', appId: sourceId, name }
        : { kind: 'routine', routineId: sourceId, name },
    title: row.title,
    state: row.state,
    summary: row.summary,
    question: row.question,
    ask: row.ask,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    subChatId: row.subChatId,
  };
}

export type NewBotJob = Pick<
  BotJobRow,
  'sourceKind' | 'sourceId' | 'sourceName' | 'key' | 'title' | 'instructions'
> &
  Pick<BotJobRow, 'data' | 'apps' | 'sites' | 'files' | 'createdAt'> & {
    state: 'waiting' | 'queued';
  };

export function insertJob(db: Db, job: NewBotJob): BotJobRow {
  return db
    .insert(botJobs)
    .values({ ...job, id: createId() })
    .returning()
    .get();
}

export function getJob(db: Db, id: string): BotJobRow | undefined {
  return db.select().from(botJobs).where(eq(botJobs.id, id)).get();
}

export function findJobByKey(db: Db, sourceId: string, key: string): BotJobRow | undefined {
  return db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.sourceId, sourceId), eq(botJobs.key, key)))
    .get();
}

/** Changes a job that is still in one of `from`; undefined when it has moved on. */
export function moveJob(
  db: Db,
  id: string,
  from: BotJobState[],
  change: Partial<BotJobRow>,
): BotJobRow | undefined {
  return db
    .update(botJobs)
    .set(change)
    .where(and(eq(botJobs.id, id), inArray(botJobs.state, from)))
    .returning()
    .get();
}

/** Oldest first. */
export function jobsIn(db: Db, states: BotJobState[]): BotJobRow[] {
  return db
    .select()
    .from(botJobs)
    .where(inArray(botJobs.state, states))
    .orderBy(botJobs.createdAt, sql`rowid`)
    .all();
}

export function newestJobs(db: Db): BotJobRow[] {
  return db
    .select()
    .from(botJobs)
    .where(eq(botJobs.nothingNew, false))
    .orderBy(desc(botJobs.createdAt), desc(sql`rowid`))
    .limit(JOBS_SHOWN)
    .all();
}

/** The last few runs of a routine that worked or failed, newest first. */
export function lastRuns(db: Db, routineId: string, since: number, limit: number): BotJobRow[] {
  const ended = inArray(botJobs.state, ['done', 'failed']);
  return db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.sourceId, routineId), gte(botJobs.createdAt, since), ended))
    .orderBy(desc(botJobs.createdAt), desc(sql`rowid`))
    .limit(limit)
    .all();
}

export function countJobsSince(db: Db, since: number): number {
  const row = db.select({ jobs: count() }).from(botJobs).where(gte(botJobs.createdAt, since)).get();
  return row?.jobs ?? 0;
}

/** What waits for the owner, and what failed since `failedSince`, unless they put it aside. */
export function jobsForBrief(db: Db, failedSince: number): BotJobRow[] {
  return jobsIn(db, ['waiting', 'needs_you', 'failed']).filter(
    ({ state, endedAt, dismissed }) =>
      !dismissed && (state !== 'failed' || (endedAt ?? 0) >= failedSince),
  );
}

export function dismissJob(db: Db, id: string): void {
  db.update(botJobs).set({ dismissed: true }).where(eq(botJobs.id, id)).run();
}

/** The Claude login jobs run on: the default one, else any. Null without one. */
export function claudeLogin(db: Db): string | null {
  const row = db
    .select({ id: claudeCodeCredentials.id })
    .from(claudeCodeCredentials)
    .where(eq(claudeCodeCredentials.type, 'claude-code'))
    .orderBy(desc(claudeCodeCredentials.isDefault))
    .get();
  return row?.id ?? null;
}

/** The chat a job runs in, marked as the bot's by the job naming it. Archived from the start: no list
 * has it, and nothing but the runner carries it on after a usage limit or a restart. */
export function createJobChat(
  db: Db,
  job: Pick<BotJobRow, 'id' | 'title'>,
  accountId: string,
): { chatId: string; subChatId: string } {
  return db.transaction(() => {
    const chat = db
      .insert(chats)
      .values({
        name: job.title,
        mode: 'agent',
        archivedAt: new Date(),
        accountId,
        provider: 'claude-code',
      })
      .returning({ id: chats.id })
      .get();
    const subChat = db
      .insert(subChats)
      .values({ chatId: chat.id, name: job.title, mode: 'agent' })
      .returning({ id: subChats.id })
      .get();
    const ids = { chatId: chat.id, subChatId: subChat.id };
    db.update(botJobs).set(ids).where(eq(botJobs.id, job.id)).run();
    return ids;
  });
}

/** A bot chat takes a turn only while its job runs, on Claude: that is what limits its tools. Asked
 * before a message is saved, so words typed there, perhaps a password, never reach the job. */
export function assertBotMayWork(db: Db, subChatId: string): void {
  const job = db
    .select({ state: botJobs.state, subChatId: botJobs.subChatId, provider: chats.provider })
    .from(botJobs)
    .innerJoin(chats, eq(chats.id, botJobs.chatId))
    .innerJoin(subChats, eq(subChats.chatId, chats.id))
    .where(eq(subChats.id, subChatId))
    .get();
  if (!job) return;
  if (job.state !== 'running' || job.subChatId !== subChatId) {
    throw new Error("This is the bot's chat. Answer it, or ask for a new job, on the Bot page.");
  }
  if (!canRunBot(job.provider)) throw new Error('The bot only works on a Claude login.');
}
