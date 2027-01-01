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
    .extend({ limitCarryOn: z.unknown(), triggerSummary: z.unknown() })
    .partial()
    .optional(),
});

type StoredMessage = NonNullable<ReturnType<typeof readTranscriptTail>>['messages'][number];
type Words = { id: string; text: string };

/** A message without what the composer put in it: text picked from a page or a file is not the
 * owner's own. */
export function typed(text: string): string {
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

/** How far the bot has written in its chat. It differs once the bot wrote more. */
export function writtenSoFar(): string {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const tail = home && readTranscriptTail(db, home.subChatId, MESSAGES_READ);
  for (const message of tail?.messages.toReversed() ?? []) {
    const { data } = messageSchema.safeParse(message);
    if (data?.role !== 'assistant') continue;
    const said = data.parts.flatMap((part) => partSchema.safeParse(part).data?.text ?? []);
    if (said.length > 0) return `${data.id}:${said.join('').length}`;
  }
  return '';
}

/** What the owner's last few messages say in their own words, oldest first. */
export const saidLately = (count = LATELY): string[] =>
  ownerWords()
    .slice(-count)
    .flatMap(({ text }) => (text.length <= OWN_WORDS_MAX ? [text] : []));

/** What was put to the owner: when, and the messages of theirs that were there before it. */
const shown = new Map<string, { at: number; before: ReadonlySet<string> }>();

export const wasShown = (key: string): boolean => shown.has(key);

/** Something was put to the owner just now; only what they write after it can be a yes to it. */
export function noteShown(key: string): void {
  shown.set(key, { at: moment(), before: new Set(ownerWords().map(({ id }) => id)) });
}

/** When this was last put to them. Words typed earlier can still wait in a queue and be read after it. */
export const shownAt = (key: string): number => shown.get(key)?.at ?? 0;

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
const YES = word(
  'y|yes|yeah|yea|yep|yup|sure|ok|okay|okey|fine|agreed|approved?|confirm(?:ed)?|absolutely|definitely|go ahead|go for it|go on|do it|do that|please do|sounds good|of course|ja|klar|oui|si|sí|sim|claro|vale|tak|jo|hai|da|да|はい|是|是的|好|好的|可以|네|👍\\p{EMod}?|✅|👌\\p{EMod}?',
);
const NO = word(
  "no|nope|nah|not|never|(?:do|does|is|ca|wo|should)n['’]?t|without|stop|cancel|avoid|wait|hold on|(?:stay|keep) (?:off|away|out)|nein|nicht|nie|kein|non|pas|não|nem|нет|не|不|不要",
);
const ALWAYS = word(
  "always|automatically|every time|each time|from now on|by itself|(?:without|stop|no need to|do(?: not|n['’]?t)) ask(?:ing)?(?: me)?|immer|siempre|toujours|sempre|zawsze|всегда|いつも|总是",
);
const WORDS_BEFORE_YES = 3;

type Say = 'yes' | 'always' | 'no';

/** What one message says to a request; null when it is about something else, or only asks. */
function sayOf(message: string): Say | null {
  const sentences = message.match(/[^.!?\n]+[.!?]*/g) ?? [];
  const said = sentences.filter((sentence) => !sentence.includes('?'));
  if (said.some((sentence) => NO.test(sentence.replace(ALWAYS, '')))) return 'no';
  if (message.length > OWN_WORDS_MAX) return null;
  if (said.some((sentence) => ALWAYS.test(sentence))) return 'always';
  // Further on in a sentence it is mostly part of something else: "find one in fine condition".
  const starts = said.map((each) => each.trim().split(/\s+/).slice(0, WORDS_BEFORE_YES).join(' '));
  return starts.some((start) => YES.test(start)) ? 'yes' : null;
}

const BESIDE_YES = word('please|pls|thanks|thank you|send(?: it)?');

/** Nothing but a yes, with or without what it is to. "Yes, but say Monday" asks for other words, and
 * is not one to these. */
export function isOnlyYes(message: string, doing = BESIDE_YES): boolean {
  if (sayOf(message) !== 'yes') return false;
  const rest = [YES, BESIDE_YES, doing].reduce(
    (text, words) => text.replace(new RegExp(words.source, 'giu'), ''),
    message,
  );
  return /^[\p{P}\p{Z}\p{M}\s]*$/u.test(rest);
}

/** What the owner said to this since it was put to them; the last time counts. */
export const saidTo = (key: string): Say | null =>
  saidSince(key)
    .map(sayOf)
    .findLast((say) => say !== null) ?? null;

/** Whether the owner said yes to this since it was put to them. */
export function agreedTo(key: string): boolean {
  const say = saidTo(key);
  return say === 'yes' || say === 'always';
}

/** Phones write another apostrophe than the one the bot may read it out with. */
export const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replaceAll('’', "'")
    .match(/[\p{L}\p{N}]+(?:[.,:'@/-][\p{L}\p{N}]+)*/gu) ?? [];

const does = (verbs: string) =>
  word(`(?:(?:you can|and) )?(?:${verbs})(?: (?:it|(?:that|this)(?: (?:one|rule|line))?))?`);
const DOING = {
  remember: does('remember|save|add|keep'),
  forget: does('forget|drop|remove|delete|get rid of'),
};

/** Whether the newest thing the owner wrote is nothing but a yes to doing this with the line, and the
 * bot had just read it out to them: an "ok" to something else, or a yes they took back, is none. */
export function agreedToLine(key: string, line: string, doing: keyof typeof DOING): boolean {
  const chat = chatParts();
  const at = chat.findLastIndex(({ isOwner }) => isOwner);
  const newest = chat[at];
  if (!newest || !shown.has(key) || shown.get(key)?.before.has(newest.id)) return false;
  if (!isOnlyYes(newest.text, DOING[doing])) return false;
  const before = chat.slice(0, at);
  const asked = before.at(-1);
  if (!asked || asked.isOwner) return false;
  const said = before.filter(({ id, isOwner }) => !isOwner && id === asked.id);
  const read = wordsOf(said.map(({ text }) => text).join(' ')).join(' ');
  const words = wordsOf(line).join(' ');
  return words !== '' && ` ${read} `.includes(` ${words} `);
}

/** The owner's own message, whole, that has these words in it; the newest one since it was asked. */
export function answerWith(key: string, reply: string): string | undefined {
  const wanted = ` ${wordsOf(reply).join(' ')} `;
  if (!wanted.trim()) return saidSince(key).findLast((text) => text === reply.trim());
  return saidSince(key).findLast((text) => ` ${wordsOf(text).join(' ')} `.includes(wanted));
}

const SHORT = 2;
const MOSTLY = 0.6;

export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/);

/** The owner's own whole sentences behind this line: half of one can say the opposite.
 * Undefined when there are none, or when what they wrote after them may take them back. */
export function theirWordsFor(line: string): string | undefined {
  const words = wordsOf(line).filter((each) => each.length > SHORT || /\d/.test(each));
  let after = '';
  for (const { text: message } of ownerWords().slice(-3).toReversed()) {
    const later = after;
    after = `${message}\n${after}`;
    if (message.length > OWN_WORDS_MAX) continue;
    const all = new Set(wordsOf(message));
    const theirs = words.filter((each) => all.has(each));
    if (theirs.length === 0 || theirs.length < words.length * MOSTLY) continue;
    if (words.some((each) => !all.has(each) && /[\d.@/]/.test(each))) continue;
    const sentences = sentencesOf(message);
    const { from, to } = shortestWith(theirs, sentences);
    const whole = sentences.slice(from, to).join(' ').replace(/\s+/g, ' ').trim();
    const spoken = wordsOf(whole);
    const end = Math.max(...theirs.map((each) => spoken.indexOf(each))) + 1;
    if (UNSAYS.test(spoken.slice(end).join(' '))) continue;
    const rest = `${sentences.slice(to).join(' ')}\n${later}`;
    if (!NO.test(rest) && !DROPS.test(rest)) return whole;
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

const DROPS = word(
  "forget|drop|remove|delete|scrap|clear|undo|ignore|change|instead|actually|stop|never mind|no longer|not|(?:do|is|does)n['’]?t|any ?more",
);
/** Takes back the sentence it stands in. A "but not to dealers" there is kept with it instead. */
const UNSAYS = word('forget|scrap|undo|ignore|actually|never mind|cancel|wait|hold on');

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
