import { z } from 'zod';
import { BOT_DAYS, type BotRoutineWhen, type BotWeeks } from '../../../shared/types/bot';
import type { Skip, StoredRoutine } from './store';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** How late one that comes every few days or weeks is made up for. */
const LATEST_MS = 72 * HOUR_MS;
/** What has not come by then never does. */
const YEAR_AND_MORE = 400;

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time, such as 09:00.');

/** A whole day, as the bot writes it. */
export const daySchema = z.string().regex(/^\d{4}-\d\d-\d\d$/, 'A day is like 2030-01-31.');

/** When a task runs, bar the one-off, which people and the bot write differently. */
export const repeatSchemas = [
  z.object({
    kind: z.enum(['daily', 'weekdays']).describe('weekdays is Monday to Friday.'),
    time: timeSchema,
  }),
  z.object({
    kind: z.literal('weekly'),
    days: z.array(z.enum(BOT_DAYS)).min(1),
    time: timeSchema,
    weeks: z
      .object({ every: z.number().int().min(2).max(8), from: daySchema })
      .optional()
      .describe(
        'Only for every other week or more: every 2 is every other. from is the first day it comes. Say that day, as they may mean the week after. Weeks start on Monday: for days that go over into the next, like Saturday to Monday, make two tasks.',
      ),
  }),
  z.object({
    kind: z.literal('monthly'),
    day: z.number().int().min(1).max(31).describe('31 is the last day of any month.'),
    time: timeSchema,
    months: z
      .array(z.number().int().min(1).max(12))
      .min(1)
      .optional()
      .describe(
        'Only for some months of the year: [3] is once a year, in March. Leave out for every month.',
      ),
  }),
  z.object({ kind: z.literal('every'), minutes: z.number().int().min(1).max(10_080) }),
] as const;

/** A single time, as the bot writes it. */
export const onceSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Once is like 2030-01-31T09:00.')
  .describe("The owner's local time, like 2030-01-31T09:00.");

/** The last day there is. A later one has a longer year, and days are compared as text. */
const LAST_DAY = '9999-12-31';
/** The day a time is on. Days written like this sort by date. */
export const dayOf = (at: number): string =>
  at < new Date(9999, 11, 31).getTime() ? new Date(at).toLocaleDateString('sv') : LAST_DAY;

/** One kept as epoch ms is a midnight, maybe of another time zone: the day is that of the nearest here. */
const savedDay = z.union([daySchema, z.number().transform((at) => dayOf(at + DAY_MS / 2))]);
export const savedSkips = z.array(z.object({ from: savedDay, until: savedDay }));

/** A time as the bot is told it. */
export const localTime = (at: number): string =>
  new Date(at).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** The time the bot wrote, which has to be still to come. */
export function laterAt(text: string, now: number): number {
  const date = new Date(text);
  // One that is not on the calendar, such as 31 February, would become a day in March.
  if (date.getDate() !== Number(text.slice(8, 10))) throw new Error(`There is no ${text}.`);
  const at = date.getTime();
  if (at > now) return at;
  throw new Error(`That time has passed. It is ${localTime(now)} now.`);
}

type TimeOfDay = Extract<BotRoutineWhen, { time: string }>;
/** When a routine starts, since when it counts, and what is left out. */
type Timed = Pick<StoredRoutine, 'when' | 'since' | 'skips'>;

/** The number of the week a day is in, from Monday. Counted in days, as some have 23 or 25 hours. */
const weekOf = (at: Date): number =>
  Math.floor((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / DAY_MS + 3) / 7);

const isInWeek = (at: Date, weeks?: BotWeeks): boolean =>
  !weeks || (weekOf(at) - weekOf(new Date(startOfDay(weeks.from)))) % weeks.every === 0;

/** Whether it starts on that day at all. */
function isOnDay(when: TimeOfDay, at: Date): boolean {
  if (when.kind === 'daily') return true;
  if (when.kind === 'weekly')
    return when.days.includes(BOT_DAYS[at.getDay()]) && isInWeek(at, when.weeks);
  if (when.kind === 'weekdays') return at.getDay() !== 0 && at.getDay() !== 6;
  // A later version of Frink may have saved a kind that this one does not know.
  if (when.kind !== 'monthly') return false;
  if (when.months && !when.months.includes(at.getMonth() + 1)) return false;
  const lastDay = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  return at.getDate() === Math.min(when.day, lastDay);
}

