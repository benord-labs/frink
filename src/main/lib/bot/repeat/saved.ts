import { z } from 'zod';
import type { BotRepeat } from '../../../../shared/types/bot';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

const time = z
  .string()
  .regex(/^\d\d:\d\d$/)
  .transform((text) => text.split(':').map(Number).reverse().join(' '));

const repeat = (cron: string, more: Partial<BotRepeat> = {}): BotRepeat => ({
  kind: 'repeat',
  cron,
  ...more,
});

/** When a task came, as it was saved before there was one rule for all that repeats. */
export const savedWhen = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily'), time }).transform(({ time: at }) => repeat(`${at} * * *`)),
  z
    .object({ kind: z.literal('weekdays'), time })
    .transform(({ time: at }) => repeat(`${at} * * 1-5`)),
  z
    .object({
      kind: z.literal('weekly'),
      time,
      days: z.array(z.enum(DAYS)).min(1),
      weeks: z.object({ every: z.number(), from: z.string() }).optional(),
    })
    .transform(({ time: at, days, weeks }) => {
      const cron = `${at} * * ${days.map((day) => DAYS.indexOf(day)).join(',')}`;
      if (!weeks) return repeat(cron);
      return repeat(cron, { step: { count: weeks.every, unit: 'weeks' }, from: weeks.from });
    }),
  z
    .object({
      kind: z.literal('monthly'),
      time,
      day: z.number(),
      months: z.array(z.number()).min(1).optional(),
    })
    .transform(({ time: at, day, months }) => repeat(`${at} ${day} ${months?.join(',') ?? '*'} *`)),
]);
