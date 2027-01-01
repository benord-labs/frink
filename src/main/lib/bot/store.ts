import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { BotJobState, BotNewsWhen, BotRoutineInput } from '../../../shared/types/bot';
import type { ChatMode } from '../../../shared/types/chat-mode';
import { canRunBot } from '../../../shared/lib/ai-providers';
import type { getDatabase } from '../db';
import { insertChatWithTab } from '../db/repos/chat-with-tab';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { chats, claudeCodeCredentials, subChats } from '../db/schema';
import { botJobs } from '../db/schema/bot-jobs';
import { createId } from '../db/utils';
import { LOOK } from './follow-ups/rules';
import { savedSkips } from './when';

type Db = ReturnType<typeof getDatabase>;
/** A chat of the bot's, and its one tab. */
export type BotChat = { chatId: string; subChatId: string };
export type BotJobRow = typeof botJobs.$inferSelect;
export type StoredRoutine = Required<BotRoutineInput> & {
  /** When it was last saved. Its times count from there, and so do its failures. */
  since: number;
  /** News told from then on starts it, for one that starts on news. A change of its work leaves it. */
  newsSince: number;
  lastRunAt: number | null;
  /** When a time of its was last let go, as it was left out or an earlier run was not over. */
  skippedAt: number | null;
  /** When the owner last answered a question of its, or put one aside. */
  answeredAt?: number;
  /** The last runs of its that went on with an answer. */
  answeredRuns?: string[];
  /** The due time that was dealt with last, for one that comes monthly or less often. */
  usedFor?: number | null;
  /** What the last run saw, in the bot's own words, for the next one to compare with. */
  note: string | null;
  /** Set for one the bot set for itself; for a look, with which one in a row it is. `asked`: a task of
   * the owner's asked for this reminder, so it comes at its time like one of theirs. */
  own?: { look?: number; asked?: boolean };
  /** When the owner wants none; none of them overlap. */
  skips?: Skip[];
  /** What was undone when they left out its newest time, until they have that back: what `skippedAt`
   * was, and the runs that were still in the queue. */
  letGo?: { at: number; skippedAt: number | null; runs: string[] };
};
/** Days as the bot writes them, wherever the computer is; `until` is the first it may come on again. */
export type Skip = { from: string; until: string };

const PAUSED_KEY = 'bot.paused';
const MEMORY_KEY = 'bot.memory';
const ROUTINES_KEY = 'bot.routines';
const ENDED_SHOWN = 50;

/** Begins the key of news, which an app names itself. No job may have such a key, so an app can use
 * one name for both. */
export const NEWS_KEY = 'frink-news:';
/** News is a job that was done when it came: its words are the summary, and the instructions, which
 * nothing runs, hold the id of the event. */
export const isNews = ({ sourceKind, key }: Pick<BotJobRow, 'sourceKind' | 'key'>): boolean =>
  sourceKind === 'app' && key.startsWith(NEWS_KEY);
/** Unlike "like", this minds capitals, as `isNews` does. */
const keyBegins = (start: string) => sql`substr(${botJobs.key}, 1, ${start.length}) = ${start}`;
const isNewsRow = sql`(${botJobs.sourceKind} = 'app' and ${keyBegins(NEWS_KEY)})`;

const RUN_KEY = 'news:';
/** The key of a task's run for one piece of news, so that each gets one run. */
export const newsRunKey = (newsId: string): string => RUN_KEY + newsId;
export const isNewsRun = ({ sourceKind, key }: Pick<BotJobRow, 'sourceKind' | 'key'>): boolean =>
  sourceKind === 'routine' && key.startsWith(RUN_KEY);

const OWN_KEY = 'own:';
const LOOK_KEY = `${OWN_KEY}look:`;
/** The key of what comes of a one-off the bot set for itself. */
export const ownKey = ({ look }: NonNullable<StoredRoutine['own']>, due: number): string =>
  look === undefined ? OWN_KEY + due : `${LOOK_KEY}${look}:${due}`;
/** Begins the key of a reminder for one time that was told. */
export const REMINDED_KEY = 'once:';
/** Whether a job is a reminder for one time that was told, whoever set it. It is over then, but what
 * it was about may not be. */
export const wasReminded = ({ sourceKind, key, startedAt, state }: BotJobRow): boolean =>
  sourceKind === 'routine' &&
  state === 'done' &&
  (key.startsWith(REMINDED_KEY) || (startedAt === null && /^own:\d+$/.test(key)));
