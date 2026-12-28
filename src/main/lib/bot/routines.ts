import { randomUUID } from 'node:crypto';
import type {
  BotNewsWhen,
  BotRoutineInput,
  BotRoutineWhen,
  BotTask,
} from '../../../shared/types/bot';
import { findApp, tellsOf } from '../apps/installed';
import { botHost } from './host';
import { ON_NEWS, REPEATS } from './prompt';
import { dayHasRoom, startOfToday, takeJob, tellOnceToday } from './requests';
import { botChanged, cancelJob, openedAt, tellOwner } from './runner';
import {
  changeRoutine,
  countJobsSince,
  deleteJob,
  findJobByKey,
  insertJob,
  jobsIn,
  lastRuns,
  type NewBotJob,
  newsRunKey,
  newsWithoutRun,
  OPEN_STATES,
  readPaused,
  readRoutines,
  saveRoutines,
  type StoredRoutine,
  wasOpenAt,
} from './store';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;
/** A time missed for longer than this is let go. */
const MAX_LATE_MS = 12 * HOUR_MS;
const FAILURES_BEFORE_WAIT = 3;
/** Tasks that repeat leave the rest of the day to apps and to what the owner asks for once. */
const REPEATS_A_DAY = 40;
const MISSED = 'Frink was closed or I was asleep when this was due.';
/** A reminder this late says so. */
const LATE_MS = 5 * MINUTE_MS;
const LATE = 'Sorry, this is late:';

type TimeOfDay = Extract<BotRoutineWhen, { time: string }>;

/** The time of day a routine starts nearest to now, in local time: the last one, or the next. */
function timeOfDay({ kind, time }: TimeOfDay, now: number, side: 'last' | 'next'): number {
  const [hours, minutes] = time.split(':').map(Number);
  const step = side === 'last' ? -1 : 1;
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  const isOnSide = () => (side === 'last' ? at.getTime() <= now : at.getTime() > now);
  const isWeekend = () => at.getDay() === 0 || at.getDay() === 6;
  while (!isOnSide() || (kind === 'weekdays' && isWeekend())) at.setDate(at.getDate() + step);
  return at.getTime();
}

/** The newest time a routine should have started; null while none has come since it was saved. */
function dueTime({ when, since }: StoredRoutine, now: number): number | null {
  if (when.kind === 'event') return null;
  if (when.kind === 'once') return when.at <= now ? when.at : null;
  if (when.kind !== 'every') {
    const due = timeOfDay(when, now, 'last');
    return due > since ? due : null;
  }
  const step = when.minutes * MINUTE_MS;
  const times = Math.floor((now - since) / step);
  return times > 0 ? since + times * step : null;
}

/** Null for one that starts on an app's news. */
function nextTime({ when, since }: StoredRoutine, now: number): number | null {
  if (when.kind === 'event') return null;
  if (when.kind === 'once') return when.at;
  if (when.kind !== 'every') return timeOfDay(when, now, 'next');
  const step = when.minutes * MINUTE_MS;
  return since + (Math.floor((now - since) / step) + 1) * step;
}

/** After three failures in a row a routine waits an hour, then four; null while it need not wait. */
function retryAt({ id, since }: StoredRoutine): number | null {
  const runs = lastRuns(botHost.getDatabase(), id, since, FAILURES_BEFORE_WAIT + 1);
  const worked = runs.findIndex(({ state }) => state === 'done');
  const failures = worked === -1 ? runs.length : worked;
  if (failures < FAILURES_BEFORE_WAIT) return null;
  const wait = failures > FAILURES_BEFORE_WAIT ? 4 * HOUR_MS : HOUR_MS;
  const at = (runs[0].endedAt ?? 0) + wait;
  return at > botHost.now() ? at : null;
}

/** Whether the app may tell the owner this now. Only then does it start a task. */
export const isTold = ({ appId, event }: BotNewsWhen): boolean =>
  tellsOf(findApp(appId)?.local?.bot).has(event);

