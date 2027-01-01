import { Cron } from 'croner';
import { z } from 'zod';
import type { BotRepeat } from '../../../../shared/types/bot';
import { daySchema, startOfDay } from './day';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** A rule with no time for this long never comes, such as each March of every other month from April. */
const FAR_MS = 12 * 366 * DAY_MS;
const DAYS_IN_SHORTEST_MONTH = 28;

const newCron = (cron: string) => new Cron(cron, { paused: true, mode: '5-part' });
const fieldsOf = (cron: string) => cron.trim().split(/\s+/);

/** What cron would take, but would come at other times than the one who wrote it thinks. */
function whyNot(cron: string): string | undefined {
  const fields = fieldsOf(cron);
  if (fields.length !== 5) return 'A rule has five parts: minute, hour, day, month, weekday.';
  const [minute, , day, month, weekday] = fields;
  if (/^\*(\/1)?$/.test(minute)) return 'That comes every minute. Give the minute, such as 0.';
  if (day !== '*' && weekday !== '*')
    return 'With a day and a weekday it comes on both. Leave one *; the first Monday is 1#1.';
  if (!/^(\*|[\dLW,-]+)$/.test(day))
    return 'The day is *, or days such as 1,15 or L. For every few days, use step.';
  if (!/^[\d*/,-]+$/.test(month) || !/^(\*|[\d#L,-]+)$/.test(weekday))
    return 'Write months and weekdays as numbers; Sunday is 0.';
  try {
    newCron(cron);
  } catch (error) {
    return error instanceof Error ? error.message : 'That is no cron rule.';
  }
  return undefined;
}

/** A step counts whole weeks or months, so the rule has to say which day of them. */
function lacksDay({ cron, step }: BotRepeat): boolean {
  const [, , day, , weekday] = fieldsOf(cron);
  if (step?.unit === 'weeks') return weekday === '*';
  return step?.unit === 'months' && day === '*' && !/[#L]/.test(weekday);
}

export const repeatSchema = z
  .object({
    kind: z.literal('repeat'),
    cron: z
      .string()
      .superRefine((cron, { addIssue }) => {
        const message = whyNot(cron);
        if (message) addIssue({ code: 'custom', message });
      })
      .describe(
        "Minute, hour, day, month and weekday, in the owner's local time and in numbers: 0 9 * * 1-5 is weekdays at 9:00, 0 9,18 * * * twice a day, 0 9 1,15 * * two dates a month, 0 9 12 3 * once a year, 0 9 * * 1#1 the first Monday of the month, 0 9 * * 5#L its last Friday, 0 9 L * * its last day. A date that a month is too short for comes on its last day.",
      ),
    step: z
      .object({
        count: z.number().int().min(2).max(100),
        unit: z.enum(['days', 'weeks', 'months']),
      })
      .optional()
      .describe(
        'Only for what cron cannot count, such as every other week, every 10 days, or every 24 months for every 2 years. Needs from, the first day it comes: say that day, as they may mean another. Weeks start on Monday: for days that go over into the next, like Saturday to Monday, make two tasks.',
      ),
    from: daySchema.optional().describe('It does not come before this day.'),
    until: daySchema.optional().describe('The last day it may come. Then the task is over.'),
  })
  .refine(({ step, from }) => !step || from, 'step needs from, the first day it comes.')
  .refine(
    (rule) => !lacksDay(rule),
    'With a step of weeks give the weekday in cron, and with one of months the day.',
  );

/** The days of the month a rule names, if a month can be too short for one of them. */
function longDays(cron: string): Set<number> | undefined {
  const [, , day, , weekday] = fieldsOf(cron);
  if (weekday !== '*' || !/^[\d,-]+$/.test(day)) return undefined;
  const days = day.split(',').flatMap((part) => {
    const [first, last = first] = part.split('-').map(Number);
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  });
  return Math.max(...days) > DAYS_IN_SHORTEST_MONTH ? new Set(days) : undefined;
}

/** Whether it comes on that date: one that was named, or the last of a month too short for it. */
function isNamed(at: Date, days: Set<number>): boolean {
  const date = at.getDate();
  const last = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  return days.has(date) || (date === last && date < Math.max(...days));
}

/** The number of the day, week or month a time is in. Counted in days, as some have 23 or 25 hours. */
function numberOf(at: Date, unit: NonNullable<BotRepeat['step']>['unit']): number {
  if (unit === 'months') return at.getFullYear() * 12 + at.getMonth();
  const day = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / DAY_MS;
  return unit === 'weeks' ? Math.floor((day + 3) / 7) : day;
}

/** Cron gives one that has passed while the clocks repeat an hour, so it is asked from later on. */
function cronAfter(cron: Cron, after: number): number | null {
  for (let from = after; ; from += MINUTE_MS) {
    const next = cron.nextRun(new Date(from))?.getTime() ?? null;
    if (next === null || next > after) return next;
  }
}

/** The first time a rule comes after that moment; null when it never does. */
export function nextRepeat({ cron, step, from, until }: BotRepeat, after: number): number | null {
  const days = longDays(cron);
  const [minute, hour, day, ...rest] = fieldsOf(cron);
  const rule = newCron(days ? [minute, hour, `${day},28-31`, ...rest].join(' ') : cron);
  const first = from === undefined ? undefined : startOfDay(from);
  const start = Math.max(after, (first ?? 0) - 1);
  const end = Math.min(until === undefined ? Infinity : startOfDay(until, 1), start + FAR_MS);
  const isInStep = (at: Date) =>
    !step ||
    first === undefined ||
    (numberOf(at, step.unit) - numberOf(new Date(first), step.unit)) % step.count === 0;
  let next = cronAfter(rule, start);
  while (next !== null && next < end) {
    const at = new Date(next);
    if ((!days || isNamed(at, days)) && isInStep(at)) return next;
    next = cronAfter(rule, new Date(next).setHours(24, 0, 0, 0) - 1);
  }
  return null;
}

/** The last time a rule came by now, if that was after `oldest`. Looks ahead from ever further back,
 * as the library cannot look back for a date that some years lack. */
export function lastRepeat(rule: BotRepeat, now: number, oldest: number): number | null {
  const by = (after: number) => {
    const next = nextRepeat(rule, after);
    return next !== null && next <= now ? next : null;
  };
  let last = by(oldest);
  if (last === null) return null;
  for (let back = HOUR_MS; now - back > oldest; back *= 2) {
    const near = by(now - back);
    if (near === null) continue;
    last = near;
    break;
  }
  for (let next = by(last); next !== null; next = by(next)) last = next;
  return last;
}

type Pace = { daysAYear: number; timesADay: number };
const paces = new Map<string, Pace>();

/** How often a rule comes while it does, wherever its last day is. */
export function paceOf({ kind, cron, step, from }: BotRepeat): Pace {
  const key = JSON.stringify([cron, step, from]);
  const known = paces.get(key);
  if (known) return known;
  const start = from === undefined ? new Date(2027, 0, 1).getTime() : startOfDay(from);
  const after = (at: number) => nextRepeat({ kind, cron, step, from }, at);
  const midnight = (at: number) => new Date(at).setHours(24, 0, 0, 0);
  const pace: Pace = { daysAYear: 0, timesADay: 0 };
  const first = after(start - 1);
  for (let at = first; at !== null && first !== null && at < midnight(first); at = after(at))
    pace.timesADay += 1;
  for (let at = first; at !== null && at < start + 365 * DAY_MS; at = after(midnight(at) - 1))
    pace.daysAYear += 1;
  paces.set(key, pace);
  return pace;
}
