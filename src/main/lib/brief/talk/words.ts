import { namesRow, REFUSING, wordsOf } from '../../../../shared/lib/brief/naming';
import type { TalkAsk } from '../../../../shared/types/talk';

/** Said anywhere without changing anything. */
const HUM = 'um+|uh+|er+';
const THANKS = 'please|thanks|thank you';
/** Said around a phrase without changing it. */
const POLITE = `${HUM}|${THANKS}|frink|oh|well|so`;
/** The languages the listening model hears best; the panel's buttons serve every other. */
const YES = `yes|yeah|yep|yup|sure|ok|okay|correct|absolutely|definitely|go ahead|go for it|do it|do that|
  do|sounds good|that's right|oui|sí|si|ja|sim|tak|ano|da`;
/** Naming the act is a yes to that act alone: "stop" must never send something. */
const YES_TO: Record<TalkAsk['kind'], string> = {
  send: 'send|send it|send that',
  start: 'start|start it',
  stop: 'stop|stop it|stop that',
};
const NO = `no|nope|nah|don't|don't do it|don't do that|don't send it|don't send that|not now|cancel|cancel it|
  cancel that|leave it|never mind|nevermind|forget it|stop|wait|non|nein|nej|nee|não|nie|ne`;
/** Clear enough to act on before the person has finished. */
const TAKE_BACK = `no wait|wait no|no no|undo|undo that|undo it|take it back|take that back|cancel that|cancel it|
  scratch that|don't send it|don't send that`;
/** The same, once nothing more follows. */
const HOLD_BACK = `${TAKE_BACK}|no|wait|stop|cancel|hold on|never mind|nevermind`;
const END = `that's all|that's all for now|that is all|that's everything|bye|bye bye|goodbye|good bye|hang up|
  end the call|end call|stop listening|we're done|i'm done`;
const HUSH = `stop|wait|hold on|hang on|quiet|be quiet|shush|enough|that's enough|stop talking|one second|one moment`;
/** Sounds and words people make to show they are listening. */
const FILLER = `mm|mm hm|mhm|hm+|huh|ah|right|got it|i see|cool|great|nice|good|perfect|alright|all right|
  yes|yeah|yep|ok|okay|sure`;
/** One of the phrases, or several in a row, and nothing else. */
function only(phrases: string): RegExp {
  return new RegExp(`^(?:(?:${phrases.replace(/\s*\n\s*/g, '')})(?: |$))+$`, 'u');
}
const yesTo = {
  send: only(`${YES}|${YES_TO.send}`),
  start: only(`${YES}|${YES_TO.start}`),
  stop: only(`${YES}|${YES_TO.stop}`),
};
const [no, takeBack, holdBack, end, hush, filler] = [
  NO,
  TAKE_BACK,
  HOLD_BACK,
  END,
  HUSH,
  FILLER,
].map((phrases) => only(phrases));
const [hum, polite] = [HUM, POLITE].map((words) => new RegExp(`(?<= )(?:${words}) `, 'gu'));
/** Only at either end: "the thank you page" is not "the page". */
const thanks = new RegExp(`^(?:(?:${THANKS}) )+|(?: (?:${THANKS}))+$`, 'gu');

