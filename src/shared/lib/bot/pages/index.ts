import type { BotTrail } from '../../../types/bot';
import { formatElapsedTime } from '../../elapsed-time/format-elapsed-time';

const pagesWord = (count: number): string => `${count} ${count === 1 ? 'page' : 'pages'}`;

function countAndTime(pages: BotTrail['pages']): string {
  const time = formatElapsedTime(pages.reduce((sum, { ms }) => sum + (ms ?? 0), 0));
  return time ? `${pagesWord(pages.length)} · ${time}` : pagesWord(pages.length);
}

/** "5 pages · 48s". */
export const trailWords = ({ pages }: Pick<BotTrail, 'pages'>): string => countAndTime(pages);

/** "Today: 23 pages · 6m 2s", or null when it opened none. */
export function todayWords(trails: BotTrail[], now: number): string | null {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const pages = trails.filter(({ at }) => at >= today).flatMap((trail) => trail.pages);
  return pages.length > 0 ? `Today: ${countAndTime(pages)}` : null;
}

export type PageRow = { url: string; place: string; time: string };

/** One line for each page, in order. "Again" marks one the job had been on before. */
export function pageRows({ pages }: Pick<BotTrail, 'pages'>): PageRow[] {
  const seen = new Set<string>();
  return pages.map(({ url, ms }) => {
    const { host, pathname } = new URL(url);
    const place = host.replace(/^www\./, '') + (pathname === '/' ? '' : pathname);
    const spent = ms === null ? '' : formatElapsedTime(ms) || 'under 1s';
    const time = [seen.has(url) && 'again', spent].filter(Boolean).join(' · ');
    seen.add(url);
    return { url, place, time };
  });
}
