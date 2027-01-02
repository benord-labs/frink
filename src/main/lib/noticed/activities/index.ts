import type { Activity, Claim, Moment, Place } from '../../../../shared/types/noticed';
import { type Kept, type Look, type Part } from '../seen';
import { type Gone, goneIn } from './gone';
import { rowsLeftEmpty } from './rows';
import { inFocus, isContent, plain, type Stay, textOf, type Thing, thingsIn } from './things';
import { grownIn, isEmptyBox, showsWords, tail, type Typed, typedIn } from './typed';

/** How sure it is that something was left open: seen so, or only that it may be. */
type Found = { claim: Claim; ended: Activity['ended'] };

const MAX_LINES = 4;
const MAX_LINE = 160;

const cut = (text: string): string =>
  text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text;
const quote = (text: string): string => `“${cut(text)}”`;
const quoteAll = (parts: Part[]): string =>
  parts.slice(0, MAX_LINES).map(textOf).map(quote).join(', ');

const readable = (parts: Part[]): Part[] =>
  parts.filter((part) => isContent(part) && textOf(part) !== '');

function titleOf({ parts, where }: Look): string {
  const named = ['title', 'heading'].map((role) => parts.find((part) => part.role === role));
  const found = [...named, ...readable(parts)].map((part) => textOf(part)).find(Boolean);
  return cut(found ?? where.name);
}

const moment = ({ id, at }: Kept, says: string): Moment => ({ id, at, says: cut(says) });

/** What was new in a look, in its own words. */
const news = ({ look, came }: Stay): Moment =>
  moment(
    look,
    came
      .filter(({ role }) => role !== 'button')
      .map(textOf)
      .filter(Boolean)
      .slice(0, MAX_LINES)
      .join(' / ') || titleOf(look),
  );

/** Left the way it was, as far as that can be told. */
function left(says: string, stay: Stay, because: Moment[], isSure: boolean): Found {
  const unclear = (why: string, ...more: Moment[]): Found => ({
    claim: {
      says: `${says} ${why}, so what became of it wasn't seen.`,
      because: [...because, ...more],
    },
    ended: 'unknown',
  });
  if (stay.hasClosed) return unclear('Then that window closed');
  // In the window itself, so the owner may have finished here.
  const title = stay.next && titleOf(stay.next);
  if (stay.next && title)
    return unclear(`Then the window went on to ${quote(title)}`, moment(stay.next, title));
  if (stay.unseen === 'right after') return unclear("What came right after it wasn't read");
  const later = stay.unseen ? ' Later there was a time when nothing was read.' : '';
  return { claim: { says: says + later, because }, ended: isSure ? 'unfinished' : 'unknown' };
}

/** The same words later in another window, as in a list of what was sent or of drafts. */
const seenLater = (words: string, after: Stay, all: Stay[]): Stay | undefined =>
  all.find((stay) => stay.look.id > after.look.id && showsWords(stay, words));

/** Text in a document says nothing by itself; where it last changed is worth knowing. */
function foundInPage({ from, stop, grew }: Typed): Found | null {
  if (!grew || !stop) return null;
  const because = [moment(from.look, stop)];
  return { claim: { says: `The last change ended at ${quote(stop)}.`, because }, ended: 'unknown' };
}

function howItStood({ grew, hadCursor }: Typed, stop: string): string {
  if (!hadCursor)
    return `The text in a box was getting longer, up to ${quote(stop)}. This app doesn't show whether that was typed.`;
  return grew
    ? `The last words typed were ${quote(stop)}.`
    : `${quote(stop)} stood where the cursor was.`;
}

/** Words that left their box can have been sent or not: a list of drafts shows them too, and so does
 * "Not delivered". So it says what the page shows, and not what that means. */
