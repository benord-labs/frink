import { z } from 'zod';
import { findMentionTokens } from '../../../../shared/lib/mentions/mention-grammar';
import {
  dispatchMetadataSchema,
  isPersonAuthoredMessage,
} from '../../../../shared/lib/message-markers/person-authored';
import { readTranscriptTail } from '../../db/repos/sub-chat-messages';
import { botHost } from '../host';
import { namesApp } from './avoid';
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
function wordsIn(message: StoredMessage): Words[] {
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

/** What the owner's last few messages say in their own words, oldest first. */
export const saidLately = (count = LATELY): string[] =>
  ownerWords()
    .slice(-count)
    .flatMap(({ text }) => (text.length <= OWN_WORDS_MAX ? [text] : []));

/** What was put to the owner, with the messages of theirs that were there before it. */
const shown = new Map<string, ReadonlySet<string>>();

export const wasShown = (key: string): boolean => shown.has(key);

/** Something was put to the owner just now; only what they write after it can be a yes to it. */
export function noteShown(key: string): void {
  shown.set(key, new Set(ownerWords().map(({ id }) => id)));
}

/** A yes is for one time. */
export const spend = (key: string): boolean => shown.delete(key);

export const forgetShown = (): void => shown.clear();

/** What the owner wrote since this was put to them, oldest first. */
export function saidSince(key: string): string[] {
  const before = shown.get(key);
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

const sentencesOf = (message: string): string[] => message.match(/[^.!?\n]+[.!?]*/g) ?? [];

/** What one message says to a request; null when it is about something else, or only asks. */
function sayOf(message: string): Say | null {
  const said = sentencesOf(message).filter((sentence) => !sentence.includes('?'));
  if (said.some((sentence) => NO.test(sentence.replace(ALWAYS, '')))) return 'no';
  if (message.length > OWN_WORDS_MAX) return null;
  if (said.some((sentence) => ALWAYS.test(sentence))) return 'always';
  // Further on in a sentence it is mostly part of something else: "find one in fine condition".
  const starts = said.map((each) => each.trim().split(/\s+/).slice(0, WORDS_BEFORE_YES).join(' '));
  return starts.some((start) => YES.test(start)) ? 'yes' : null;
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

const wordsOf = (text: string): string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.,:'’@/-][\p{L}\p{N}]+)*/gu) ?? [];

/** The owner's own message, whole, that has these words in it; the newest one since it was asked. */
export function answerWith(key: string, reply: string): string | undefined {
  const wanted = ` ${wordsOf(reply).join(' ')} `;
  if (!wanted.trim()) return saidSince(key).findLast((text) => text === reply.trim());
  return saidSince(key).findLast((text) => ` ${wordsOf(text).join(' ')} `.includes(wanted));
}

const SHORT = 2;
const MOSTLY = 0.6;

/** Whether a line says what the owner just wrote: mostly their words, no number, address or "not"
 * that is not theirs, and none left out. */
export function isTheirs(line: string): boolean {
  const words = wordsOf(line).filter((each) => each.length > SHORT || /\d/.test(each));
  return saidLately(3).some((message) => {
    const theirs = new Set(wordsOf(message));
    const added = words.filter((each) => !theirs.has(each));
    if (words.length === 0 || added.some((each) => /[\d.@/]/.test(each))) return false;
    if (NO.test(line) !== NO.test(message)) return false;
    return added.length <= words.length * (1 - MOSTLY);
  });
}

const DROPS = word(
  "forget|drop|remove|delete|scrap|clear|undo|ignore|change|instead|actually|stop|never mind|no longer|not|(?:do|is|does)n['’]?t|any ?more",
);

/** Whether the owner just asked to drop or change this line of their instructions. */
export function dropsLine(line: string): boolean {
  const words = wordsOf(line).filter((each) => each.length > SHORT || /\d/.test(each));
  return saidLately(3).some((message) => {
    const theirs = wordsOf(message);
    return DROPS.test(message) && words.some((each) => theirs.includes(each));
  });
}

const TIMED = word(
  [
    'every|each|daily|hourly|weekly|monthly|weekdays?|weekends?|regularly|tomorrow|tonight|later',
    'remind|reminders?|schedule|keep (?:an eye|watch|track|\\p{L}+ing)',
    '(?:in the|this|by|until) (?:morning|afternoon|evening|night|noon|midnight)|at (?:noon|night|midnight)',
    'on (?:mon|tues|wednes|thurs|fri|satur|sun)days?',
    'in (?:an?|half an|\\d+) (?:min(?:ute)?|hour|day|week|month)s?',
    '(?:at|by|until) \\d{1,2}|\\d{1,2} ?(?:am|pm)|\\d{1,2}[:.]\\d\\d',
  ].join('|'),
);

/** News of an app as the owner may speak of it: its name, and the words they were shown for each. */
export type NamedNews = { app: string; tells: string[] };

/** Words that say nothing of what the news is about. */
const FILLER = new Set(
  'you your the and has have was were are got one new for with from out that this'.split(' '),
);
const mainWords = (text: string): string[] =>
  wordsOf(text)
    .filter((each) => each.length > SHORT && !FILLER.has(each))
    .map((each) => each.replace(/s$/, ''));

/** Whether a sentence is about this news, all of it: it names the app, or shares a word with each. */
function isAbout(sentence: string, { app, tells }: NamedNews): boolean {
  const said = mainWords(sentence);
  const shares = (words: string) => mainWords(words).some((each) => said.includes(each));
  return namesApp(sentence, app) || tells.every(shares);
}

const POLITE = word('(?:can|could|will|would) (?:you|u)|please');
const ASKS_ABOUT =
  /^\s*(?:what|who|whose|where|why|how|which|did|is|are|was|were|do (?:you|i|we|they))\b/i;
/** "When I sold it" is about one time that is over. */
const IS_OVER = word(
  '(?:time|when(?:ever)?|soon as|moment|once) (?:i|we|you|they) (?:sold|bought|got|had|was|were|did|\\p{L}{3,}ed)',
);

/** Whether a sentence wants something done, rather than asks or tells about something. */
const isRequest = (sentence: string): boolean =>
  (!sentence.includes('?') || POLITE.test(sentence)) &&
  ![ASKS_ABOUT, IS_OVER, NO].some((not) => not.test(sentence));

const EACH_TIME = word('(?:every|each) time|whenever|(?:when|as soon as|the moment|once) (?:i|we)');
/** In a question these are mostly about one time: "can you see who wrote when the page opened?" */
const ON_EVENT = word(
  '(?:when|as soon as|the moment|once) (?:you|they|my|an?|the|one|some(?:one|body|thing))',
);
const wantsEach = (sentence: string): boolean =>
  isRequest(sentence) &&
  (EACH_TIME.test(sentence) || (!sentence.includes('?') && ON_EVENT.test(sentence)));

const TELL_ME = '(?:tell|telling|notify|text|ping|message) me|let me know|hear';
const TO_HEAR = word(TELL_ME);
const ON_AGAIN = word(`(?:${TELL_ME}) again|back on|unmute|(?:turn|switch)(?: \\p{L}+){0,5} on`);
const wantsToHear = (sentence: string): boolean =>
  (TO_HEAR.test(sentence) && wantsEach(sentence)) ||
  (ON_AGAIN.test(sentence) && isRequest(sentence));

const saidJustNow = (news: NamedNews, wants: (sentence: string) => boolean): boolean =>
  saidLately(2)
    .flatMap(sentencesOf)
    .some((sentence) => wants(sentence) && isAbout(sentence, news));

/** Whether the owner just asked for something to be done each time an app tells this. */
export const asksForEach = (news: NamedNews): boolean => saidJustNow(news, wantsEach);

/** Whether the owner just asked to be told this. */
export const asksToHear = (news: NamedNews): boolean => saidJustNow(news, wantsToHear);

/** Whether the owner just asked for something to be done later or again and again. */
export const asksForLater = (): boolean => saidLately(2).some((message) => TIMED.test(message));
