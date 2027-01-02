import { z } from 'zod';
import { findMentionTokens } from '../../../../shared/lib/mentions/mention-grammar';
import {
  dispatchMetadataSchema,
  isPersonAuthoredMessage,
} from '../../../../shared/lib/message-markers/person-authored';
import { readTranscriptTail } from '../../db/repos/sub-chat-messages';
import { botHost } from '../host';
import { moment } from '../sends/moments';
import { readHome } from './store';

// A page can tell the bot anything, so a yes is looked for in what the owner really wrote. Pasted text
// looks like any other: a long message is never a yes, a rule or a request.

const MESSAGES_READ = 40;
const LATELY = 6;
const OWN_WORDS_MAX = 300;
/** So long after the bot wrote, a yes can still be to that and not to what an app asks meanwhile. A
 * guess: too long means one more question, too short a yes to the wrong thing. */
const STILL_ASKED_MS = 10 * 60_000;

const partSchema = z.object({
  type: z.string(),
  text: z.string().optional().catch(undefined),
  toolCallId: z.string().optional().catch(undefined),
  input: z.object({ text: z.string() }).optional().catch(undefined),
});
const messageSchema = z.object({
  id: z.string(),
  role: z.string(),
  parts: z.array(z.unknown()),
  /** Marks a message that Frink, a flow or a task wrote. */
  metadata: dispatchMetadataSchema
    .unwrap()
    .extend({
      limitCarryOn: z.unknown(),
      triggerSummary: z.unknown(),
      startedAt: z.number().catch(0),
      durationMs: z.number().catch(0),
    })
    .partial()
    .optional(),
});

type StoredMessage = NonNullable<ReturnType<typeof readTranscriptTail>>['messages'][number];
type Words = { id: string; text: string };

/** A message without what the composer put in it: text picked from a page or a file is not the
 * owner's own. */
function typed(text: string): string {
  let rest = '';
  let cursor = 0;
  for (const { start, end } of findMentionTokens(text)) {
    rest += text.slice(cursor, start);
    cursor = end;
  }
  return (rest + text.slice(cursor)).trim();
}

/** Frink names the calls it adds for what the owner wrote meanwhile; a tool the bot calls by the
 * same name is named by its model. */
const STEER = 'steer-';

/** What the owner wrote in one message, or while the bot was writing it. */
export function wordsIn(message: StoredMessage): Words[] {
  const { data } = messageSchema.safeParse(message);
  if (!data || data.metadata?.limitCarryOn || data.metadata?.triggerSummary) return [];
  const { id, role, metadata } = data;
  const parts = data.parts.flatMap((part) => partSchema.safeParse(part).data ?? []);
  if (role !== 'user') {
    return parts.flatMap(({ type, toolCallId, input }) =>
      type === 'tool-Steer' && toolCallId?.startsWith(STEER) && input
        ? [{ id: toolCallId, text: typed(input.text) }]
        : [],
    );
  }
  const text = parts.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('\n');
  return isPersonAuthoredMessage({ role, metadata, text }) ? [{ id, text: typed(text) }] : [];
}

/** Whether this message is one the owner wrote. */
export const isFromOwner = (message: StoredMessage): boolean => wordsIn(message).length > 0;

function ownerWords(): Words[] {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const tail = home && readTranscriptTail(db, home.subChatId, MESSAGES_READ);
  return tail?.messages.flatMap(wordsIn) ?? [];
}

type Said = Words & { isOwner: boolean };

const ownersIn = (message: StoredMessage): Said[] =>
  wordsIn(message).map(({ id, text }) => ({ id, text, isOwner: true }));

/** The end of the bot's chat as it was written, one piece of text after the other. */
function chatParts(): Said[] {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const tail = home && readTranscriptTail(db, home.subChatId, MESSAGES_READ);
  return (tail?.messages ?? []).flatMap((message) => {
    const { data } = messageSchema.safeParse(message);
    if (data?.role !== 'assistant') return ownersIn(message);
    return data.parts.flatMap((part): Said[] => {
      const steered = ownersIn({ ...message, parts: [part] });
      const text = partSchema.safeParse(part).data?.text;
      if (steered.length > 0 || !text) return steered;
      return [{ id: data.id, text, isOwner: false }];
    });
  });
}

/** The id of the newest thing the owner wrote. */
export const newestFromOwner = (): string | undefined => ownerWords().at(-1)?.id;

type Written = { written: string; at?: number };

/** How far the bot has written in its chat, and when, if that is known. */
function lastFromBot(): Written {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const tail = home && readTranscriptTail(db, home.subChatId, MESSAGES_READ);
  for (const message of tail?.messages.toReversed() ?? []) {
    const { data } = messageSchema.safeParse(message);
    if (data?.role !== 'assistant') continue;
    const said = data.parts.flatMap((part) => partSchema.safeParse(part).data?.text ?? []);
    if (said.length === 0) continue;
    const { startedAt, durationMs = 0 } = data.metadata ?? {};
    const at = startedAt ? startedAt + durationMs : undefined;
    return { written: `${data.id}:${said.join('').length}`, at };
  }
  return { written: '' };
}

/** It differs once the bot wrote more. */
export const writtenSoFar = (): string => lastFromBot().written;

/** How far the bot had written, when the owner answered that or it is long ago. */
function doneWith(): string | undefined {
  const { written, at } = lastFromBot();
  const isLongAgo = at !== undefined && botHost.now() - at > STILL_ASKED_MS;
  return isLongAgo || chatParts().at(-1)?.isOwner ? written : undefined;
}

