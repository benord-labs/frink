import { z } from 'zod';

/** When a task runs, bar the one-off, which people and the bot write differently. */
export const repeatSchemas = [
  z.object({
    kind: z.enum(['daily', 'weekdays']).describe('weekdays is Monday to Friday.'),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time, such as 09:00.'),
  }),
  z.object({ kind: z.literal('every'), minutes: z.number().int().min(1).max(10_080) }),
] as const;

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
