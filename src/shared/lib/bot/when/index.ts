import { clock } from '../clock';

const DAY_MS = 86_400_000;

function daysBetween(from: Date, to: Date): number {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

const weekday = (date: Date): string => date.toLocaleDateString([], { weekday: 'short' });
const dayAndMonth = (date: Date, year?: 'numeric'): string =>
  date.toLocaleDateString([], { day: 'numeric', month: 'short', year });
/** From here on a day without its year could be taken for the one before. */
const FAR_DAYS = 300;

/** When something will happen: "Today 6pm", "Tomorrow 8am", "Fri 8am", "14 Jan", "14 Jan 2028". */
export function comingWhen(at: number, now: number): string {
  const date = new Date(at);
  const days = daysBetween(new Date(now), date);
  if (days <= 0) return `Today ${clock(date)}`;
  if (days === 1) return `Tomorrow ${clock(date)}`;
  if (days < 7) return `${weekday(date)} ${clock(date)}`;
  return dayAndMonth(date, days < FAR_DAYS ? undefined : 'numeric');
}

type PlannedTask = {
  whenSays?: string;
  isWatching: boolean;
  /** The bot set it for itself. */
  isOwn: boolean;
  nextAt: number | null;
};

/** When a planned task runs, or what it waits for. */
export function taskTime(task: PlannedTask, now: number): string {
  const { whenSays, isWatching, isOwn, nextAt } = task;
  if (whenSays) return whenSays;
  if (nextAt === null) return 'Paused';
  if (isWatching) return 'Watching';
  // The bot holds back what it set for itself, such as in the night.
  return isOwn && nextAt < now ? 'Waiting' : comingWhen(nextAt, now);
}

/** What stands under a planned task's title. */
export const taskSays = ({ isOwn, whenSays }: Pick<PlannedTask, 'isOwn' | 'whenSays'>) =>
  isOwn ? 'I set this myself' : whenSays;

/** When something happened: "Now", "8am", "Mon", "14 Jan". */
export function pastWhen(at: number, now: number): string {
  return now - at < 60_000 ? 'Now' : pastTime(at, now);
}

/** The same without "Now", for what stays on screen as time goes by. */
export function pastTime(at: number, now: number): string {
  const date = new Date(at);
  const days = daysBetween(date, new Date(now));
  if (days <= 0) return clock(date);
  return days < 7 ? weekday(date) : dayAndMonth(date);
}
