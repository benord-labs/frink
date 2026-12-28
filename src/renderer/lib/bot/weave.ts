import type { BotItem } from '../../../shared/types/bot';

/** A message with its replies; `at` is null while that is unknown. */
export type Turn = { id: string; at: number | null };
export type Woven = { kind: 'day'; at: number } | { kind: 'item'; item: BotItem };
export type Weave = {
  /** Work from before the first message. */
  before: Woven[];
  /** The day line above a message, where a day begins. */
  days: Map<string, number>;
  /** What came after a message and before the next. */
  after: Map<string, Woven[]>;
};

const dayOf = (at: number): string => new Date(at).toDateString();

/** Puts the bot's background work (oldest first) between its messages by time, with a line where a
 * day begins. A message without a time never moves work above itself. */
export function weave(turns: readonly Turn[], items: readonly BotItem[]): Weave {
  const woven: Weave = { before: [], days: new Map(), after: new Map() };
  let day: string | null = null;
  let next = 0;
  const isNewDay = (at: number): boolean => {
    const isNew = dayOf(at) !== day;
    day = dayOf(at);
    return isNew;
  };
  const takeUntil = (end: number, into: Woven[]): Woven[] => {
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
export function liftOpen(woven: Weave, shownId: string | null): Weave {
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
