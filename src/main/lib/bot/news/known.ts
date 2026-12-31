import { clip } from '../../brief/asks';
import { botHost } from '../host';
import { type BotJobRow, isNews, NEWS_KEY, resultNaming } from '../store';
import { PROOF } from '../tools';

/** What was found longer ago is seldom still so. */
const KNOWN_MS = 14 * 86_400_000;
const KNOWN_MAX = 160;

/** Long and mostly digits, so that the name of a model is not taken for one. */
const isId = (part: string): boolean =>
  part.length >= 10 && part.replace(/\D/g, '').length * 2 >= part.length;

/** The ids in the key an app gave its news. Only the key is read: the rest may be a stranger's words,
 * and two things that merely sound alike must never count as one. */
const idsIn = (key: string): string[] =>
  key
    .slice(NEWS_KEY.length)
    .split(/[^a-z\d]+/i)
    .filter(isId);

/** What the bot itself last found about the very thing an app's news is about, in its own words;
 * null when it knows nothing of it. */
export function foundBefore(news: BotJobRow): string | null {
  if (!isNews(news)) return null;
  const { key, createdAt } = news;
  const [found] = idsIn(key)
    .flatMap((id) => resultNaming(botHost.getDatabase(), id, createdAt - KNOWN_MS, createdAt) ?? [])
    .toSorted((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  if (!found?.summary || !found.endedAt) return null;
  const day = new Date(found.endedAt).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
  return `What I last found, ${day}: ${clip(found.summary.split(PROOF)[0], KNOWN_MAX)}`;
}
