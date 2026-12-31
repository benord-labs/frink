import { z } from 'zod';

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
