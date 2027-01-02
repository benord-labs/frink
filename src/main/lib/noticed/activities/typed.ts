import type { Look, Part } from '../seen';
import {
  carriesOn,
  inFocus,
  isContent,
  isWhole,
  plain,
  sameEnd,
  type Stay,
  TELLING_LENGTH,
  textOf,
} from './things';

/** What stood in a box the owner could type in. */
export type Typed = {
  text: string;
  /** Where the last change to it ended. */
  stop: string;
  /** It was seen to come there, rather than being there already. */
  grew: boolean;
  /** Since when it was like this. */
  from: Stay;
  /** When it was last seen like this. */
  last: Stay;
  /** How many lines there were below it. */
  below: number;
  /** That changed since, as when a search finds something. */
  isAnswered: boolean;
  /** The box is a whole document, file or terminal, which has text in it when nothing is left. */
  isPage: boolean;
  /** The cursor was in it. Not every app says where that is, and a program can fill a box too. */
  hadCursor: boolean;
  /** When it was first seen to be gone from the box. */
  gone: Stay | null;
};

const MAX_QUOTE = 120;
/** A message is seldom longer than this, and a document, a file or a terminal soon is. */
const MESSAGE_LINES = 10;

const lastLine = (text: string): string => plain(text.trimEnd().split('\n').at(-1) ?? '');

/** The end of a text, from the start of its last line. */
export function tail(text: string): string {
  const line = lastLine(text);
  return line.length > MAX_QUOTE ? `…${line.slice(-MAX_QUOTE)}` : line;
}

const isField = ({ role }: Part): boolean => role === 'field';
export const isEmptyBox = (part: Part): boolean =>
  part.role === 'hint' || (isField(part) && part.missing === undefined && textOf(part) === '');

const isBox = (part: Part): boolean => isField(part) || part.role === 'hint';

/** A short word can be in any line by chance, so it has to end one, and not be part of a word. */
const isIn = (words: string, line: string): boolean =>
  words.length >= TELLING_LENGTH
    ? line.includes(words)
    : line.endsWith(words) && !/[\p{L}\p{N}]$/u.test(line.slice(0, line.length - words.length));

/** The empty box that this one was. Words that were on the page already were not typed just now: a
 * message that was sent is being changed. */
function emptyBefore(before: Look, look: Look, field: Part): Part | undefined {
  const words = lastLine(field.text ?? '');
  if (before.parts.some((part) => isIn(words, textOf(part)))) return undefined;
  const [was, now] = [before.parts.filter(isBox), look.parts.filter(isBox)];
  const isThere = (box: Part): boolean =>
    now.some((part) => part.role === box.role && textOf(part) === textOf(box));
  const gone =
    was.length === now.length
      ? was.slice(now.indexOf(field)).slice(0, 1)
      : was.filter((box) => !isThere(box));
  return gone.every(isEmptyBox) ? gone[0] : undefined;
}

const linesBelow = ({ parts }: Look, box: Part): number =>
  parts.slice(parts.indexOf(box) + 1).filter((part) => isContent(part) && textOf(part) !== '')
    .length;

/** Whether a line that is new here has these words in it. */
export const showsWords = ({ came }: Stay, words: string): boolean =>
  words.length >= TELLING_LENGTH &&
  came.some((part) => isContent(part) && textOf(part).includes(words));

/** The end of a line that got longer, in an app that doesn't tell a box from other text. */
export function grownIn(before: Look, { came }: Stay): string | undefined {
  const lines = before.parts
    .filter(({ role }) => role === undefined)
    .map(textOf)
    .filter(Boolean);
  const grown = came.find((part) => {
    const text = textOf(part);
    if (part.role !== undefined || text.length < TELLING_LENGTH) return false;
    return lines.some((line) => text.length > line.length && text.startsWith(line));
  });
  return grown && tail(textOf(grown));
}

/** The Mac calls all text that can be changed a field, from a reply to a book. */
function isWholePage({ parts }: Look, field: Part): boolean {
  const lines = (field.text ?? '').trim().split('\n').length;
  if (field.missing === 'cut' || lines > MESSAGE_LINES) return true;
  return lines > 1 && !parts.some((part) => part.role === 'button' || isContent(part));
}

/** The text of a box after a change, up to where that change ended. Empty when that can't be told:
 * the end of a text that is cut moves by itself. */
function stopIn(before: string, field: Part): string {
  const after = field.text ?? '';
  // What was added can end like the text before it, as in "tea and" and "tea and milk and".
  if (after.startsWith(before)) return tail(after);
  const same = sameEnd(before, after, Math.min(before.length, after.length));
  return field.missing === 'cut' && same === 0 ? '' : tail(after.slice(0, after.length - same));
}

function begin(field: Part, stay: Stay, before: Look | undefined): Typed {
  const empty = before && emptyBefore(before, stay.look, field);
  const below = linesBelow(stay.look, field);
  return {
    text: field.text ?? '',
    stop: tail(field.text ?? ''),
    grew: empty !== undefined,
    from: stay,
    last: stay,
    below,
    isAnswered: empty !== undefined && linesBelow(before!, empty) !== below,
    isPage: isWholePage(stay.look, field),
    hadCursor: field.hasFocus === true,
    gone: null,
  };
}

/** The box that is being typed in now, or in an app that never says where the cursor is, one with a
 * text that got longer. */
function beginIn(fields: Part[], stay: Stay, before: Stay | undefined): Typed | null {
  const field = fields.find((each) => each.hasFocus);
  if (field) return begin(field, stay, before?.look);
  if (!before || inFocus(stay.look)) return null;
  for (const each of fields) {
    const was = before.look.parts.find((part) => isField(part) && isLonger(part, each));
    if (was) return goOn(begin(was, before, undefined), each, stay);
  }
  return null;
}

const isLonger = (before: Part, after: Part): boolean =>
  textOf(after).length > textOf(before).length && carriesOn(textOf(before), textOf(after));

function goOn(typed: Typed, field: Part, stay: Stay): Typed {
  const after = field.text ?? '';
  const isChanged = after !== typed.text;
  const below = linesBelow(stay.look, field);
  return {
    ...typed,
    text: after,
    stop: isChanged ? stopIn(typed.text, field) : typed.stop,
    grew: typed.grew || isChanged,
    from: isChanged ? stay : typed.from,
    last: stay,
    below,
    isAnswered: typed.isAnswered || below !== typed.below,
    isPage: isWholePage(stay.look, field),
    hadCursor: typed.hadCursor || field.hasFocus === true,
  };
}

/** Everything that was in a box while one thing was in front, oldest first. */
export function typedIn(stays: Stay[]): Typed[] {
  const done: Typed[] = [];
  let open: Typed[] = [];
  for (const [index, stay] of stays.entries()) {
    const { look } = stay;
    const fields = look.parts.filter((part) => isField(part) && textOf(part) !== '');
    const still: Typed[] = [];
    for (const typed of open) {
      const at = fields.findIndex((field) => carriesOn(plain(typed.text), textOf(field)));
      const [field] = at < 0 ? [] : fields.splice(at, 1);
      if (field) still.push(goOn(typed, field, stay));
      else if (isWhole(look) || showsWords(stay, plain(typed.text)))
        done.push({ ...typed, gone: stay });
      else still.push(typed);
    }
    const begun = beginIn(fields, stay, stays[index - 1]);
    if (begun) still.push(begun);
    open = still;
  }
  return [...done, ...open];
}
