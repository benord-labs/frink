import { NO, wordsOf } from '../consent';
import { FREE_WORDS, isAgainst, LITTLE_WORDS, stem, stemsOf } from './words';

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

/** There is one of each: a home, a job, a name. */
const ONE_OF = new Set(stemsOf('lives works called named'));
const leadOf = (text: string): string => {
  const said = ideas(text);
  return said.slice(0, said.findIndex((each) => ONE_OF.has(each)) + 1).join(' ');
};
const withoutNumbers = (text: string): string => text.toLowerCase().replace(/\d+/g, '');

/** Whether one fact can be the other put right: they have more in common than a "likes". */
export function canCorrect(fact: string, old: string): boolean {
  const theirs = new Set(stemsOf(old).filter((each) => !FREE_WORDS.has(each)));
  if (stemsOf(fact).some((each) => theirs.has(each))) return true;
  if (withoutNumbers(fact) === withoutNumbers(old)) return true;
  return leadOf(fact) !== '' && leadOf(fact) === leadOf(old);
}
