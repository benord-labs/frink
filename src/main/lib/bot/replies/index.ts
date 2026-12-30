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

/** When the quiet hours that last began before `at` are over, also when that has passed already. */
function morningAt(quiet: BotReplyTimes['quiet'], at: number): number | null {
  if (!quiet || quiet.from === quiet.to) return null;
  const day = new Date(at);
  const onDay = (time: string, days: number): number => {
    const [hours, minutes] = time.split(':').map(Number);
    const [year, month, date] = [day.getFullYear(), day.getMonth(), day.getDate() + days];
    return new Date(year, month, date, hours, minutes).getTime();
  };
  const began = at >= onDay(quiet.from, 0) ? 0 : -1;
  return onDay(quiet.to, quiet.from < quiet.to ? began : began + 1);
}

/** When a job that has not started may begin; null for one that need not wait. Worked out each time,
 * so it follows the owner's hours as they are now. */
export function beginsAt({ createdAt, waitMs }: BotJobRow, now = botHost.now()): number | null {
  if (waitMs === null) return null;
  const { quiet } = readReplyTimes();
  const due = createdAt + waitMs;
  // One that comes due in quiet hours, or is still here when they begin, has its own wait after
  // them too, so answers do not all go out on the stroke.
  const morning = morningAt(quiet, Math.max(due, now));
  const at = morning !== null && morning > due ? morning + waitMs : due;
  return at > now ? at : null;
}