/** Whether nobody asked for it, so that it may only come in the day and not too often. */
export const isUnasked = ({ own }: Pick<StoredRoutine, 'own'>): boolean => !!own && !own.asked;
/** Which look in a row a job is that the bot set for itself; 0 for any other. A look only reads. */
export const lookNumber = ({ sourceKind, key }: Pick<BotJobRow, 'sourceKind' | 'key'>): number =>
  sourceKind === 'routine' && key.startsWith(LOOK_KEY) ? parseInt(key.slice(LOOK_KEY.length)) : 0;

/** Whether a job browses signed in nowhere. What an app says may be a stranger's words, and one that
 * may go to any site could take there what it saw in the owner's accounts. */
export const isSignedOut = (job: Pick<BotJobRow, 'sourceKind' | 'key' | 'sites'>): boolean =>
  (isNewsRun(job) || lookNumber(job) > 0) && job.sites === 'any';

/** States a job can still leave. */
export const OPEN_STATES: BotJobState[] = ['waiting', 'queued', 'running', 'needs_you'];

export const readPaused = (db: Db): boolean => getPreference<boolean>(db, PAUSED_KEY) ?? false;
export const savePaused = (db: Db, paused: boolean): void => setPreference(db, PAUSED_KEY, paused);
export const readMemory = (db: Db): string => getPreference<string>(db, MEMORY_KEY) ?? '';
export const saveMemory = (db: Db, text: string): void => setPreference(db, MEMORY_KEY, text);
/** One saved by an earlier Frink lacks what was added since, and one switched off there stays off. */
export const readRoutines = (db: Db): StoredRoutine[] =>
  (getPreference<(StoredRoutine & { enabled?: boolean })[]>(db, ROUTINES_KEY) ?? [])
    .filter(({ enabled }) => enabled !== false)
    .map(({ enabled: _enabled, isReminder = false, note = null, ...routine }) => ({
      ...routine,
      isReminder,
      note,
      newsSince: routine.newsSince ?? routine.since,
    }));
export const saveRoutines = (db: Db, routines: StoredRoutine[]): void =>
  setPreference(db, ROUTINES_KEY, routines);
/** Left-out days were kept as moments for a while. They become the days they are here and now. */
export function renewSkips(db: Db): void {
  const saved = getPreference<{ skips?: unknown }[]>(db, ROUTINES_KEY) ?? [];
  const renewed = saved.map((each) => {
    const skips = savedSkips.safeParse(each.skips);
    return skips.success ? { ...each, skips: skips.data } : each;
  });
  if (saved.some(({ skips }) => skips)) setPreference(db, ROUTINES_KEY, renewed);
}

/** What the owner is told at most once a day: that no more jobs start, or no more on news. */
export type DayNotice = 'fullDay' | 'newsHeld';
/** The day, by when it began, that the owner was last told this. */
export const readToldDay = (db: Db, notice: DayNotice): number =>
  getPreference<number>(db, `bot.${notice}`) ?? 0;
