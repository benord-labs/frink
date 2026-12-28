import { randomUUID } from 'node:crypto';
import type { BotRoutineInput, BotRoutineWhen, BotTask } from '../../../shared/types/bot';
import { findApp } from '../apps/installed';
import { botHost } from './host';
import { REPEATS } from './prompt';
import { dayHasRoom, REPEATS_A_DAY, takeJob } from './requests';
import { botChanged, cancelJob, openedAt, tellOwner } from './runner';
import {
  changeRoutine,
  findJobByKey,
  insertJob,
  jobsIn,
  lastRuns,
  type NewBotJob,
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
  if (when.kind === 'once') return when.at <= now ? when.at : null;
  if (when.kind !== 'every') {
    const due = timeOfDay(when, now, 'last');
    return due > since ? due : null;
  }
  const step = when.minutes * MINUTE_MS;
  const times = Math.floor((now - since) / step);
  return times > 0 ? since + times * step : null;
}

function nextTime({ when, since }: StoredRoutine, now: number): number {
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

/** What the bot will do by itself, soonest first. It tells what it was asked to also while asleep. */
export function comingUp(): BotTask[] {
  const db = botHost.getDatabase();
  const isPaused = readPaused(db);
  const tasks = readRoutines(db).map((routine): BotTask => {
    const { id, name: title, instructions, when, sites, appIds, isReminder, lastRunAt } = routine;
    const next = Math.max(nextTime(routine, botHost.now()), retryAt(routine) ?? 0);
    const nextAt = isReminder || !isPaused ? next : null;
    return { id, title, instructions, when, sites, appIds, isReminder, lastRunAt, nextAt };
  });
  return tasks.sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
}

function jobOf(routine: StoredRoutine, key: string): Omit<NewBotJob, 'createdAt'> {
  return {
    sourceKind: 'routine',
    sourceId: routine.id,
    sourceName: routine.name,
    key,
    title: routine.name,
    instructions: routine.instructions + (routine.when.kind === 'once' ? '' : REPEATS),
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

/** Puts what came of a routine in the chat without a run, and tells the owner. */
function settleAtOnce(
  routine: StoredRoutine,
  key: string,
  state: 'done' | 'failed',
  summary: string,
) {
  spendTime(routine);
  const now = botHost.now();
  const job = { ...jobOf(routine, key), createdAt: now, endedAt: now, state, summary };
  tellOwner(insertJob(botHost.getDatabase(), job));
  botChanged();
}

const isBusy = (id: string): boolean =>
  jobsIn(botHost.getDatabase(), OPEN_STATES).some(({ sourceId }) => sourceId === id);

/** Whether a run was not over at that time, though it may be by now. None was while Frink was closed. */
const wasBusy = (id: string, at: number): boolean =>
  at > openedAt() && wasOpenAt(botHost.getDatabase(), id, at);

/** Drops a run that has not started: the owner changed or deleted the routine it was for. */
function dropQueued(id: string): void {
  for (const job of jobsIn(botHost.getDatabase(), ['queued'])) {
    if (job.sourceId === id && job.chatId === null) cancelJob(job.id);
  }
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
  } else if (dayHasRoom(!isOnce)) {
    spendTime(routine);
    takeJob(jobOf(routine, dueKey(due)));
  }
}

const dueKey = (due: number): string => `due:${due}`;

/** Does what a routine is due for, once: the due time is the job's key. */
function checkRoutine(routine: StoredRoutine): void {
  const now = botHost.now();
  const { id, when, skippedAt, isReminder } = routine;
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
    if (routine.isReminder || !isPaused) checkRoutine(routine);
  }
}

const runsADay = ({ when, isReminder }: BotRoutineInput): number => {
  if (isReminder || when.kind === 'once') return 0;
  return when.kind === 'every' ? DAY_MINUTES / when.minutes : 1;
};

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

/** Adds a routine, or changes the one it names; returns its id. */
export function saveRoutine({ id, ...input }: BotRoutineInput): string {
  assertFits({ id, ...input });
  const db = botHost.getDatabase();
  const routines = readRoutines(db);
  const index = routines.findIndex((routine) => routine.id === id);
  const known = routines[index];
  const isSameWork = known?.instructions === input.instructions;
  const routine: StoredRoutine = {
    ...input,
    id: known?.id ?? randomUUID(),
    lastRunAt: known?.lastRunAt ?? null,
    skippedAt: known?.skippedAt ?? null,
    note: isSameWork ? known.note : null,
    since: botHost.now(),
  };
  saveRoutines(db, known ? routines.with(index, routine) : [...routines, routine]);
  dropQueued(routine.id);
  botChanged();
  return routine.id;
}

export function deleteRoutine(id: string): void {
  remove(id);
  dropQueued(id);
  botChanged();
}
