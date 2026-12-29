import { spokenText } from '@frink/shared/lib/voice/spoken-text';
import type { MobileBotHome, MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import { speakable, type Decision } from '../../lib/voice/mode/answer';
import { waitsFor } from '../Chat/Bot/turns';
import { appNews, itemWords, pageAsk } from '../Chat/Bot/words';

type Work = Pick<MobileBotHome, 'items'>;

const aloud = (text: string): string => spokenText(text, true).sentences.join(' ');

/** The newest of its work that waits for the person, as its card shows it. */
export function waitingItem(home: Work | undefined): MobileBotItem | null {
  const id = home && waitsFor(home);
  return home?.items.find((item) => item.id === id) ?? null;
}

function askLine(item: MobileBotItem): string {
  const { app, preview } = item;
  const words = preview && speakable(preview);
  const lines = [
    app && `${app.name} ${appNews(item)}.`,
    preview && (words ? `It would send: ${words}` : 'What it would send is on screen.'),
    aloud(itemWords(item) ?? ''),
    pageAsk(item),
  ];
  return lines.filter(Boolean).join(' ');
}

/** What waits, read out so that the next words can answer it: the bot passes those on itself. */
export function botAsk(home: Work | undefined): Decision | null {
  const item = waitingItem(home);
  if (!item) return null;
  const { id, state, at } = item;
  return { id: `bot:${id}:${state}:${at}`, line: askLine(item), ask: null, inChat: true };
}

const isTold = ({ state }: MobileBotItem): boolean => state === 'done' || state === 'failed';

/** The work that is over, by id. */
export const overIds = ({ items }: Work): Set<string> =>
  new Set(items.filter(isTold).map(({ id }) => id));

/** What came of the work that ended since `known`, in the words of its chat. */
export const newsLines = ({ items }: Work, known: ReadonlySet<string>): string[] =>
  items.flatMap((item) => {
    if (!isTold(item) || known.has(item.id)) return [];
    const words = aloud(itemWords(item) ?? '');
    return [item.isNews && item.app ? `${item.app.name} says: ${words}` : words];
  });