/** The words alone: no capitals, stops or politeness. */
function plain(text: string): string {
  const words = text
    .toLowerCase()
    .replaceAll('’', "'")
    .replaceAll('do not', "don't")
    .match(/[\p{L}\p{N}']+/gu);
  return ` ${(words ?? []).join(' ')} `.replace(polite, '').trim();
}

export const isYes = (text: string, to: TalkAsk['kind']): boolean => yesTo[to].test(plain(text));
export const isNo = (text: string): boolean => no.test(plain(text));
/** Takes back what has not left yet. `settled`: the person has finished speaking. */
export const isUndo = (text: string, settled: boolean): boolean =>
  (settled ? holdBack : takeBack).test(plain(text));
export const isEnd = (text: string): boolean => end.test(plain(text));
export const isHush = (text: string): boolean => hush.test(plain(text));
export const isFiller = (text: string): boolean => {
  const words = plain(text);
  return words === '' || filler.test(words);
};

/** The same as one of these, but for capitals, stops and politeness. */
export const isOneOf = (text: string, options: string[]): boolean =>
  options.some((option) => plain(option) === plain(text));

/** Mostly the words Frink is saying, so the microphone has heard Frink itself. */
export function isEcho(heard: string, saying: string): boolean {
  const [words, spoken] = [wordsOf(heard), wordsOf(saying)];
  if (words.length === 0) return false;
  // A word or two has to match exactly as spoken: a real "yes" may well be in the sentence too.
  if (words.length < 3) return ` ${spoken.join(' ')} `.includes(` ${words.join(' ')} `);
  const left = [...spoken];
  const shared = words.filter((word) => {
    const at = left.indexOf(word);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
  return shared.length / words.length >= 0.7;
}

/** A chat or a project, by what it is called. `also`: said along with its name, such as a chat's
 * project, but not enough alone. */
export type Named = { name: string; also?: string | null };
/** Whom an order would be for. */
type Addressee = {
  who: Named;
  /** Everything else of its kind, since a name it shares with one of them does not say which. */
  others: Named[];
  /** Those of them that Frink knows of now: an order that names one as well is not only for `who`. */
  known: Named[];
};
type Order = { kind: TalkAsk['kind']; address: string; messages: string[] };

const ORDER = new RegExp(
  `^(?:(?:and|also|then|so|well|oh|ok|okay|right|now|frink) )*(?<request>(?:can|could|will) you )?(?:please )?(?:just )?(?:${[
    '(?<send>tell|ask|say|send|answer|reply)',
    '(?<stop>stop)',
    '(?<start>start (?:(?:a|another) )?(?:new )?chat)',
  ].join('|')}) (?<rest>.+)$`,
  'u',
);

/** The words as they were said, in order, without capitals, sentence marks and politeness. */
function exactly(text: string): string {
  const words = text
    .toLowerCase()
    .replaceAll('’', "'")
    .split(/\s+/)
    .map((word) => word.replace(/^["'“(]+|[.,;:!?…"'”)]+$/gu, ''));
  return ` ${words.filter(Boolean).join(' ')} `.replace(hum, '').trim().replace(thanks, '');
}
const withoutThe = (words: string) => words.replace(/\bthe /gu, '');

const isRefusing = (word: string) =>
  REFUSING.has(word) || /n't$|^(?:cannot|cant|dont|wont)$/.test(word);

/** How many of the first words only say whom it is for: "payments", or "the payments one". */
function addressLength(words: string[], { name, also }: Named): number {
  // A "don't" belongs to the message, also when a chat has it in its name.
  const own = new Set(wordsOf(`${name} ${also ?? ''}`).filter((word) => !isRefusing(word)));
  const isOwn = (word = '') =>
    wordsOf(word).length > 0 && wordsOf(word).every((part) => own.has(part));
  const from = words[0] === 'the' ? 1 : 0;
  let to = from;
  while (isOwn(words[to])) to += 1;
  if (to === from) return 0;
  return from && /^(?:one|chat|tab|project)$/.test(words[to] ?? '') ? to + 1 : to;
}

/** Splits "<who> <message>" or "<message> to <who>", or gives null when neither names them.
 * `atEnd`: the second way makes sense. */
function splitOff(who: Named, words: string[], joiner: 'to' | 'in', atEnd: boolean) {
  const from = words[0] === joiner ? 1 : 0;
  const to = from + addressLength(words.slice(from), who);
  // "Start a chat" needs its "in": "start a chat shop" may not be about the project.
  if (to > from && (from || joiner === 'to'))
    return { address: words.slice(from, to), message: words.slice(to) };
  const at = words.lastIndexOf(joiner);
  const last = words.slice(at + 1);
  const isLast = atEnd && at > 0 && last.length > 0 && addressLength(last, who) === last.length;
  return isLast ? { address: last, message: words.slice(0, at) } : null;
}

/** What a clause tells Frink to do for them. Null when it is no order, or not one for them. */
function orderFor(clause: string, who: Named): Order | null {
  const { request, send, stop, start, rest } = ORDER.exec(exactly(clause))?.groups ?? {};
  // "Tell payments yes?" wonders; "can you tell payments yes?" does not.
  if (!rest || (/\?\W*$/.test(clause) && !request && send !== 'ask')) return null;
  // "Tell the team to talk to payments" is not for payments.
  const atEnd = !stop && send !== 'tell' && send !== 'ask';
  const parts = splitOff(who, rest.split(' '), start ? 'in' : 'to', atEnd);
  if (!parts || (!stop && parts.message.length === 0)) return null;
  const [first, ...more] = parts.message;
  const messages = [parts.message.join(' ')];
  if (more.length > 0 && /^(?:to|that|with|please)$/.test(first)) messages.push(more.join(' '));
  const kind = send ? 'send' : stop ? 'stop' : 'start';
  return { kind, address: parts.address.join(' '), messages };
}

/** Each order in one turn, with all that was said after it up to the next one, so that a "no, wait"
 * stays with what it is about. A sentence counts only when it begins with an order. */
export function clausesOf(said: string, everyone: Named[]): string[] {
  const isOrder = (part: string) => everyone.some((who) => orderFor(part, who));
  const clauses: string[] = [];
  const add = (more: string) => {
    if (clauses.length > 0) clauses.push(clauses.pop() + more);
  };
  for (const sentence of said.split(/(?<=[.!?…])\s+|\n/)) {
    if (isFiller(sentence)) continue;
    const [first, ...parts] = sentence.split(/,?\s+(?=and\s)/i);
    if (!isOrder(first)) {
      add(`\n${sentence}`);
      continue;
    }
    clauses.push(first);
    for (const part of parts) {
      if (isOrder(part)) clauses.push(part);
      else add(` ${part}`);
    }
  }
  return clauses;
}

const asRow = (chat: string) => ({ chat, title: '', options: [] });
const inFull = ({ name, also }: Named) => asRow(`${name} ${also ?? ''}`);

/** The one rule for what is done without a question: a single clause is an order of this kind, names
 * them and nobody else, and has exactly these words, in this order, and no more. */
export function isOrdered(
  kind: TalkAsk['kind'],
  text: string,
  clauses: string[],
  { who, others, known }: Addressee,
): boolean {
  const theirs = clauses.flatMap((clause) => {
    const order = orderFor(clause, who);
    const isNamed = order && namesRow(order.address, asRow(who.name), others.map(inFull));
    return isNamed ? { clause, ...order } : [];
  });
  const [order] = theirs;
  if (theirs.length !== 1 || order.kind !== kind || order.clause.includes('\n')) return false;
  if (known.some(({ name }) => namesRow(order.clause, asRow(name), [inFull(who)]))) return false;
  const wanted = withoutThe(exactly(text));
  return order.messages.some((message) => withoutThe(message) === wanted);
}
