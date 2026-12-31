import { NO, wordsOf } from '../consent';
import { isAgainst, LITTLE_WORDS, stem, stemsOf } from './words';

const EMPTY = new Set(stemsOf('a an the am are be is i me my our we owner do does did'));
const TASTE = /^(?:dislikes?|hates?|loves?|prefers?)$/i;

/** What a fact says, in order: who comes first, so "Mum lives here" is not "Lives here". */
const ideas = (text: string): string[] =>
  wordsOf(text)
    .filter((each) => !NO.test(each) && !EMPTY.has(stem(each)))
    .map((each) => stem(each.replace(TASTE, 'likes').replace(/^based$/, 'lives')));

const JOINS = new Set(stemsOf('called named near since every but who which'));

/** Whether one only says more: "Sells phones in Springfield" does, "Sells phone cases" does not. */
function addsTo(longer: string[], shorter: string[]): boolean {
  const next = longer[shorter.length];
  if (next === undefined || shorter.length === 0) return false;
  const isJoined = LITTLE_WORDS.has(next) || JOINS.has(next);
  return isJoined && shorter.every((each, at) => each === longer[at]);
}

/** What a fact is to one that is kept already: about something else, no news, or its successor,
 * which only adds to it or says the opposite. */
export function compare(fact: string, kept: string): 'apart' | 'known' | 'newer' {
  const [own, theirs] = [ideas(fact), ideas(kept)];
  const isOpposite = isAgainst(fact) !== isAgainst(kept);
  if (own.join(' ') === theirs.join(' ')) return isOpposite ? 'newer' : 'known';
  if (isOpposite) return 'apart';
  if (addsTo(own, theirs)) return 'newer';
  return addsTo(theirs, own) ? 'known' : 'apart';
}