/** What a task waits for, in plain words. */
function whenSays(when: BotNewsWhen): string {
  const app = findApp(when.appId);
  if (!app) return 'Its app is gone';
  const words = new Map(Object.entries(app.local?.bot?.tells ?? {})).get(when.event);
  if (words === undefined) return `${app.name} doesn’t tell this anymore`;
  return `When ${app.name} says: ${words}${isTold(when) ? '' : ' (turned off)'}`;
}

/** What the bot will do by itself, soonest first. It tells what it was asked to also while asleep. */
export function comingUp(): BotTask[] {
  const db = botHost.getDatabase();
  const isPaused = readPaused(db);
  const tasks = readRoutines(db).map((routine): BotTask => {
    const { id, name: title, instructions, when, sites, appIds, isReminder, lastRunAt } = routine;
    const task = { id, title, instructions, when, sites, appIds, isReminder, lastRunAt };
    if (when.kind === 'event') return { ...task, whenSays: whenSays(when), nextAt: null };
    const next = Math.max(nextTime(routine, botHost.now()) ?? 0, retryAt(routine) ?? 0);
    return { ...task, nextAt: isReminder || !isPaused ? next : null };
  });
  return tasks.sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
}

/** What a run is told of the other runs its task has. */
const ENDS: Record<BotRoutineWhen['kind'], string> = {
  daily: REPEATS,
  weekdays: REPEATS,
  every: REPEATS,
  once: '',
  event: ON_NEWS,
};

function jobOf(routine: StoredRoutine, key: string): Omit<NewBotJob, 'createdAt'> {
  return {
    sourceKind: 'routine',
    sourceId: routine.id,
    sourceName: routine.name,
    key,
    title: routine.name,
    instructions: routine.instructions + ENDS[routine.when.kind],
    data: routine.note,
    // One of its apps may have been removed since.
    apps: routine.appIds.flatMap((appId) => (findApp(appId) ? [{ appId, tools: null }] : [])),
    sites: routine.sites,
    files: [],
    state: 'queued',
  };
}

function remove(id: string): void {
  const db = botHost.getDatabase();
  saveRoutines(
    db,
    readRoutines(db).filter((routine) => routine.id !== id),
  );
}

/** Its time was used: a one-off is over with it. */
function spendTime({ id, when }: StoredRoutine): void {
  if (when.kind === 'once') remove(id);
  else changeRoutine(botHost.getDatabase(), id, { lastRunAt: botHost.now() });
}

/** Puts what came of a routine in the chat without a run, and tells the owner. News does not disturb
 * them while the bot is asleep, so neither does what starts on it. */
function settleAtOnce(
  routine: StoredRoutine,
  key: string,
  state: 'done' | 'failed',
  summary: string,
) {
  spendTime(routine);
  const db = botHost.getDatabase();
  const now = botHost.now();
  const job = insertJob(db, {
    ...jobOf(routine, key),
    createdAt: now,
    endedAt: now,
    state,
    summary,
  });
  if (routine.when.kind !== 'event' || !readPaused(db)) tellOwner(job);
  botChanged();
}

const isBusy = (id: string): boolean =>
  jobsIn(botHost.getDatabase(), OPEN_STATES).some(({ sourceId }) => sourceId === id);

/** Whether a run was not over at that time, though it may be by now. None was while Frink was closed. */
const wasBusy = (id: string, at: number): boolean =>
  at > openedAt() && wasOpenAt(botHost.getDatabase(), id, at);

/** The runs of a routine that have not started. */
const notStarted = (id: string): string[] =>
  jobsIn(botHost.getDatabase(), ['queued'])
    .filter(({ sourceId, chatId }) => sourceId === id && chatId === null)
    .map((job) => job.id);

/** The owner changed or deleted the routine these were for. */
function dropQueued(id: string): void {
  for (const run of notStarted(id)) cancelJob(run);
}

