/**
 * Time formatting utilities
 */

import { formatDistanceToNow } from 'date-fns';

/**
 * Formats a date to a short relative time string
 * Example: "2 hours ago" → "2h", "less than a minute" → "<1m"
 */
export function formatShortTimeAgo(date: Date): string {
  const timeAgo = formatDistanceToNow(date, { addSuffix: false });

  return timeAgo
    .replace('less than a minute', '<1m')
    .replace('about ', '')
    .replace('over ', '>')
    .replace('almost ', '~')
    .replace(' minutes', 'm')
    .replace(' minute', 'm')
    .replace(' hours', 'h')
    .replace(' hour', 'h')
    .replace(' days', 'd')
    .replace(' day', 'd')
    .replace(' months', 'mo')
    .replace(' month', 'mo')
    .replace(' years', 'y')
    .replace(' year', 'y');
}

/**
 * Formats an ISO date string to a human-readable relative time ("ago" / "in …").
 * Falls back to a localized date string when the offset is 7+ days (past or future).
 * Example: "Just now", "5m ago", "2h ago", "3d ago", "in 1h", "Mar 15, 2026"
 */
export function formatRelativeTime(iso: string): string {
  try {
    const date = new Date(iso);
    const t = date.getTime();
    if (Number.isNaN(t)) return iso;

    const diffMs = Date.now() - t;
    const isFuture = diffMs < 0;
    const minutes = Math.floor(Math.abs(diffMs) / 60_000);
    if (minutes < 1) return isFuture ? 'in <1m' : 'Just now';
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days >= 7) return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);

    const amount = days > 0 ? `${days}d` : hours > 0 ? `${hours}h` : `${minutes}m`;
    return isFuture ? `in ${amount}` : `${amount} ago`;
  } catch {
    return iso;
  }
}

/** A local calendar day (`2026-08-29`) as `29 Aug`, or `Sat, 29 Aug` with the weekday, in the
 * viewer's locale. */
export function formatDayLabel(day: string, withWeekday = false): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, {
    weekday: withWeekday ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
  });
}

/** An absolute time stays true between renders, so it never goes stale or re-announces itself. */
export function formatWaitingSince(since: Date): string {
  const today = since.toDateString() === new Date().toDateString();
  return since.toLocaleString(
    undefined,
    today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' },
  );
}
