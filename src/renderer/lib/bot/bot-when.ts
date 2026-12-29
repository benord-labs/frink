const DAY_MS = 86_400_000;

/** "8am", "8:30am", or "8:00" where the clock has 24 hours. */
function clock(date: Date): string {
  const text = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const twelve = /^(\d{1,2}):(\d\d)\s?([ap])\.?m/i.exec(text);
  if (!twelve) return text;
  const [, hour, minutes, half] = twelve;
  return `${hour}${minutes === '00' ? '' : `:${minutes}`}${half.toLowerCase()}m`;
}

function daysBetween(from: Date, to: Date): number {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

const weekday = (date: Date): string => date.toLocaleDateString([], { weekday: 'short' });
const dayAndMonth = (date: Date): string =>
  date.toLocaleDateString([], { day: 'numeric', month: 'short' });

/** When something will happen: "Today 6pm", "Tomorrow 8am", "Fri 8am", "14 Jan". */
export function comingWhen(at: number, now: number): string {
  const date = new Date(at);
  const days = daysBetween(new Date(now), date);
  if (days <= 0) return `Today ${clock(date)}`;
  if (days === 1) return `Tomorrow ${clock(date)}`;
  return days < 7 ? `${weekday(date)} ${clock(date)}` : dayAndMonth(date);
}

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