/** The time of day a routine starts nearest to now, in local time: the last one, or the next. Null for
 * one that never comes. */
export function timeOfDay(when: TimeOfDay, now: number, side: 'last' | 'next'): number | null {
  if (!('time' in when)) return null;
  const [hours, minutes] = when.time.split(':').map(Number);
  const step = side === 'last' ? -1 : 1;
  const today = new Date(now);
  // Each day anew: a time the clocks skip on one day would move those after it.
  const onDay = (days: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hours, minutes);
  const isOnSide = (at: Date) => (side === 'last' ? at.getTime() <= now : at.getTime() > now);
  for (let days = 0; Math.abs(days) < YEAR_AND_MORE; days += step) {
    const at = onDay(days);
    if (isOnSide(at) && isOnDay(when, at)) return at.getTime();
  }
  return null;
}

/** Before this none comes. */
const firstDay = (when: TimeOfDay): number =>
  when.kind === 'weekly' && when.weeks ? startOfDay(when.weeks.from) : 0;

const isRare = (when: BotRoutineWhen): boolean => when.kind === 'every' && when.minutes > 24 * 60;

/** How late a time that was missed is still made up for. One with no other for days gets longer. */
export function maxLate(when: BotRoutineWhen): number {
  return isRare(when) || when.kind === 'weekly' || when.kind === 'monthly'
    ? LATEST_MS
    : 12 * HOUR_MS;
}

/** One that has no other for so long that its owner hears of it however late. */
export const isSeldom = (when: BotRoutineWhen): boolean =>
  when.kind === 'once' || (when.kind === 'monthly' && when.months !== undefined);

/** A reminder this late says so. */
const LATE_MS = 5 * MINUTE_MS;

/** Opens a reminder that comes late. One for an earlier day names it, as its words may say today. */
export function lateWords(when: BotRoutineWhen, due: number, now: number): string {
  if (now - due <= LATE_MS) return '';
  if (when.kind === 'once' || !isSeldom(when) || dayOf(due) === dayOf(now))
    return 'Sorry, this is late: ';
  const day = new Date(due).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  return `Sorry, this is late. It was for ${day}: `;
}

/** What was left out before this day is forgotten, so nothing from before it is due either. */
const oldestDay = (now: number): string => dayOf(now - YEAR_AND_MORE * DAY_MS);

/** The newest time a routine should have started, bar those left out; null while none has come since
 * it was saved. */
export function dueTime(
  routine: Timed,
  now: number,
  oldest: string = oldestDay(now),
): number | null {
  const due = newestTime(routine, now);
  // A single time stands by itself. The days are kept for when it repeats again.
  const skip = routine.when.kind === 'once' ? undefined : skipAt(due, routine.skips);
  // One that comes every few minutes has no time of its own to make up for on a day without it.
  if (skip && routine.when.kind === 'every' && !isRare(routine.when)) return null;
  if (!skip) return due;
  const before = dueTime(routine, startOfDay(skip.from) - 1, oldest);
  return before !== null && dayOf(before) >= oldest ? before : null;
}

/** The due time that is dealt with once a routine runs, or is saved after it that day. Kept only for one
 * that comes monthly, whose next is never within a day of it. */
export const usedFor = (routine: Timed, now: number): number | null =>
  routine.when.kind === 'monthly' ? dueTime(routine, now) : null;

/** Whether a due time was dealt with, by the moment that was: a flight moves the due time itself.
 * A moment still to come was written by a wrong clock, and counts for nothing. */
export function isBehind(
  {
    skippedAt,
    lastRunAt,
    usedFor = null,
  }: Pick<StoredRoutine, 'skippedAt' | 'lastRunAt' | 'usedFor'>,
  due: number,
  now: number,
): boolean {
  const isDone = (done: number | null, room = 0) =>
    done !== null && due <= done + room && done <= now;
  // West of where it came, the time of that same day is still to come. That must not bring it back.
  return isDone(skippedAt) || isDone(lastRunAt) || isDone(usedFor, DAY_MS);
}