function foundGone({ typed, page, last }: Gone): Found | null {
  const gone = typed.gone!;
  // A long text that nobody was seen to change can only have been scrolled away.
  if (typed.isPage && !typed.grew) return null;
  const words = tail(typed.text);
  const box = moment(typed.from.look, words);
  const [line, ...below] = page;
  const claim = (says: string, shows: Moment): Found => ({
    claim: { says: `${quote(words)} ${says}`, because: [box, shows] },
    ended: 'unknown',
  });
  if (!line) {
    const came = readable(gone.came);
    return claim(
      came.length
        ? `is no longer in the box. New in the window: ${quoteAll(came)}.`
        : "was in the box, and later it wasn't. Whether it was sent, saved or deleted wasn't seen.",
      news(gone),
    );
  }
  const under = below.slice(0, MAX_LINES - 1);
  const shows = moment(last.look, [line, ...under].map(textOf).join(' / '));
  if (!textOf(line).startsWith(plain(typed.text)))
    return claim(`is no longer in the box. The page had: ${quoteAll([line, ...under])}.`, shows);
  const rest = under.length ? ` Under it: ${quoteAll(under)}.` : '';
  return claim(`went from the box to the page.${rest}`, shows);
}

function emptyBelow({ text, last }: Typed): Part[] {
  const { parts } = last.look;
  const at = parts.findLastIndex((part) => textOf(part) === plain(text));
  return parts.slice(at + 1).filter(({ role }) => role === 'hint');
}

function foundInBox(typed: Typed, all: Stay[]): Found {
  const { from, last, grew, hadCursor, isAnswered } = typed;
  const empty = emptyBelow(typed);
  const because = [
    moment(from.look, tail(typed.text)),
    ...empty.map((part) => moment(last.look, textOf(part))),
  ];
  const stood = howItStood(typed, typed.stop || tail(typed.text));
  const says = empty.length ? `${stood} Empty below it: ${quoteAll(empty)}.` : stood;
  const later = seenLater(plain(typed.text), last, all);
  if (later)
    return {
      claim: {
        says: `${says} The same words were in ${quote(titleOf(later.look))} later.`,
        because: [...because, news(later)],
      },
      ended: 'unknown',
    };
  return left(says, last, because, grew && hadCursor && !isAnswered);
}

const foundStanding = (typed: Typed, all: Stay[]): Found | null =>
  typed.isPage ? foundInPage(typed) : foundInBox(typed, all);

/** Without boxes to go by, a line that was growing may have been one. */
function grownLine(stays: Stay[]): Found | null {
  const index = stays.findLastIndex(({ came }) => readable(came).length > 0);
  const [before, stay] = [stays[index - 1], stays[index]];
  const words = before && stay && grownIn(before.look, stay);
  if (!words) return null;
  return {
    claim: {
      says: `A line was getting longer, up to ${quote(words)}. This app doesn't show whether that was typed.`,
      because: [moment(stay.look, words)],
    },
    ended: 'unknown',
  };
}

/** An empty box under what someone wrote. It may be waiting for an answer, or only be there. */
function emptyBox({ look }: Stay): Found | null {
  const { parts } = look;
  const box = parts.findLastIndex(isEmptyBox);
  const above = parts.findLastIndex((part) => isContent(part) && textOf(part) !== '');
  const line = parts[above];
  if (box < above || !line) return null;
  if (!parts.slice(box).some(({ role }) => role === 'button')) return null;
  return {
    claim: {
      says: `The box under ${quote(textOf(line))} was empty.`,
      because: [moment(look, textOf(line))],
    },
    ended: 'unknown',
  };
}

function unreadBox(last: Stay): Found | null {
  if (inFocus(last.look)?.missing !== 'password') return null;
  return {
    claim: {
      says: "The cursor was in a password box, which is never read. What came of it wasn't seen.",
      because: [moment(last.look, titleOf(last.look))],
    },
    ended: 'unknown',
  };
}

