import { BOT_REPLY_TIMES, type BotReplyTimes } from '../../../../shared/lib/bot/replies';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { botHost } from '../host';
import type { BotJobRow } from '../store';

const REPLIES_KEY = 'bot.replies';
/** About what the work itself takes before the answer is sent, which is part of the wait. */
const WORK_MS = 30_000;

export const readReplyTimes = (): BotReplyTimes =>
  getPreference<BotReplyTimes>(botHost.getDatabase(), REPLIES_KEY) ?? BOT_REPLY_TIMES;
export const saveReplyTimes = (times: BotReplyTimes): void =>
  setPreference(botHost.getDatabase(), REPLIES_KEY, times);

/** How long a new answer waits before the bot begins on it. */
export function drawWait(): number {
  const { from, to } = readReplyTimes().wait;
  const seconds = from + Math.random() * (to - from);
  return Math.max(0, Math.round(seconds * 1_000) - WORK_MS);
}

/** When the quiet hours that `at` falls in are over; null outside them. */
function quietUntil(quiet: BotReplyTimes['quiet'], at: number): number | null {
  if (!quiet || quiet.from === quiet.to) return null;
  const day = new Date(at);
  const onDay = (time: string, daysOn = 0): number => {
    const [hours, minutes] = time.split(':').map(Number);
    const date = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate() + daysOn,
      hours,
      minutes,
    );
    return date.getTime();
  };
  const [from, to] = [onDay(quiet.from), onDay(quiet.to)];
  if (from < to) return at >= from && at < to ? to : null;
  if (at < to) return to;
  return at >= from ? onDay(quiet.to, 1) : null;
}

/** When a job that has not started may begin; null for one that need not wait. Worked out each time,
 * so it follows the owner's hours as they are now. */
export function beginsAt({ createdAt, waitMs }: BotJobRow, now = botHost.now()): number | null {
  if (waitMs === null) return null;
  const { quiet } = readReplyTimes();
  // Its own wait counts from the morning too, so answers do not all go out on the stroke.
  const after = (at: number): number => {
    const morning = quietUntil(quiet, at);
    return morning === null ? at : morning + waitMs;
  };
  const due = after(createdAt + waitMs);
  if (due > now) return due;
  const at = after(now);
  return at > now ? at : null;
}
