import { skippedWords, withoutWords } from '@frink/shared/lib/bot/queue';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { BotMood } from '../../../ui/BotCharacter';
import { safeWebLink } from '../../../ui/Markdown/sanitize';

export const MOOD_WORDS: Record<BotMood, string> = {
  idle: 'All ears',
  done: 'All done',
  working: 'Working',
  needs_you: 'Needs you',
  asleep: 'Asleep',
};

/** What only the page itself settles, and that page is on the computer. */
const PAGE_ASKS: Record<NonNullable<MobileBotItem['ask']>, string | null> = {
  permission: null,
  question: null,
  sign_in: 'Sign in on your computer, and I’ll carry on.',
  human_check: 'There’s a check only you can do, on your computer.',
  warning: 'Take a look on your computer when you can.',
};

/** Why a job can only go on at the computer; null when the phone can settle it. */
export const pageAsk = ({ state, ask }: Pick<MobileBotItem, 'state' | 'ask'>): string | null =>
  // A newer computer may ask in a way this app does not know.
  state === 'needs_you' && ask !== null ? (PAGE_ASKS[ask] ?? null) : null;

/** Where to see what a job left behind; null for none, and for an address that is no web page. */
export const resultLink = ({ proofLink }: Pick<MobileBotItem, 'proofLink'>): string | null =>
  proofLink && safeWebLink(proofLink) ? proofLink : null;

/** What follows the app's name, as on the desktop: "says you bought a lamp". */
export function appNews({ title, says, state, isNews }: MobileBotItem): string {
  if (isNews) return 'says';
  if (says) return `says ${says}`;
  if (state === 'waiting') return 'has a job for me';
  return state === 'queued' || state === 'running' ? `asked: ${title}` : 'asked for this';
}

/** A task that starts on an app's news has a run for each, so its title alone does not say which. */
const forNews = ({ app, says }: MobileBotItem): string => (!app && says ? ` for: ${says}` : '');

/** The bot's words for a job as it stands, as on the desktop; null while a live line says it. */
export function itemWords(item: MobileBotItem): string | null {
  const { title, state, summary, said } = item;
  switch (state) {
    case 'waiting':
      return `${title}. Shall I?`;
    case 'needs_you':
      return withoutWords(item) ?? `I need you for “${title}”.`;
    case 'done':
      return summary ?? `Done: ${title}.`;
    case 'failed':
      return `I couldn’t finish “${title}”${forNews(item)}. ${summary ?? ''}`.trim();
    case 'cancelled':
      return said === 'no' ? skippedWords(item) : `Stopped: ${title}${forNews(item)}.`;
    default:
      return null;
  }
}