export const saveToldDay = (db: Db, notice: DayNotice, day: number): void =>
  setPreference(db, `bot.${notice}`, day);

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
  Partial<Pick<BotJobRow, 'says' | 'preview' | 'summary' | 'endedAt' | 'waitMs' | 'dismissed'>> & {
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

/** Whether a job did nothing yet. One that met the usage limit has a chat by then, and is back as it
 * was; one that is tried again has one too, and still says how it failed. */
export const isUntouched = ({ startedAt, summary, chatId }: BotJobRow): boolean =>
  startedAt === null && (summary === null || chatId === null);

/** Frees the key of a job that did nothing. One with a chat stays, as it marks that chat as the
 * bot's. */
export function freeKey(db: Db, { id, key, chatId }: BotJobRow): void {
  const isIt = eq(botJobs.id, id);
  if (chatId === null) db.delete(botJobs).where(isIt).run();
  else
    db.update(botJobs)
      .set({ key: `${key}:${id}` })
      .where(isIt)
      .run();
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

/** Every job that is not over, however old, as only the owner can end some; then the newest that are,
 * and the newest news. An app that tells a lot pushes no result out. */
export function shownJobs(db: Db): BotJobRow[] {
  const newest = (kind: SQL) =>
    db
      .select()
      .from(botJobs)
      .where(and(eq(botJobs.nothingNew, false), notInArray(botJobs.state, OPEN_STATES), kind))
      // What a look found at night is told in the morning, and stands there then.
      .orderBy(
        desc(sql`max(${botJobs.createdAt}, ifnull(${botJobs.endedAt}, 0))`),
        desc(sql`rowid`),
      )
      .limit(ENDED_SHOWN)
      .all();
  return [...jobsIn(db, OPEN_STATES).reverse(), ...newest(not(isNewsRow)), ...newest(isNewsRow)];
}

export function countNewsSince(db: Db, appId: string, since: number): number {
  const row = db
    .select({ news: count() })
    .from(botJobs)
    .where(and(eq(botJobs.sourceId, appId), gte(botJobs.createdAt, since), isNewsRow))
    .get();
  return row?.news ?? 0;
}

const isOwn = and(eq(botJobs.sourceKind, 'routine'), keyBegins(OWN_KEY));

const BESIDE = 'beside:';
/** Where what a job met beside its own work belongs: with the app or the task the job was for. A look
 * goes with what set it, so that neither says again what the other said. */
export const besideId = ({ sourceId }: Pick<BotJobRow, 'sourceId'>): string =>
  BESIDE + (sourceId.startsWith(LOOK) ? sourceId.slice(LOOK.length) : sourceId);

export const isBeside = ({ sourceId }: Pick<BotJobRow, 'sourceId'>): boolean =>
  sourceId.startsWith(BESIDE);

/** Who the bot said since then waits for the owner, oldest first, for one app or task. */
export function besideSince(db: Db, since: number, from: string): BotJobRow[] {
  return db
    .select()
    .from(botJobs)
    .where(and(isOwn, eq(botJobs.sourceId, from), gt(botJobs.endedAt, since)))
    .orderBy(botJobs.endedAt)
    .all();
}

/** What the bot found by itself since then and gave no alert of yet, oldest first. */
export function heldSince(db: Db, since: number): BotJobRow[] {
  const isHeld = and(
    eq(botJobs.state, 'done'),
    eq(botJobs.nothingNew, false),
    eq(botJobs.dismissed, true),
  );
  return db
    .select()
    .from(botJobs)
    .where(and(isOwn, isHeld, gt(botJobs.endedAt, since)))
    .orderBy(botJobs.endedAt)
    .all();
}

/** The reminders told since then whose id begins so, oldest first. */
export function remindersTold(db: Db, idStart: string, since: number): BotJobRow[] {
  const isOfIt = sql`substr(${botJobs.sourceId}, 1, ${idStart.length}) = ${idStart}`;
  return db
    .select()
    .from(botJobs)
    .where(and(isOfIt, eq(botJobs.state, 'done'), gt(botJobs.endedAt, since)))
    .orderBy(botJobs.endedAt)
    .all();
}

const hasEnded = inArray(botJobs.state, ['done', 'failed']);

/** The owner has the chat open: notes it for what ended since they last had. */
export function noteJobsSeen(db: Db, since: number, now: number): void {
  const isNew = and(hasEnded, isNull(botJobs.seenAt), gt(botJobs.endedAt, since));
  db.update(botJobs).set({ seenAt: now }).where(isNew).run();
}

/** The owner wrote in the chat: notes it for what they saw since they last did. */
export function noteOwnerWrote(db: Db, now: number): void {
  const isNext = and(isNotNull(botJobs.seenAt), isNull(botJobs.wroteAt));
  db.update(botJobs).set({ wroteAt: now }).where(isNext).run();
}

/** What the bot told the owner since then because of what it had set for itself. */
export function countOwnToldSince(db: Db, since: number): number {
  const isTold = and(
    eq(botJobs.state, 'done'),
    eq(botJobs.nothingNew, false),
    eq(botJobs.dismissed, false),
  );
  const row = db
    .select({ told: count() })
    .from(botJobs)
    .where(and(isOwn, isTold, gt(botJobs.endedAt, since)))
    .get();
  return row?.told ?? 0;
}

/** Looks that ran since then or still will: one from before may have waited for its turn. */
export function countLooksSince(db: Db, since: number): number {
  const isLook = and(eq(botJobs.sourceKind, 'routine'), keyBegins(LOOK_KEY));
  const isSince = or(
    gte(botJobs.createdAt, since),
    gte(botJobs.startedAt, since),
    eq(botJobs.state, 'queued'),
  );
  const row = db.select({ looks: count() }).from(botJobs).where(and(isLook, isSince)).get();
  return row?.looks ?? 0;
}

/** News a task starts on that it has no run for; oldest first. */
export function newsWithoutRun(
  db: Db,
  { id, newsSince }: Pick<StoredRoutine, 'id' | 'newsSince'>,
  { appId, event }: BotNewsWhen,
): BotJobRow[] {
  const isTold = and(eq(botJobs.sourceId, appId), eq(botJobs.instructions, event), isNewsRow);
  const hasRun = sql`exists (select 1 from ${botJobs} as run where run.source_id = ${id} and run.key = ${RUN_KEY} || ${botJobs.id})`;
  return db
    .select()
    .from(botJobs)
    .where(and(isTold, gte(botJobs.createdAt, newsSince), not(hasRun)))
    .orderBy(botJobs.createdAt, sql`rowid`)
    .all();
}

/** Whether a source had a job at that time that ended only later, of those made since `from`. */
export function wasOpenAt(db: Db, sourceId: string, at: number, from = 0): boolean {
  const isFrom = and(lte(botJobs.createdAt, at), gte(botJobs.createdAt, from));
  const open = and(isFrom, gt(botJobs.endedAt, at));
  return !!db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.sourceId, sourceId), open))
    .get();
}

