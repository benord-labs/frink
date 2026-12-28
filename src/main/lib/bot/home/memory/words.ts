import { NO, word, wordsOf } from '../consent';

/** One form for "sell", "sells" and "selling". Numbers stay as they are. */
export const stem = (text: string): string =>
  /\d/.test(text)
    ? text
    : text
        .replace(/['’]s$/, '')
        .replace(/ies$/, 'y')
        .replace(/(?<=...)(?:ing|ed|es|e|s)$/, '')
        .replace(/(?<=..)y$/, 'i')
        .replace(/(\p{L})\1$/u, '$1');

export const stemsOf = (text: string): string[] => wordsOf(text).map(stem);

const LITTLE =
  'a an and are as at be been by for from had has have he her him his i in is it its me my of on or our owner she so than that the their them they this to us was we were with you your';
/** Words that turn "I'm in Springfield" into a fact without adding to it. */
const TELLING =
  'about based called currently goes got likes lives loves makes named needs now own owns prefers runs sells uses usually wants works';
export const LITTLE_WORDS = new Set(stemsOf(LITTLE));
export const FREE_WORDS = new Set([...LITTLE_WORDS, ...stemsOf(TELLING)]);

const AGAINST = word(
  [
    "\\p{L}+n['’]t|(?:did|has|have|are|was|were|would|could)nt|cannot|hates?|hated|dislikes?|avoids|doubt|neither|nor",
    'stop(?:s|ped)? \\p{L}+ing|stopped|quit|gave up|used to|instead of|rather than|except',
    'too (?!(?:i|im|we|mate|now|in|at|on|with|from|for|btw|lol)\\b)\\p{L}+|(?:sick|tired) of',
  ].join('|'),
);
/** "I stop at 5" and "I wait tables" deny nothing. */
const JUST_DOES =
  /\b(?:i|we|he|she|they|usually|always|normally) (?:stop|wait)\b(?! \p{L}+ing\b)|\bstop(?= at \d)/giu;

/** Whether a text says that something is not so, or not liked. */
export const isAgainst = (text: string): boolean =>
  NO.test(text.replace(JUST_DOES, '')) || AGAINST.test(text);