export function isLeftOut(at: number, { from, until }: Skip): boolean {
  const day = dayOf(at);
  return day >= from && day < until;
}

export const skipAt = (at: number | null, skips: Skip[] = []): Skip | undefined =>
  at === null ? undefined : skips.find((each) => isLeftOut(at, each));

/** Those that are left with this stretch taken out of them. */
const without = (skips: Skip[], { from, until }: Skip): Skip[] =>
  skips
    .flatMap((each) => [
      { from: each.from, until: each.until < from ? each.until : from },
      { from: each.from > until ? each.from : until, until: each.until },
    ])
    .filter((each) => each.from < each.until);

/** What is left out once these days are too, or are back. One that is over still counts while what it
 * left out could be made up for as missed. */
export function leaveOut(known: Skip[] = [], days: Skip, isBack: boolean, now: number): Skip[] {
  const oldest = oldestDay(now);
  const rest = without(known, days).filter(({ until }) => until > oldest);
  return isBack ? rest : [...rest, days].sort((a, b) => (a.from < b.from ? -1 : 1));
}

/** Whether these days go on for so long that the owner meant for good. */
const isForGood = ({ until }: Skip, now: number): boolean =>
  startOfDay(until) > now + 10 * 365 * DAY_MS;

/** Whether what comes at that time comes only after days that are left out for good. */
export const isOff = ({ when, skips = [] }: Timed, next: number, now: number): boolean =>
  when.kind !== 'once' &&
  skips.some((each) => isForGood(each, now) && startOfDay(each.until) <= next);

/** What is left out from now on, in words. */
export function saysLeftOut(skips: Skip[] = [], now: number): string[] {
  const today = dayOf(now);
  return skips
    .filter(({ until }) => until > today)
    .map((each) => {
      const back = isForGood(each, now)
        ? 'the owner wants it back'
        : localTime(startOfDay(each.until));
      return `${localTime(startOfDay(each.from))} until ${back}`;
    });
}

/** The newest time a routine has had since it was saved, also one that is left out. */
export function newestTime({ when, since }: Timed, now: number): number | null {
  if (when.kind === 'event') return null;
  if (when.kind === 'once') return when.at <= now ? when.at : null;
  if (when.kind !== 'every') {
    const due = timeOfDay(when, now, 'last');
    return due !== null && due > since && due >= firstDay(when) ? due : null;
  }
  const step = when.minutes * MINUTE_MS;
  const times = Math.floor((now - since) / step);
  return times > 0 ? since + times * step : null;
}

/** Null for one that starts on an app's news, or never comes. */
export function nextTime(routine: Timed, now: number): number | null {
  const { when, since, skips } = routine;
  if (when.kind === 'event') return null;
  if (when.kind === 'once') return when.at;
  const step = when.kind === 'every' ? when.minutes * MINUTE_MS : 0;
  const next =
    when.kind === 'every'
      ? since + (Math.floor((now - since) / step) + 1) * step
      : timeOfDay(when, Math.max(now, firstDay(when) - 1), 'next');
  const skip = skipAt(next, skips);
  return skip ? nextTime(routine, startOfDay(skip.until) - 1) : next;
}

/** How often it still comes today. */
export function timesToday(routine: Timed, now: number): number {
  const { when, since } = routine;
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const isMore = (nextTime(routine, now) ?? midnight) < midnight;
  if (when.kind !== 'every' || !isMore) return Number(isMore);
  const timesBy = (at: number) => Math.floor((at - since) / (when.minutes * MINUTE_MS));
  return timesBy(midnight - 1) - timesBy(now);
}

/** The start of a day the bot wrote, or of the one after it. */
export function startOfDay(text: string, after = 0): number {
  const [year, month, day] = text.split('-').map(Number);
  // One that is not on the calendar, such as 31 February or month 13, would become another day.
  if (dayOf(new Date(year, month - 1, day).getTime()) !== text)
    throw new Error(`There is no ${text}.`);
  return new Date(year, month - 1, day + after).getTime();
}
