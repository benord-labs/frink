import type { BotItem } from '../../../types/bot';

/** What there is to know of a piece of work to place it; the phone gets less of one than the desktop. */
type Work = Pick<BotItem, 'id' | 'at' | 'state'>;

/** A message with its replies; `at` is null while that is unknown. */
export type Turn = { id: string; at: number | null };
export type Woven<T extends Work = BotItem> =
  | { kind: 'day'; at: number }
  | { kind: 'item'; item: T };
export type Weave<T extends Work = BotItem> = {
  /** Work from before the first message. */
  before: Woven<T>[];
  /** The day line above a message, where a day begins. */
  days: Map<string, number>;
  /** What came after a message and before the next. */
  after: Map<string, Woven<T>[]>;
};

const dayOf = (at: number): string => new Date(at).toDateString();

/** Puts the bot's background work (oldest first) between its messages by time, with a line where a
 * day begins. A message without a time never moves work above itself. */
export function weave<T extends Work>(turns: readonly Turn[], items: readonly T[]): Weave<T> {
  const woven: Weave<T> = { before: [], days: new Map(), after: new Map() };
  let day: string | null = null;
  let next = 0;
  const isNewDay = (at: number): boolean => {
    const isNew = dayOf(at) !== day;
    day = dayOf(at);
    return isNew;
  };
  const takeUntil = (end: number, into: Woven<T>[]): Woven<T>[] => {
    for (; next < items.length && items[next].at < end; next++) {
      const item = items[next];
      if (isNewDay(item.at)) into.push({ kind: 'day', at: item.at });
      into.push({ kind: 'item', item });
    }
    return into;
  };
  let last = woven.before;
  for (const { id, at } of turns) {
    if (at !== null) {
      takeUntil(at, last);
      if (isNewDay(at)) woven.days.set(id, at);
    }
    last = [];
    woven.after.set(id, last);
  }
  takeUntil(Number.POSITIVE_INFINITY, last);
  return woven;
}

/** While older messages are not loaded, work from before the first one has no place yet. What is still
 * open, or was asked for by `shownId`, is put under the newest message instead of nowhere. */
export function liftOpen<T extends Work>(woven: Weave<T>, shownId: string | null): Weave<T> {
  const last = [...woven.after.keys()].at(-1);
  const lifted = woven.before.filter(
    (entry) =>
      entry.kind === 'item' &&
      (entry.item.id === shownId || !['done', 'failed', 'cancelled'].includes(entry.item.state)),
  );
  if (last === undefined || lifted.length === 0) return { ...woven, before: lifted };
  const after = new Map(woven.after).set(last, [...lifted, ...(woven.after.get(last) ?? [])]);
  return { ...woven, before: [], after };
}

/** "Today", "Yesterday", else the date. */
export function dayText(at: number, now: number): string {
  if (dayOf(at) === dayOf(now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayOf(at) === yesterday.toDateString()) return 'Yesterday';
  return new Date(at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}
