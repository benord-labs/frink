import type { MobileBotHome, MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { PendingMessage } from '../../../lib/chat/pending';

/** What the person said, with everything said back. */
export type BotTurn = { id: string; at: number | null; messages: PendingMessage[] };

/** The transcript in turns, so background work goes between two of them. `at` is when the first reply
 * began, or `firstSeen` for one still being written. Replies without their question are a turn too. */
export function groupTurns(
  messages: PendingMessage[],
  firstSeen: ReadonlyMap<string, number>,
): BotTurn[] {
  const turns: BotTurn[] = [];
  for (const message of messages) {
    const last = turns.at(-1);
    if (message.role === 'user' || !last) {
      turns.push({ id: message.id, at: message.at ?? null, messages: [message] });
    } else {
      last.messages.push(message);
      last.at ??= message.at ?? null;
    }
  }
  return turns.map((turn) => ({ ...turn, at: turn.at ?? firstSeen.get(turn.id) ?? null }));
}

type Work = Pick<MobileBotHome, 'news'> & { items: Pick<MobileBotItem, 'id' | 'state'>[] };

/** The newest of its work that waits for the person. */
export const waitsFor = ({ items }: Pick<Work, 'items'>): string | null =>
  items.findLast(({ state }) => state === 'waiting' || state === 'needs_you')?.id ?? null;

/** The work its chat opens on: what an alert was about, else what waits, else what is new. Null for
 * the end of the chat, as after an alert about a message. */
export const openOn = (home: Work, alerted: string | null | undefined): string | null =>
  alerted === undefined ? (waitsFor(home) ?? home.news) : alerted;
