import { z } from 'zod';
import type { BotRoutineWhen } from '../../../shared/types/bot';
import { lastRepeat, nextRepeat, paceOf } from './repeat';
import { dayOf, daySchema, startOfDay } from './repeat/day';
import type { Skip, StoredRoutine } from './store';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** How late one that comes every few days or weeks is made up for. */
const LATEST_MS = 72 * HOUR_MS;
/** In days. What has not come by then never does. */
const YEAR_AND_MORE = 400;
/** Days a year of one that comes on nearly five days a week, and of one that comes every other month. */
const MOST_DAYS = 250;
const FEW_DAYS = 6;

/** Every so many minutes. */
export const everySchema = z.object({
  kind: z.literal('every'),
  minutes: z.number().int().min(1).max(10_080),
});

/** A single time, as the bot writes it. */
export const onceSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Once is like 2030-01-31T09:00.')
  .describe("The owner's local time, like 2030-01-31T09:00.");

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

/** When a routine starts, since when it counts, and what is left out. */
type Timed = Pick<StoredRoutine, 'when' | 'since' | 'skips'>;

const isRare = (when: BotRoutineWhen): boolean => when.kind === 'every' && when.minutes > 24 * 60;

/** How late a time that was missed is still made up for. One with no other for days gets longer. */
export function maxLate(when: BotRoutineWhen): number {
  const isApart = when.kind === 'repeat' && paceOf(when).daysAYear < MOST_DAYS;
  return isRare(when) || isApart ? LATEST_MS : 12 * HOUR_MS;
}

/** One that has no other for so long that its owner hears of it however late. */
export const isSeldom = (when: BotRoutineWhen): boolean =>
  when.kind === 'once' || (when.kind === 'repeat' && paceOf(when).daysAYear <= FEW_DAYS);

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

/** The due time that is dealt with once a routine runs, or is saved after it that day. Kept only when the
 * rule has no other within days of it, left out or not. */
export function usedFor(routine: Timed, now: number): number | null {
  const due = routine.when.kind === 'repeat' ? dueTime(routine, now) : null;
  if (due === null || routine.when.kind !== 'repeat') return null;
  return (nextRepeat(routine.when, due) ?? Infinity) - due > 2 * DAY_MS ? due : null;
}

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

/** Whether what comes at that time, or never, does so only after days that are left out for good. */
export const isOff = ({ when, skips = [] }: Timed, next: number | null, now: number): boolean =>
  when.kind !== 'once' &&
  skips.some((each) => isForGood(each, now) && (next === null || startOfDay(each.until) <= next));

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
  if (when.kind === 'repeat')
    return lastRepeat(when, now, Math.max(since, now - YEAR_AND_MORE * DAY_MS));
  // A later version of Frink may have saved a kind that this one does not know.
  if (when.kind !== 'every') return null;
  const step = when.minutes * MINUTE_MS;
  const times = Math.floor((now - since) / step);
  return times > 0 ? since + times * step : null;
}

/** Null for one that starts on an app's news, or never comes again. */
export function nextTime(routine: Timed, now: number): number | null {
  const { when, since, skips } = routine;
  if (when.kind === 'once') return when.at;
  let next: number | null = null;
  if (when.kind === 'repeat') next = nextRepeat(when, now);
  if (when.kind === 'every') {
    const step = when.minutes * MINUTE_MS;
    next = since + (Math.floor((now - since) / step) + 1) * step;
  }
  const skip = skipAt(next, skips);
  return skip ? nextTime(routine, startOfDay(skip.until) - 1) : next;
}

/** The next few times, soonest first. */
export function nextTimes(routine: Timed, now: number, count: number): number[] {
  const times: number[] = [];
  for (let at = nextTime(routine, now); at !== null && times.length < count;) {
    times.push(at);
    at = nextTime(routine, at);
  }
  return times;
}

/** Whether the last day of a rule is so long ago that nothing of it is made up for, or wanted back. */
export const isOver = (when: BotRoutineWhen, now: number): boolean =>
  when.kind === 'repeat' &&
  when.until !== undefined &&
  startOfDay(when.until, 1) + maxLate(when) < now;

/** How often it still comes today. */
export function timesToday(routine: Timed, now: number): number {
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  let times = 0;
  for (let at = nextTime(routine, now); at !== null && at < midnight; at = nextTime(routine, at))
    times += 1;
  return times;
}
