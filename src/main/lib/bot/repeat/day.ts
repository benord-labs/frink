import { z } from 'zod';

/** A whole day, as the bot writes it. Days written like this sort by date. */
export const daySchema = z.string().regex(/^\d{4}-\d\d-\d\d$/, 'A day is like 2030-01-31.');

/** The last day there is. A later one has a longer year, and days are compared as text. */
const LAST_DAY = '9999-12-31';
/** The day a time is on. */
export const dayOf = (at: number): string =>
  at < new Date(9999, 11, 31).getTime() ? new Date(at).toLocaleDateString('sv') : LAST_DAY;

/** The start of a day the bot wrote, or of the one after it. */
export function startOfDay(text: string, after = 0): number {
  const [year, month, day] = text.split('-').map(Number);
  // One that is not on the calendar, such as 31 February or month 13, would become another day.
  if (dayOf(new Date(year, month - 1, day).getTime()) !== text)
    throw new Error(`There is no ${text}.`);
  return new Date(year, month - 1, day + after).getTime();
}