/** Why a one-off was never done. */
function whyMissed(id: string): string {
  if (isBusy(id)) return 'Its last run was still open when this was due, so I didn’t start it.';
  return dayHasRoom() ? MISSED : 'I had done all my jobs for the day when this was due.';
}

/** Tells the owner what they wanted to be reminded of; one for a single time is told however late. */
function remind(routine: StoredRoutine, due: number): void {
  const late = botHost.now() - due;
  if (late > MAX_LATE_MS && routine.when.kind !== 'once') return;
  const words = late > LATE_MS ? `${LATE} ${routine.instructions}` : routine.instructions;
  settleAtOnce(routine, dueKey(due), 'done', words);
}

/** Starts a routine that is due, unless its last run is still open or the day is full. */
function startDue(routine: StoredRoutine, due: number): void {
  const { id, when } = routine;
  const isOnce = when.kind === 'once';
  if (isBusy(id) || (!isOnce && wasBusy(id, due))) {
    // A one-off has no later time, so it waits for its turn instead.
    if (isOnce) return;
    changeRoutine(botHost.getDatabase(), id, { skippedAt: due });
    botChanged();
  } else if (isOnce ? dayHasRoom() : timedHasRoom()) {
    spendTime(routine);
    takeJob(jobOf(routine, dueKey(due)));
  }
}

/** Starts a task once for each time its app told the news, oldest first. What a full day or a run of
 * failures holds back stays without a run, so a later look finds it. */
function runOnNews(routine: StoredRoutine, when: BotNewsWhen): void {
  if (!isTold(when)) return;
  const isHeld = !routine.isReminder && retryAt(routine) !== null;
  if (isHeld) return;
  for (const { id, summary, data } of newsWithoutRun(botHost.getDatabase(), routine, when)) {
    const key = newsRunKey(id);
    if (routine.isReminder) settleAtOnce(routine, key, 'done', routine.instructions);
    else if (newsHasRoom(routine)) {
      spendTime(routine);
      takeJob({ ...jobOf(routine, key), says: summary, data });
    } else return;
  }
}

/** Starts what waits for an app's news, right after it told some. Asleep, the runs wait in line. */
export function startOnNews(appId: string): void {
  for (const routine of readRoutines(botHost.getDatabase())) {
    const { when } = routine;
    if (when.kind === 'event' && when.appId === appId) runOnNews(routine, when);
  }
}

/** A changed task goes on with the news it has not begun on. Without their runs, it is found again. */
function restartOnNews(routine: StoredRoutine, when: BotNewsWhen): void {
  for (const run of notStarted(routine.id)) {
    cancelJob(run);
    deleteJob(botHost.getDatabase(), run);
  }
  runOnNews(routine, when);
}

/** Once an app may not tell some news anymore, the tasks on it let go of what they had not begun: it
 * would be old by the time it may again. */
export function dropUntold(): void {
  const db = botHost.getDatabase();
  for (const { id, when } of readRoutines(db)) {
    if (when.kind !== 'event' || isTold(when)) continue;
    dropQueued(id);
    changeRoutine(db, id, { newsSince: botHost.now() });
  }
}

const dueKey = (due: number): string => `due:${due}`;

/** Does what a routine is due for, once: the due time is the job's key. */
function checkRoutine(routine: StoredRoutine): void {
  const now = botHost.now();
  const { id, when, skippedAt, isReminder } = routine;
  if (when.kind === 'event') return runOnNews(routine, when);
  const due = dueTime(routine, now);
  if (due === null || due <= (skippedAt ?? 0)) return;
  if (findJobByKey(botHost.getDatabase(), id, dueKey(due))) return;
  if (isReminder) return remind(routine, due);
  if (now - due <= MAX_LATE_MS) {
    if (retryAt(routine) === null) startDue(routine, due);
    // Told, since no later time makes up for it.
  } else if (when.kind === 'once') settleAtOnce(routine, dueKey(due), 'failed', whyMissed(id));
}