/** What the owner's last few messages say in their own words, oldest first. */
export const saidLately = (count = LATELY): string[] =>
  ownerWords()
    .slice(-count)
    .flatMap(({ text }) => (text.length <= OWN_WORDS_MAX ? [text] : []));

/** What was put to the owner: when, the messages of theirs that were there before it, and the words of
 * the bot that were done with by then. */
const shown = new Map<string, { at: number; before: ReadonlySet<string>; doneWith?: string }>();

export const wasShown = (key: string): boolean => shown.has(key);

/** Something was put to the owner just now; only what they write after it can be a yes to it. */
export function noteShown(key: string): void {
  const before = new Set(ownerWords().map(({ id }) => id));
  shown.set(key, { at: moment(), before, doneWith: doneWith() });
}

/** When this was last put to them. Words typed earlier can still wait in a queue and be read after it. */
export const shownAt = (key: string): number => shown.get(key)?.at ?? 0;

/** Whether the bot wrote nothing that could ask for this, or for something else, by now. */
export const isWithoutWords = (key: string): boolean => shown.get(key)?.doneWith === writtenSoFar();

/** A yes is for one time. */
export const spend = (key: string): boolean => shown.delete(key);

export const forgetShown = (): void => shown.clear();

/** What the owner wrote since this was put to them, oldest first. */
export function saidSince(key: string): string[] {
  const before = shown.get(key)?.before;
  return before
    ? ownerWords().flatMap(({ id, text }) => (before.has(id) || !text ? [] : [text]))
    : [];
}

const word = (words: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');
type Replies = { bot: string | null; owner: string[] };

/** What to go by for an answer to this: what the owner wrote since it was put to them, after any long
 * message, and what the bot last wrote to them before the newest of it. */
export function repliesTo(key: string): Replies {
  const said = saidSince(key);
  const owner = said.slice(said.findLastIndex((text) => text.length > OWN_WORDS_MAX) + 1);
  return { bot: lastAsked(), owner };
}

/** What the bot wrote to the owner right before their newest message; null when that was nothing. */
function lastAsked(): string | null {
  const chat = chatParts();
  const before = chat.slice(
    0,
    chat.findLastIndex(({ isOwner }) => isOwner),
  );
  const asked = before.findLast(({ isOwner }) => !isOwner);
  const said = before.filter(({ id, isOwner }) => !isOwner && id === asked?.id);
  return said.map(({ text }) => text).join('\n') || null;
}

/** Phones write another apostrophe than the one the bot may read it out with. */
export const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replaceAll('’', "'")
    .match(/[\p{L}\p{N}]+(?:[.,:'@/-][\p{L}\p{N}]+)*/gu) ?? [];

/** The owner's own message, whole, that has these words in it; the newest one since it was asked. */
export function answerWith(key: string, reply: string): string | undefined {
  const wanted = ` ${wordsOf(reply).join(' ')} `;
  if (!wanted.trim()) return saidSince(key).findLast((text) => text === reply.trim());
  return saidSince(key).findLast((text) => ` ${wordsOf(text).join(' ')} `.includes(wanted));
}

const SHORT = 2;
const MOSTLY = 0.6;

export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/);

/** The owner's own whole sentences behind this line: half of one can say the opposite. `said` is what
 * they wrote from that message on, when there is more of it: that may take them back. */
export function theirWordsFor(line: string): { whole: string; said?: string[] } | undefined {
  const words = wordsOf(line).filter((each) => each.length > SHORT || /\d/.test(each));
  const said: string[] = [];
  for (const { text: message } of ownerWords().slice(-3).toReversed()) {
    said.unshift(message);
    if (message.length > OWN_WORDS_MAX) continue;
    const all = new Set(wordsOf(message));
    const theirs = words.filter((each) => all.has(each));
    if (theirs.length === 0 || theirs.length < words.length * MOSTLY) continue;
    if (words.some((each) => !all.has(each) && /[\d.@/]/.test(each))) continue;
    const sentences = sentencesOf(message);
    const { from, to } = shortestWith(theirs, sentences);
    const whole = sentences.slice(from, to).join(' ').replace(/\s+/g, ' ').trim();
    const isAll = wordsOf(line).join(' ') === wordsOf(message).join(' ') && !/[?？؟]/.test(message);
    return isAll && said.length === 1 ? { whole } : { whole, said };
  }
  return undefined;
}

/** The fewest sentences in a row that have all these words. */
function shortestWith(words: string[], sentences: string[]) {
  for (let size = 1; size < sentences.length; size++) {
    for (let from = 0; from + size <= sentences.length; from++) {
      const to = from + size;
      const said = new Set(wordsOf(sentences.slice(from, to).join(' ')));
      if (words.every((each) => said.has(each))) return { from, to };
    }
  }
  return { from: 0, to: sentences.length };
}

const TIMED = word(
  [
    'every|each|daily|hourly|weekly|fortnight(?:ly)?|monthly|yearly|annually|once a year|weekdays?|weekends?|regularly|tomorrow|tonight|later',
    'remind|reminders?|schedule|keep (?:an eye|watch|track|\\p{L}+ing)',
    '(?:in the|this|by|until) (?:morning|afternoon|evening|night|noon|midnight)|at (?:noon|night|midnight)',
    'on (?:mon|tues|wednes|thurs|fri|satur|sun)days?',
    'in (?:an?|half an|\\d+) (?:min(?:ute)?|hour|day|week|month)s?',
    '(?:at|by|until) \\d{1,2}|\\d{1,2} ?(?:am|pm)|\\d{1,2}[:.]\\d\\d',
  ].join('|'),
);

/** Whether the owner just asked for something to be done later or again and again. */
export const asksForLater = (): boolean => saidLately(2).some((message) => TIMED.test(message));
