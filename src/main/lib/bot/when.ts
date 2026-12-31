import { z } from 'zod';
import type { BotRoutineWhen } from '../../../shared/types/bot';

const MINUTE_MS = 60_000;

/** When a task runs, bar the one-off, which people and the bot write differently. */
export const repeatSchemas = [
  z.object({
    kind: z.enum(['daily', 'weekdays']).describe('weekdays is Monday to Friday.'),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time, such as 09:00.'),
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
/** When a routine starts, and since when it counts. */
type Timed = { when: BotRoutineWhen; since: number };

/** The time of day a routine starts nearest to now, in local time: the last one, or the next. */
export function timeOfDay({ kind, time }: TimeOfDay, now: number, side: 'last' | 'next'): number {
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
export function dueTime({ when, since }: Timed, now: number): number | null {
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
export function nextTime({ when, since }: Timed, now: number): number | null {
  if (when.kind === 'event') return null;
  if (when.kind === 'once') return when.at;
  if (when.kind !== 'every') return timeOfDay(when, now, 'next');
  const step = when.minutes * MINUTE_MS;
  return since + (Math.floor((now - since) / step) + 1) * step;
}
