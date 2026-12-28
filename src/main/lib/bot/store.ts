import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { BotJobState, BotRoutineInput } from '../../../shared/types/bot';
import type { ChatMode } from '../../../shared/types/chat-mode';
import { canRunBot } from '../../../shared/lib/ai-providers';
import type { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { chats, claudeCodeCredentials, subChats } from '../db/schema';
import { botJobs } from '../db/schema/bot-jobs';
import { createId } from '../db/utils';

type Db = ReturnType<typeof getDatabase>;
/** A chat of the bot's, and its one tab. */
export type BotChat = { chatId: string; subChatId: string };
export type BotJobRow = typeof botJobs.$inferSelect;
export type StoredRoutine = Required<BotRoutineInput> & {
  /** When it was last saved. Its times count from there, and so do its failures. */
  since: number;
  lastRunAt: number | null;
  /** The last due time that was let go because an earlier run was not over. */
  skippedAt: number | null;
  /** What the last run saw, in the bot's own words, for the next one to compare with. */
  note: string | null;
};

const PAUSED_KEY = 'bot.paused';
const MEMORY_KEY = 'bot.memory';
const ROUTINES_KEY = 'bot.routines';
const FULL_DAY_KEY = 'bot.fullDay';
const ENDED_SHOWN = 50;

/** States a job can still leave. */
export const OPEN_STATES: BotJobState[] = ['waiting', 'queued', 'running', 'needs_you'];

export const readPaused = (db: Db): boolean => getPreference<boolean>(db, PAUSED_KEY) ?? false;
export const savePaused = (db: Db, paused: boolean): void => setPreference(db, PAUSED_KEY, paused);
export const readMemory = (db: Db): string => getPreference<string>(db, MEMORY_KEY) ?? '';
export const saveMemory = (db: Db, text: string): void => setPreference(db, MEMORY_KEY, text);
/** One saved by an earlier Frink has no reminder or note, and one switched off there stays off. */
export const readRoutines = (db: Db): StoredRoutine[] =>
  (getPreference<(StoredRoutine & { enabled?: boolean })[]>(db, ROUTINES_KEY) ?? [])
    .filter(({ enabled }) => enabled !== false)
    .map(({ enabled: _enabled, isReminder = false, note = null, ...routine }) => ({
      ...routine,
      isReminder,
      note,
    }));
export const saveRoutines = (db: Db, routines: StoredRoutine[]): void =>
  setPreference(db, ROUTINES_KEY, routines);

/** The day, by when it began, that the owner was last told no more jobs start on. */
export const readFullDay = (db: Db): number => getPreference<number>(db, FULL_DAY_KEY) ?? 0;
export const saveFullDay = (db: Db, day: number): void => setPreference(db, FULL_DAY_KEY, day);

export function changeRoutine(db: Db, id: string, part: Partial<StoredRoutine>): void {
  saveRoutines(
    db,
    readRoutines(db).map((each) => (each.id === id ? { ...each, ...part } : each)),
  );
}

export type NewBotJob = Pick<
  BotJobRow,
  'sourceKind' | 'sourceId' | 'sourceName' | 'key' | 'title' | 'instructions'
> &
  Pick<BotJobRow, 'data' | 'apps' | 'sites' | 'files' | 'createdAt'> &
  Partial<Pick<BotJobRow, 'says' | 'preview' | 'summary' | 'endedAt'>> & {
    state: 'waiting' | 'queued' | 'done' | 'failed';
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

/** Every job that is not over, however old, as only the owner can end some; then the newest that are. */
export function shownJobs(db: Db): BotJobRow[] {
  const ended = db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.nothingNew, false), notInArray(botJobs.state, OPEN_STATES)))
    .orderBy(desc(botJobs.createdAt), desc(sql`rowid`))
    .limit(ENDED_SHOWN)
    .all();
  return [...jobsIn(db, OPEN_STATES).reverse(), ...ended];
}

/** Whether a source had a job at that time that ended only later. */
export function wasOpenAt(db: Db, sourceId: string, at: number): boolean {
  const open = and(lte(botJobs.createdAt, at), gt(botJobs.endedAt, at));
  return !!db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.sourceId, sourceId), open))
    .get();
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

/** Jobs that took an agent, or may yet; a reminder is done without having started. */
export function countJobsSince(
  db: Db,
  since: number,
  sourceKind?: BotJobRow['sourceKind'],
): number {
  const tookAgent = or(ne(botJobs.state, 'done'), isNotNull(botJobs.startedAt));
  const isKind = sourceKind && eq(botJobs.sourceKind, sourceKind);
  const row = db
    .select({ jobs: count() })
    .from(botJobs)
    .where(and(gte(botJobs.createdAt, since), tookAgent, isKind))
    .get();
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

/** A chat with one tab, both already named, on a Claude login. */
export function insertBotChat(
  db: Db,
  chat: { name: string; accountId: string | null; archivedAt: Date | null },
): BotChat {
  const { id: chatId } = db
    .insert(chats)
    .values({ ...chat, mode: 'agent', provider: 'claude-code' })
    .returning({ id: chats.id })
    .get();
  const { id: subChatId } = db
    .insert(subChats)
    .values({ chatId, name: chat.name, mode: 'agent' })
    .returning({ id: subChats.id })
    .get();
  return { chatId, subChatId };
}

/** The chat a job runs in, marked as the bot's by the job naming it. Archived from the start: no list
 * has it, and nothing but the runner carries it on after a usage limit or a restart. */
export function createJobChat(
  db: Db,
  job: Pick<BotJobRow, 'id' | 'title'>,
  accountId: string,
): BotChat {
  return db.transaction(() => {
    const ids = insertBotChat(db, { name: job.title, accountId, archivedAt: new Date() });
    db.update(botJobs).set(ids).where(eq(botJobs.id, job.id)).run();
    return ids;
  });
}

function jobOfChat(db: Db, subChatId: string) {
  return db
    .select({ state: botJobs.state, subChatId: botJobs.subChatId, provider: chats.provider })
    .from(botJobs)
    .innerJoin(chats, eq(chats.id, botJobs.chatId))
    .innerJoin(subChats, eq(subChats.chatId, chats.id))
    .where(eq(subChats.id, subChatId))
    .get();
}

/** Asked before a message is saved, so words typed in a bot chat, perhaps a password, never reach
 * the job, not even while it runs. */
export function assertNotBotChat(db: Db, subChatId: string): void {
  if (!jobOfChat(db, subChatId)) return;
  throw new Error(
    "This is the bot's chat. Answer it, or ask for a new job, in the bot's own chat.",
  );
}

/** The runner's own message: only for a job that runs, on Claude, as that is what limits its tools. */
export function botSendMode(db: Db, subChatId: string): ChatMode {
  const job = jobOfChat(db, subChatId);
  if (job?.state !== 'running' || job.subChatId !== subChatId) {
    throw new Error('This job is not running.');
  }
  if (!canRunBot(job.provider)) throw new Error('The bot only works on a Claude login.');
  return 'agent';
}

/** Whether a tab is one the bot did a job in. */
export const isJobChat = (db: Db, subChatId: string): boolean =>
  !!db.select().from(botJobs).where(eq(botJobs.subChatId, subChatId)).get();

/** Whether Frink's bot works, or worked, in this chat. */
export function isBotChat(db: Db, chatId: string): boolean {
  return !!db.select().from(botJobs).where(eq(botJobs.chatId, chatId)).get();
}
