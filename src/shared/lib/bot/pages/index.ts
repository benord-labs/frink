import type { BotTrail } from '../../../types/bot';
import { formatElapsedTime } from '../../elapsed-time/format-elapsed-time';

/** "5 pages · 48s". */
export function trailWords({ pages }: Pick<BotTrail, 'pages'>): string {
  const count = `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`;
  const time = formatElapsedTime(pages.reduce((sum, { ms }) => sum + (ms ?? 0), 0));
  return time ? `${count} · ${time}` : count;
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