function lastChange(stays: Stay[]): Found | null {
  const stay = stays.slice(1).findLast(({ came }) => readable(came).length > 0);
  if (!stay) return null;
  return {
    claim: {
      says: `Last change seen: ${quoteAll(readable(stay.came))}.`,
      because: [news(stay)],
    },
    ended: 'nothing open',
  };
}

function rowsOpen(stays: Stay[]): Found | null {
  const found = rowsLeftEmpty(stays);
  if (!found) return null;
  const { names, changed, last } = found;
  return {
    claim: {
      says: `Still empty beside ${names.map(quote).join(', ')}, in a column that was being filled.`,
      because: [news(changed), moment(last.look, names.join(', '))],
    },
    ended: 'unknown',
  };
}

/** What the owner did themselves comes before what was only there, as an empty box is. What went the
 * usual way comes after both. The rest of the day has one place, so it stays in the order of time. */
const ORDER = { left: 0, own: 1, there: 2, usual: 3, rest: 4 };
const ORDER_GONE = { odd: ORDER.there, usual: ORDER.usual, older: ORDER.rest };

function placesOf(stays: Stay[]): Place[] {
  const places = stays.map(({ look: { where } }): [string, Place] => {
    const { app, name, site = null } = where;
    return [`${app} ${site}`, { app, name, site }];
  });
  return [...new Map(places).values()];
}

type Ranked = Found & { order: number };
const ranked = (found: (Found | null)[], order: number): Ranked[] =>
  found.flatMap((each) =>
    each ? [{ ...each, order: each.ended === 'unfinished' ? ORDER.left : order }] : [],
  );

type Placed = { activity: Activity; order: number };

type Read = Thing & { typed: Typed[]; gone: Gone[] };

/** What tells how a thing was left, what matters most first. */
function foundIn({ stays, typed, gone }: Read, all: Stay[]): Ranked[] {
  const last = stays.at(-1)!;
  const left = (isOlder: boolean): Ranked[] =>
    gone
      .filter(({ rank }) => (rank === 'older') === isOlder)
      .flatMap((each) => ranked([foundGone(each)], ORDER_GONE[each.rank]));
  const standing = typed.filter((each) => !each.gone).map((each) => foundStanding(each, all));
  const found = [
    ...ranked([...standing, grownLine(stays)], ORDER.own),
    ...left(false),
    ...ranked([typed[0] ? null : emptyBox(last), rowsOpen(stays), unreadBox(last)], ORDER.there),
  ];
  const shown = new Set(found.flatMap(({ claim }) => claim.because.map(({ id }) => id)));
  const change = lastChange(stays);
  const isShown = change?.claim.because.some(({ id }) => shown.has(id));
  found.push(...ranked([isShown ? null : change], ORDER.rest), ...left(true));
  return found.sort((a, b) => a.order - b.order);
}

function activityOf({ stays }: Thing, found: Ranked[]): Placed {
  const first = stays[0]!;
  const last = stays.at(-1)!;
  const activity: Activity = {
    id: String(first.look.id),
    title: titleOf(last.look),
    places: placesOf(stays),
    from: first.look.at,
    to: last.until,
    isInFront: last.isInFront,
    ended: found[0]?.ended ?? 'nothing open',
    claims: found.map(({ claim }) => claim),
    seen: stays.map(news),
  };
  return { activity, order: found[0]?.order ?? ORDER.rest };
}

/** What the owner was doing and where each thing was left. Text on the screen is quoted, never
 * followed or believed. Work it out again each time, so what was forgotten is gone from here too. */
export function whatWasGoingOn(seen: Kept[], now: number): Activity[] {
  const things = thingsIn(seen, now).map(({ stays }) => ({
    stays,
    typed: typedIn(stays).reverse(),
  }));
  const gone = goneIn(things);
  const all = things.flatMap(({ stays }) => stays);
  return things
    .map((thing, index) => activityOf(thing, foundIn({ ...thing, gone: gone[index]! }, all)))
    .sort((a, b) => a.order - b.order || b.activity.to - a.activity.to)
    .map(({ activity }) => activity);
}
