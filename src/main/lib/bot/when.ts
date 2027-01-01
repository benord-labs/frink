import { z } from 'zod';
import { BOT_DAYS, type BotRoutineWhen, type BotWeeks } from '../../../shared/types/bot';
import type { Skip, StoredRoutine } from './store';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** The longest any time that was missed is made up for. */
const LATEST_MS = 72 * HOUR_MS;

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
        'Only for every other week or more: every 2 is every other. from is the first day it comes. Say that day, as they may mean the week after.',
      ),
  }),
  z.object({
    kind: z.literal('monthly'),
    day: z.number().int().min(1).max(31).describe('31 is the last day of any month.'),
    time: timeSchema,
  }),
  z.object({ kind: z.literal('every'), minutes: z.number().int().min(1).max(10_080) }),
] as const;

/** A single time, as the bot writes it. */
export const onceSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Once is like 2030-01-31T09:00.')
  .describe("The owner's local time, like 2030-01-31T09:00.");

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
  const lastDay = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  return at.getDate() === Math.min(when.day, lastDay);
}

/** The time of day a routine starts nearest to now, in local time: the last one, or the next. */
export function timeOfDay(when: TimeOfDay, now: number, side: 'last' | 'next'): number {
  const [hours, minutes] = when.time.split(':').map(Number);
  const step = side === 'last' ? -1 : 1;
  const today = new Date(now);
  // Each day anew: a time the clocks skip on one day would move those after it.
  const onDay = (days: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hours, minutes);
  const isOnSide = (at: Date) => (side === 'last' ? at.getTime() <= now : at.getTime() > now);
  let days = 0;
  while (!isOnSide(onDay(days)) || !isOnDay(when, onDay(days))) days += step;
  return onDay(days).getTime();
}

/** Before this none comes. */
const firstDay = (when: TimeOfDay): number =>
  when.kind === 'weekly' && when.weeks ? startOfDay(when.weeks.from) : 0;

/** How late a time that was missed is still made up for. One with no other for days gets longer. */
export function maxLate(when: BotRoutineWhen): number {
  const isRare = when.kind === 'every' && when.minutes > 24 * 60;
  return isRare || when.kind === 'weekly' || when.kind === 'monthly' ? LATEST_MS : 12 * HOUR_MS;
}

/** The newest time a routine should have started; null while none has come since it was saved, and
 * while the owner wants none. */
export function dueTime({ when, since, skips }: Timed, now: number): number | null {
  const due = lastTime(when, since, now);
  return due === null || skipAt(due, skips) ? null : due;
}

const skipAt = (at: number, skips: Skip[] = []): Skip | undefined =>
  skips.find(({ from, until }) => at >= from && at < until);

/** Those that are left with this stretch taken out of them. */
const without = (skips: Skip[], { from, until }: Skip): Skip[] =>
  skips
    .flatMap((each) => [
      { from: each.from, until: Math.min(each.until, from) },
      { from: Math.max(each.from, until), until: each.until },
    ])
    .filter((each) => each.from < each.until);

/** What is left out once these days are too, or are back. One that is over still counts while what it
 * left out could be made up for as missed. */
export function leaveOut(known: Skip[] = [], days: Skip, isBack: boolean, now: number): Skip[] {
  const rest = without(known, days).filter(({ until }) => until > now - LATEST_MS);
  return isBack ? rest : [...rest, days].sort((a, b) => a.from - b.from);
}

function lastTime(when: BotRoutineWhen, since: number, now: number): number | null {
  if (when.kind === 'event') return null;
  if (when.kind === 'once') return when.at <= now ? when.at : null;
  if (when.kind !== 'every') {
    const due = timeOfDay(when, now, 'last');
    return due > since && due >= firstDay(when) ? due : null;
  }
  const step = when.minutes * MINUTE_MS;
  const times = Math.floor((now - since) / step);
  return times > 0 ? since + times * step : null;
}

/** Null for one that starts on an app's news. */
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
  return skip ? nextTime(routine, skip.until - 1) : next;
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
  // One that is not on the calendar, such as 31 February, would become a day in March.
  if (new Date(year, month - 1, day).getDate() !== day) throw new Error(`There is no ${text}.`);
  return new Date(year, month - 1, day + after).getTime();
}