/** Starts every routine that is due. Of the times missed while Frink was closed or the computer
 * slept, only the newest counts. */
export function checkRoutines(): void {
  const db = botHost.getDatabase();
  const isPaused = readPaused(db);
  for (const routine of readRoutines(db)) {
    if (routine.isReminder || routine.when.kind === 'event' || !isPaused) checkRoutine(routine);
  }
}

/** How often an app will tell something is unknown: a task on news is sure of one run, and gets what
 * the others leave. */
const runsADay = ({ when, isReminder }: BotRoutineInput): number => {
  if (isReminder || when.kind === 'once') return 0;
  return when.kind === 'every' ? DAY_MINUTES / when.minutes : 1;
};

const runsToday = (runs: 'timed' | 'news'): number =>
  countJobsSince(botHost.getDatabase(), startOfToday(), runs);

/** Whether another run at a set time may start today. */
const timedHasRoom = (): boolean => dayHasRoom() && runsToday('timed') < REPEATS_A_DAY;

/** Whether another run may start on news today, with the runs left that tasks at set times need. The
 * owner is told once that the rest waits, but not while the bot is asleep. */
function newsHasRoom({ name }: StoredRoutine): boolean {
  if (!dayHasRoom()) return false;
  const db = botHost.getDatabase();
  const timed = readRoutines(db).filter(({ when }) => when.kind !== 'event');
  const planned = timed.reduce((sum, each) => sum + runsADay(each), 0);
  const kept = Math.max(planned, runsToday('timed'));
  if (runsToday('news') + 1 + kept <= REPEATS_A_DAY) return true;
  const words = `That was a lot of “${name}” today. I’ll do the rest tomorrow.`;
  if (!readPaused(db)) tellOnceToday('newsHeld', words);
  return false;
}

/** Refuses a task that would leave no runs for the others. */
export function assertFits(routine: BotRoutineInput): void {
  const runs = runsADay(routine);
  const others = readRoutines(botHost.getDatabase()).filter(({ id }) => id !== routine.id);
  const left = REPEATS_A_DAY - others.reduce((sum, other) => sum + runsADay(other), 0);
  if (runs === 0 || runs <= left) return;
  const limit = `All tasks that repeat may run ${REPEATS_A_DAY} times a day together.`;
  const minutes = left >= 1 ? Math.ceil(DAY_MINUTES / left) : null;
  const next = minutes
    ? `Every ${minutes} minutes is the most often that fits this one: use that, and tell the owner.`
    : 'There is no room for this one: ask the owner which task to drop or run less often.';
  throw new Error(`${limit} ${next}`);
}

const isSameNews = (one: BotRoutineWhen | undefined, other: BotNewsWhen): boolean =>
  one?.kind === 'event' && one.appId === other.appId && one.event === other.event;

/** Adds a routine, or changes the one it names; returns its id. */
export function saveRoutine({ id, ...input }: BotRoutineInput): string {
  assertFits({ id, ...input });
  const db = botHost.getDatabase();
  const routines = readRoutines(db);
  const index = routines.findIndex((routine) => routine.id === id);
  const known = routines[index];
  const isSameWork = known?.instructions === input.instructions;
  const { when } = input;
  const now = botHost.now();
  const routine: StoredRoutine = {
    ...input,
    id: known?.id ?? randomUUID(),
    lastRunAt: known?.lastRunAt ?? null,
    skippedAt: known?.skippedAt ?? null,
    note: isSameWork ? known.note : null,
    since: now,
    newsSince: now,
  };
  const goesOn = when.kind === 'event' && isSameNews(known?.when, when);
  if (goesOn) routine.newsSince = known.newsSince;
  saveRoutines(db, known ? routines.with(index, routine) : [...routines, routine]);
  if (goesOn) restartOnNews(routine, when);
  else dropQueued(routine.id);
  botChanged();
  return routine.id;
}

export function deleteRoutine(id: string): void {
  remove(id);
  dropQueued(id);
  botChanged();
}
