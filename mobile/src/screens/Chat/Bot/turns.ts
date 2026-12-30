import { asksOf } from '@frink/shared/lib/bot/queue';
import type { MobileBotHome, MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { PendingMessage } from '../../../lib/chat/pending';

/** What the person said, with everything said back. */
export type BotTurn = { id: string; at: number | null; messages: PendingMessage[] };

/** What a turn starts at: the person's words, or news of a sub-agent, which the bot answers too. */
export const startsTurn = ({ role, parts }: PendingMessage): boolean =>
  role === 'user' || !!parts?.some((part) => part.type === 'tool' && part.agent?.isNews);

/** The transcript in turns, so background work goes between two of them. `at` is when the first reply
 * began, or `firstSeen` for one still being written. Replies without their question are a turn too. */
export function groupTurns(
  messages: PendingMessage[],
  firstSeen: ReadonlyMap<string, number>,
): BotTurn[] {
  const turns: BotTurn[] = [];
  for (const message of messages) {
    const last = turns.at(-1);
    if (startsTurn(message) || !last) {
      turns.push({ id: message.id, at: message.at ?? null, messages: [message] });
    } else {
      last.messages.push(message);
      last.at ??= message.at ?? null;
    }
  }
  return turns.map((turn) => ({ ...turn, at: turn.at ?? firstSeen.get(turn.id) ?? null }));
}

type Work = Pick<MobileBotHome, 'news'> & { items: Pick<MobileBotItem, 'id' | 'state'>[] };

/** The first ask is the one shown above the message box, including in voice mode. */
export const waitsFor = ({ items }: Pick<Work, 'items'>): string | null =>
  asksOf(items)[0]?.id ?? null;

/** The first ask is always on the message box, so only alerts for other work need a jump. */
export function openOn(home: Work, alerted: string | null | undefined): string | null {
  const current = asksOf(home.items)[0]?.id;
  if (alerted !== undefined) return alerted === current ? null : alerted;
  return current ? null : home.news;
}

/** How many of the newest results count, beside all that waits for a yes. */
const EAGER_RESULTS = 3;

/** The work whose pictures are fetched unasked. */
export const eagerWork = (
  items: Pick<MobileBotItem, 'id' | 'state' | 'hasPicture'>[],
): Set<string> =>
  new Set([
    ...items.filter(({ state }) => state === 'waiting').map(({ id }) => id),
    ...items
      .filter(({ hasPicture }) => hasPicture)
      .slice(-EAGER_RESULTS)
      .map(({ id }) => id),
  ]);
