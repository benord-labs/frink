import { type Gap, isLook, type Kept, type Look, type Part, sameThing, whatChanged } from '../seen';

type KeptLook = Look & { id: number };

/** A look, what was new in it since the last one of the same thing, and what came after it. */
export type Stay = {
  look: KeptLook;
  came: Part[];
  until: number;
  /** What its window showed right after it. */
  next: KeptLook | null;
  /** Its window closed right after it. */
  hasClosed: boolean;
  /** When something wasn't seen that can have been about this. Later: other windows came first. */
  unseen: 'right after' | 'later' | null;
  /** Still in front, so it wasn't left yet. */
  isInFront: boolean;
};
/** One document, conversation or page. A window can show many, one after the other. */
export type Thing = { stays: Stay[] };

/** Shorter words, such as "ok", turn up in places that have nothing to do with each other. */
export const TELLING_LENGTH = 12;

export const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Works something out once for each thing that was seen. It goes when that is forgotten. */
function once<Seen extends object>(work: (seen: Seen) => string): (seen: Seen) => string {
  const known = new WeakMap<Seen, string>();
  return (seen) => {
    const text = known.get(seen) ?? work(seen);
    known.set(seen, text);
    return text;
  };
}

const tidy = once<Part>(({ text = '' }) => plain(text));
export const textOf = (part: Part | undefined): string => (part ? tidy(part) : '');

/** A big window can be read only in part, and what isn't there can then be in the rest. */
export const isWhole = ({ parts }: Look): boolean =>
  !parts.some(({ missing }) => missing === 'unreadable');

export const isContent = ({ role }: Part): boolean =>
  !['title', 'button', 'hint', 'field'].includes(role ?? 'text');

/** "2 of 3", "2/3" or "2 von 3" at the end of a line: how far along, in any language. */
const PROGRESS = /(\d{1,2})\s?(?:\/|\s\p{L}{1,4}\s)\s?(\d{1,2})$/u;

/** Without what changes by itself: a count of unread messages, or how far along it is. */
const nameOf = once<Look>(({ parts }) =>
  textOf(parts.find(({ role }) => role === 'title'))
    .replace(/^\(\d+\)\s*/, '')
    .replace(PROGRESS, ''),
);

/** Whether one is the other after a bit more typing, in the middle too. */
export function carriesOn(before: string, after: string): boolean {
  const shorter = Math.min(before.length, after.length);
  const same = sameStart(before, after);
  return shorter > 0 && same + sameEnd(before, after, shorter - same) >= shorter / 2;
}

function sameStart(a: string, b: string): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}

export function sameEnd(a: string, b: string, atMost: number): number {
  let length = 0;
  while (length < atMost && a.at(-1 - length) === b.at(-1 - length)) length++;
  return length;
}

export const inFocus = (look: Look): Part | undefined =>
  look.parts.find(({ hasFocus }) => hasFocus);

function hasSameFocus(before: Look, after: Look): boolean {
  const [a, b] = [inFocus(before), inFocus(after)];
  return a === b || (a !== undefined && b !== undefined && sameThing(a, b));
}

const boxText = (look: Look): string => {
  const part = inFocus(look);
  return part?.role === 'field' ? textOf(part) : '';
};

function sharesWords(a: Look, b: Look): boolean {
  const words = new Set(a.parts.filter(isContent).map(textOf));
  return b.parts.some(
    (part) => isContent(part) && textOf(part).length >= TELLING_LENGTH && words.has(textOf(part)),
  );
}

const isOneSite = (a: Look, b: Look): boolean => a.where.site === b.where.site;

const isOnePlace = (a: Look, b: Look): boolean => a.window === b.window && isOneSite(a, b);

/** One document can be open in two windows, and two documents can have one name. */
const isOpenTwice = (before: Look, after: Look): boolean =>
  nameOf(before) !== '' && nameOf(before) === nameOf(after) && sharesWords(before, after);

function hasSameName(before: Look, after: Look): boolean {
  const [short = '', long = ''] = [nameOf(before), nameOf(after)].sort(
    (a, b) => a.length - b.length,
  );
  if (short === long) return true;
  return short !== '' && long.startsWith(short) && sharesWords(before, after);
}

/** Whether a look shows what an earlier one did. Which app it is plays no part. */
const isSame = (before: Look, after: Look): boolean =>
  isOneSite(before, after) &&
  (before.window === after.window ? hasSameName : isOpenTwice)(before, after);

/** A new message is often named after what is being typed in it. */
function isRenamed(before: Look, after: Look): boolean {
  if (!isOnePlace(before, after)) return false;
  const typed = boxText(before);
  return typed.length >= TELLING_LENGTH && boxText(after).startsWith(typed);
}

function isStill(before: Look, after: Look): boolean {
  if (!isOnePlace(before, after)) return false;
  const { came, went } = whatChanged(before, after);
  return came.length + went.length === 0 && hasSameFocus(before, after);
}

/** Anything can be done then, in any window. Not while another one is in front that isn't read, as
 * Frink's own, and a look that was missed is soon followed by the next. */
const isDark = ({ gap }: Gap): boolean =>
  !['locked', 'asleep', 'not allowed', 'missed'].includes(gap);

const endOf = (seen: Kept[], index: number, now: number): number => seen[index + 1]?.at ?? now;

function goOnTo(next: KeptLook, last: Stay | undefined): void {
  if (!last) return;
  last.hasClosed = next.afterClosed === true;
  if (next.window === last.look.window) last.next = next;
}

/** Each look with how long it stayed and what came after. One that is there again after a lock or a
 * pause goes on from when it was first seen. */
function staysIn(seen: Kept[], now: number): Stay[] {
  const stays: Stay[] = [];
  /** How many were there before it last stopped watching. Any of them can have been in front then. */
  let beforeDark = 0;
  for (const [index, entry] of seen.entries()) {
    const last = stays.at(-1);
    const until = endOf(seen, index, now);
    if (!isLook(entry)) {
      if (isDark(entry)) beforeDark = Math.max(stays.length - 1, 0);
      if (last && (isDark(entry) || entry.gap === 'missed')) last.unseen = 'right after';
    } else if (last && isStill(last.look, entry)) Object.assign(last, { until, unseen: null });
    else {
      goOnTo(entry, last);
      const after = { next: null, hasClosed: false, unseen: null, isInFront: false };
      stays.push({ look: entry, came: entry.parts, until, ...after });
    }
  }
  for (const stay of stays.slice(0, beforeDark)) stay.unseen ??= 'later';
  return stays;
}

export function thingsIn(seen: Kept[], now: number): Thing[] {
  const things: Thing[] = [];
  const all = staysIn(seen, now);
  const [last, newest] = [all.at(-1), seen.at(-1)];
  if (last && newest) last.isInFront = isLook(newest);
  let earlier: Stay | undefined;
  for (const stay of all) {
    const { look } = stay;
    const thing = things.findLast(({ stays }) => {
      const last = stays.at(-1)!;
      return isSame(last.look, look) || (last === earlier && isRenamed(last.look, look));
    });
    if (thing) {
      stay.came = whatChanged(thing.stays.at(-1)!.look, look).came;
      thing.stays.push(stay);
    } else things.push({ stays: [stay] });
    earlier = stay;
  }
  return things;
}