/** The last few runs of a routine that worked or failed, newest first. */
export function lastRuns(db: Db, routineId: string, since: number, limit: number): BotJobRow[] {
  // Words put in the chat are done without having started, and say nothing of how it runs.
  const ended = or(
    eq(botJobs.state, 'failed'),
    and(eq(botJobs.state, 'done'), isNotNull(botJobs.startedAt)),
  );
  return db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.sourceId, routineId), gte(botJobs.createdAt, since), ended))
    .orderBy(desc(botJobs.createdAt), desc(sql`rowid`))
    .limit(limit)
    .all();
}

/** The last job, news aside, that ended well between two times and names this id in its result, by
 * itself and not as a part of a longer one. The id is letters and digits only. */
export function resultNaming(db: Db, id: string, from: number, to: number) {
  const ended = and(gte(botJobs.endedAt, from), lte(botJobs.endedAt, to));
  const alone = `*[^a-zA-Z0-9]${id}[^a-zA-Z0-9]*`;
  const names = sql`' ' || ${botJobs.summary} || ' ' glob ${alone}`;
  return db
    .select()
    .from(botJobs)
    .where(and(eq(botJobs.state, 'done'), ended, names, not(isNewsRow)))
    .orderBy(desc(botJobs.endedAt))
    .get();
}

/** Jobs that took an agent, or may yet; a reminder is done without having started. `runs` counts only
 * runs of tasks: those at set times, or those on news. */
export function countJobsSince(db: Db, since: number, runs?: 'timed' | 'news'): number {
  const tookAgent = or(ne(botJobs.state, 'done'), isNotNull(botJobs.startedAt));
  const isOnNews = keyBegins(RUN_KEY);
  const isKind =
    runs && and(eq(botJobs.sourceKind, 'routine'), runs === 'news' ? isOnNews : not(isOnNews));
  const row = db
    .select({ jobs: count() })
    .from(botJobs)
    .where(and(gte(botJobs.createdAt, since), tookAgent, isKind))
    .get();
  return row?.jobs ?? 0;
}

/** What waits for the owner, and what failed since `failedSince`, unless they put it aside. They did
 * not ask for the bot's own looks, so a failed one is not their concern. */
export function jobsForBrief(db: Db, failedSince: number): BotJobRow[] {
  return jobsIn(db, ['waiting', 'needs_you', 'failed']).filter(
    ({ endedAt, dismissed, ...job }) =>
      !dismissed &&
      (job.state !== 'failed' || ((endedAt ?? 0) >= failedSince && lookNumber(job) === 0)),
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
  return insertChatWithTab(db, { ...chat, provider: 'claude-code' });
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

/** Whether the browser of a chat is signed in nowhere, as the job in it is. */
export function isSignedOutChat(db: Db, chatId: string): boolean {
  const job = db.select().from(botJobs).where(eq(botJobs.chatId, chatId)).get();
  return !!job && isSignedOut(job);
}

/** Whether Frink's bot works, or worked, in this chat. */
export function isBotChat(db: Db, chatId: string): boolean {
  return !!db.select().from(botJobs).where(eq(botJobs.chatId, chatId)).get();
}
