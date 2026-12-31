import { z } from 'zod';
import { clock } from '../clock';

/** Seconds. */
const LONGEST_WAIT = 3_600;
const wait = z.number().int().min(0).max(LONGEST_WAIT);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time is like 09:00.');

/** When the bot answers people who wrote to the owner. */
export const replyTimesSchema = z.object({
  /** Seconds it waits: a new pick between the two for each answer. */
  wait: z
    .object({ from: wait, to: wait })
    .transform(({ from, to }) => ({ from: Math.min(from, to), to: Math.max(from, to) })),
  /** Local times between which it answers nobody, also across midnight; null for none. */
  quiet: z.object({ from: time, to: time }).nullable(),
});
export type BotReplyTimes = z.output<typeof replyTimesSchema>;

export const QUIET_HOURS = { from: '00:00', to: '09:00' };
export const BOT_REPLY_TIMES: BotReplyTimes = { wait: { from: 30, to: 120 }, quiet: QUIET_HOURS };

/** The words of the setting, the same on the computer and the phone. */
export const REPLY_WORDS = {
  title: 'Replies',
  wait: 'Wait before a reply',
  unit: 'seconds',
  quiet: 'Quiet hours',
  note: 'When an app has it answer somebody, it waits this long first, and never answers in quiet hours. What you say yes to goes at once.',
};

/** The words of the switch beside it. */
export const SEND_WORDS = {
  title: 'Show me messages first',
  note: "Off: it sends what you ask it to. On: in Frink's browser, you see the exact words on a card, and it sends them once you press yes. Jobs from your apps and tasks at set times are not held.",
};

/** What was typed as a number of seconds; null for what is none. */
export function secondsIn(text: string): number | null {
  const seconds = Number.parseInt(text, 10);
  return Number.isNaN(seconds) ? null : Math.min(Math.max(seconds, 0), LONGEST_WAIT);
}

/** What was typed as a time, such as "9", "930" or "9:30"; null for what is none. */
export function timeIn(text: string): string | null {
  const [, hours, minutes = '00'] = /^\s*(\d{1,2})[:.]?(\d\d)?\s*$/.exec(text) ?? [];
  const typed = hours && `${hours.padStart(2, '0')}:${minutes}`;
  return typed && time.safeParse(typed).success ? typed : null;
}

/** For an answer that waits for its time. */
export const repliesAt = (at: number): string => `Replies at ${clock(new Date(at))}`;
