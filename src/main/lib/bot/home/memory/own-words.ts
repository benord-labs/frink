import { saidAtLength, saidLately, wordsOf } from '../consent';
import { FREE_WORDS, LITTLE_WORDS, stem } from './words';

// A page can ask the bot to remember something too, so a fact is held against what the owner wrote.

/** This much of a fact may be the bot's own words. */
const ADDED_MAX = 0.4;

const DIGIT_WORDS = 'zero|oh|one|two|three|four|five|six|seven|eight|nine|double';
const DIGITS = `(?:\\d(?:[ .-]?\\d){2}|(?:(?:${DIGIT_WORDS})\\W+){2})`;
const OPENS =
  'pin|(?:pass)?code|cvv|cvc|otp|2fa|combo|combination|alarm|safe|lock(?:box)?|unlocks?|gate|door|keypad|ssn';
const NUMBERED = `${OPENS}|card|passport|licen[cs]e|account|iban|security`;
const LETS_IN = 'pass|log-?in|wi-?fi(?: key)?';
/** "Wifi is slow" gives nothing away. */
const HARMLESS =
  'slow|fast|down|off|on|bad|good|great|terrible|broken|fine|rubbish|crap|back|working|included|free|not|so|too|really|very|always|never|in|at';

const SECRETS = [
  /pass(?:word|code|phrase|wd)|(?<![a-z])(?:pwd?|pword)(?![a-z])|passwort|contraseña|mot de passe/i,
  /\b(?:private|secret|api|access|recovery|seed)[ -](?:key|token|phrase|word|code)/i,
  /\bsort[ -]?code\b.*\d/i,
  // The telling word and its number, in either order.
  new RegExp(`\\b(?:${NUMBERED})(?![a-z]).*${DIGITS}`, 'i'),
  new RegExp(`${DIGITS}.*\\b(?:${OPENS})(?![a-z])`, 'i'),
  new RegExp(`\\b(?:${LETS_IN})\\b\\s*(?:is|was|=|:|['’]s)\\s*(?!(?:${HARMLESS})\\b)\\S`, 'i'),
  new RegExp(`\\S\\s*(?:is|=)\\s+(?:my|the|our)\\b.*\\b(?:${LETS_IN})\\W*$`, 'i'),
  new RegExp(`\\b(?:${LETS_IN})\\b.*\\b(?=\\w*\\d)(?=\\w*[a-z])\\w{5,}`, 'i'),
  /\blog-?in\b.*\d/i,
  // A long number, however it is spaced: a card, an account, a passport, a phone.
  /\d{6}|\d(?:[ -]?\d){8}|\b\d\d([ .-])\d\d\1\d\d\b/,
  /\b[a-z]{2} ?\d\d ?\d\d ?\d\d ?[a-d]\b/i,
  // Mostly keys: long, with letters and numbers mixed.
  /\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{16,}/i,
];
const DATE = /\b\d{4}-\d\d-\d\d\b/g;

/** Whether a text looks to have a password, a code, or the number of a card or an ID in it. */
export function holdsSecret(text: string): boolean {
  const rest = text.replace(DATE, '');
  return SECRETS.some((secret) => secret.test(rest));
}

/** What they quote is someone else's: a line after ">", or words in quotation marks. Not the inches of
 * a 6" screen, nor the apostrophe in "don't". */
const QUOTED = [
  /^\s*>.*$/gm,
  /(?<![\p{L}\p{N}])["“„«][^"“”»]*(?:["“”»]|$)/gu,
  /(?<![\p{L}\p{N}])['‘].*?['’](?![\p{L}\p{N}])/gu,
];
const withoutQuotes = (message: string): string =>
  QUOTED.reduce((text, quoted) => text.replace(quoted, ' '), message);

const saysSomething = (each: string): boolean => !FREE_WORDS.has(stem(each));

const plain = (each: string): string => stem(each.replace(/(?<=\d)(?:st|nd|rd|th)$/, ''));

/** "Sat" is "Saturday" and "3rd" is "3", but "sell" is not "seller". */
function isSame(one: string, other: string): boolean {
  const [short, long] = [plain(one), plain(other)].toSorted((a, b) => a.length - b.length);
  if (short === long || /\d/.test(long)) return short === long;
  return short.length > 2 && long.startsWith(short) && long.length - short.length > 2;
}

/** Whether a fact is mostly in the owner's words, or those of the fact it replaces, with no number or
 * address that is not theirs. What they meant is for the model to say. */
function comesFrom(messages: string[], fact: string, old: string): boolean {
  const own = messages.filter((message) => !holdsSecret(message)).map(withoutQuotes);
  const theirs = own.flatMap(wordsOf);
  const words = wordsOf(fact).filter(saysSomething);
  const isIn = (all: string[]) => (each: string) => all.some((one) => isSame(each, one));
  const added = words.filter((each) => !isIn([...theirs, ...wordsOf(old)])(each));
  if (!words.some(isIn(theirs)) || added.some((each) => /[\d.@/]/.test(each))) return false;
  return added.length <= words.length * ADDED_MAX;
}

export const isFromTheirWords = (fact: string, old = ''): boolean =>
  comesFrom(saidLately(), fact, old);

/** Whether only a long message tells it, which may as well be a paste. */
export const isToldAtLength = (fact: string): boolean => comesFrom(saidAtLength(), fact, '');

/** Whether the owner just wrote about what this fact is about. */
export function isSpokenOf(fact: string): boolean {
  const about = wordsOf(fact).filter((each) => !LITTLE_WORDS.has(stem(each)));
  const theirs = saidLately(2).flatMap(wordsOf);
  return about.some((each) => theirs.some((one) => isSame(each, one)));
}
