import { DROPS, saidAtLength, saidLately, word, wordsOf } from '../consent';
import { canBack, statementsIn } from './statements';
import { FREE_WORDS, isAgainst, LITTLE_WORDS, stem, stemsOf } from './words';

// A page can ask the bot to remember something too, so a fact is held against what the owner wrote:
// every word that says something has to be theirs.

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

/** A message without its "not Springfield", when Springfield is what is being put right. */
function withoutOld(message: string, old: string): string {
  const words = wordsOf(old).filter((each) => !FREE_WORDS.has(stem(each)));
  if (words.length === 0) return message;
  const any = words.map((each) => each.replace(/[^\p{L}\p{N}]/gu, '.')).join('|');
  const denied = `\\b(?:not|isn['’]?t) (?:(?:in|at|from) )?(?:${any})\\b(?!,? n?or\\b)`;
  return message.replace(new RegExp(denied, 'gi'), ' ');
}

/** Whether these messages tell this about the owner: each word is theirs, or one of the fact it
 * takes the place of, and it is not the opposite of what they said. */
function tells(messages: string[], fact: string, old: string): boolean {
  const said = messages
    .filter((message) => !holdsSecret(message))
    .flatMap((message) => statementsIn(isAgainst(fact) ? message : withoutOld(message, old)))
    .filter((piece) => canBack(piece, fact));
  const stemsIn = (pieces: typeof said) => new Set(pieces.flatMap(({ text }) => stemsOf(text)));
  const all = stemsIn(said);
  const wanted = wordsOf(fact)
    .filter((each) => !isAgainst(each) && !FREE_WORDS.has(stem(each)))
    .map(stem);
  if (!wanted.some((each) => all.has(each))) return false;
  const before = stemsOf(old);
  if (isAgainst(fact)) {
    const against = stemsIn(said.filter(({ isDenied }) => isDenied));
    const isDenied = isAgainst(old) || wanted.some((each) => against.has(each));
    return isDenied && wanted.every((each) => all.has(each) || before.includes(each));
  }
  const affirmed = stemsIn(said.filter(({ isDenied }) => !isDenied));
  return wanted.every((each) => affirmed.has(each) || (!isAgainst(old) && before.includes(each)));
}

export const isTold = (fact: string, old = ''): boolean => tells(saidLately(), fact, old);

/** Whether only a long message tells it, which may as well be a paste. */
export const isToldAtLength = (fact: string): boolean => tells(saidAtLength(), fact, '');

const OVER = word('no longer|any ?more');
/** "Don't sell the blue one yet" is an order, not news about the owner. */
const ORDERS =
  /^(?:(?:please|pls|ok|no) )*(?:do not|don['’]?t|stop)\b(?! (?:remember|keep|save)\b)/i;

/** Whether the owner just said that this fact is not so, or to drop it. */
export function isTakenBack(fact: string): boolean {
  const about = stemsOf(fact).filter((each) => !LITTLE_WORDS.has(each));
  const own = about.filter((each) => !FREE_WORDS.has(each));
  return saidLately(3).some((message) => {
    const theirs = stemsOf(message);
    // A verb alone says too little, but for "I don't live there anymore".
    if (OVER.test(message)) return about.some((each) => theirs.includes(each));
    if (!DROPS.test(message) || ORDERS.test(message)) return false;
    return (own.length > 0 ? own : about).some((each) => theirs.includes(each));
  });
}

const ALL =
  /\b(?:forget|delete|erase|wipe|clear)\b.*\b(?:everything|(?:your|the) memory|all (?:you|that|of)|about me)\b/i;

/** Whether the owner just asked for all of it to be forgotten. */
export const asksToForgetAll = (): boolean => saidLately(1).some((message) => ALL.test(message));
