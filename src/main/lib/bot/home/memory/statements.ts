import { word } from '../consent';
import { isAgainst } from './words';

// People text without commas, and with other people's words in between. So a message is taken apart
// into what the owner states, denies, asks for and tells of someone else.

export type Statement = {
  text: string;
  /** It says that something is not so. */
  isDenied: boolean;
  /** It asks for something, so it states nothing. */
  isAsked: boolean;
  /** It is about someone other than the owner. */
  isOfOthers: boolean;
};

const REPORTS = 'said|says|saying|wrote|writes|texted|replied|asked|asks|messaged|reckons';
const OTHERS_WORDS = [
  /^\s*>.*$/gm,
  // Not the inches of a 6" screen, nor the apostrophe in "don't".
  /(?<![\p{L}\p{N}])["“„«][^"“”»]*(?:["“”»]|$)/gu,
  /(?<![\p{L}\p{N}])['‘].*?['’](?![\p{L}\p{N}])/gu,
  // "What do I reply to this guy: ..." has the guy's words up to the end.
  new RegExp(
    `\\b(?:${REPORTS}|say|reply|respond|answer|translate|guy|buyer|seller|customer|someone|he|she|they|him|her|them|got this)\\b[^:\\n]{0,40}:\\s[\\s\\S]*$`,
    'gi',
  ),
  /\b(?:reply|respond|answer|translate|say to)\b[^:\n]{0,40}\n[\s\S]*$/gi,
  new RegExp(
    `(?<!\\b(?:i|we|i['’]?ve) (?:(?:just|already|never) )?)\\b(?:${REPORTS})\\b[^.!?\\n]*`,
    'gi',
  ),
];

const SENTENCES = /(?<=[.!?;])\s+|\n+|\s+(?:but|though|although|however)\s+/i;
const I = "i|im|ive|we|its|it['’]s";
const CLAUSES = new RegExp(
  [
    '(?<=,)(?!\\d)\\s*',
    '(?<!\\b(?:me|i|myself))\\s+and\\s+|\\s+(?:so|because|cause|cos|cuz)\\s+',
    '(?<=\\bany ?more)\\s+(?!(?:or|and|nor)\\b)',
    // "It's Riverton not Springfield", but not "Riverton is not for me".
    "(?<!\\b(?:is|am|are|was|were|do|does|did|will|would|should|could|can|have|has|had|im|its|why|if)|['’]\\p{L}+)\\s+(?=(?:not|instead of|rather than|except)\\b)",
    // A new "I" starts afresh, but not in "I don't think I like tea" or "laptops I don't sell".
    `(?<=\\b(?:${I}|my)\\b.*)(?<!\\b(?:think|thought|say|said|know|knew|mean|believe|reckon|feel|sure|wish|doubt|that|if|what|where|when|how|why|who|which|like|than|as))\\s+(?=(?:${I}|he|she|they)\\b)`,
  ].join('|'),
  'iu',
);

/** "No it's Riverton": the no is an answer, and says nothing of Riverton. */
const ANSWERS = new RegExp(
  `^\\s*(?:no+|nope|nah|wait|hold on)(?: (?:mate|bro|man|pal))?(?:\\s*,\\s*|\\s+(?=(?:${I}|i['’]\\p{L}+|my|that|not)\\b))`,
  'iu',
);
/** It has a subject of its own, so a "don't" or a "find me" before it is over. */
const STARTS_ANEW = /^(?:i|im|ive|me|we|it|its|that|he|she|they|you|(?:my|our) \p{L}+ \p{L}+)\b/iu;
const TURNS = /^(?:just|only|now|instead|love|prefer|have|got|am)\b/i;

const PEOPLE =
  'mums?|moms?|mam|dads?|mother|father|parents?|brothers?|bro|sisters?|sis|wife|husband|hubby|partner|girlfriend|boyfriend|gf|bf|fianc[eé]e?|sons?|daughters?|kids?|child(?:ren)?|baby|nan|gran(?:dma|dad|pa|ny)?|uncle|aunt(?:ie|y)?|cousins?|nephew|niece|friends?|mates?|boss|neighbou?rs?|(?:flat|house|room)mates?|colleagues?|landlord|buyers?|sellers?|customers?|suppliers?|guy|man|woman|dogs?|cats?';
const PERSON = word(PEOPLE);
const OF_OTHERS = new RegExp(
  `^(?:(?:so|then|also|hey|actually) )*(?:(?:he|she|they)\\b|(?:(?:my|our|his|her|the|this|some|a) (?:\\p{L}+ )?)?(?:${PEOPLE})(?![\\p{L}\\p{N}]))`,
  'iu',
);

const ASKS = new RegExp(
  [
    '^(?:(?:hey|hi|yo) (?:\\p{L}+ )?)?(?:(?:ok|okay|pls|please|then|now|so|just|also|can|could|would|will|you|u|go) )*(?:',
    'find|search|look (?:for|up|at|into)|check|translate|draft|compare|open|watch|schedule',
    '|(?:get|give|show|send|buy|make|tell|book|order|write|remind|help|message|post|do) (?:me|us|him|her|them|it|this|that|a|an|the|my|some|you|i|we)',
    "|(?:what|where|who|how|why|when|which)(?:['’]?s| is| are| do| does| did| can| was| much| many)",
    '|is|are|does|can|could|would|will|any)\\b',
  ].join(''),
  'iu',
);

/** What a message states, piece by piece, without what it quotes. A question states nothing. */
export function statementsIn(message: string): Statement[] {
  const own = OTHERS_WORDS.reduce((text, others) => text.replace(others, '\n'), message);
  return own.split(SENTENCES).flatMap((sentence) => {
    const isQuestion = /\?[!?]*$/.test(sentence.trim());
    const texts = sentence.replace(ANSWERS, '').split(CLAUSES);
    const found: Statement[] = [];
    for (const [index, piece] of texts.entries()) {
      const text = piece.trim();
      // "I don't sell laptops and tablets" is a no to both.
      const before = STARTS_ANEW.test(text) ? undefined : found.at(-1);
      const denies = isAgainst(text);
      const asks = (ASKS.test(text) && !denies) || (isQuestion && index === texts.length - 1);
      found.push({
        text,
        isDenied: denies || (!!before?.isDenied && !TURNS.test(text)),
        isAsked: asks || !!before?.isAsked,
        isOfOthers: OF_OTHERS.test(text) || !!before?.isOfOthers,
      });
    }
    return found;
  });
}

const HOPES = 'wants?|wanna|needs?|wish(?:es)?|look(?:s|ing)|maybe|perhaps|hop(?:es?|ing)|planning';
const HOPED = word(`${HOPES}|would|could|might|thinking|gonna|going to|i['’]d`);
const TELLS_HOPE = word(`${HOPES}|plans?|likes?|loves?|prefers?`);
/** A fact that names nobody, such as "Sells phones", is about the owner. */
const OF_OWNER = /^(?:\p{L}+s|\p{L}+n['’]t|can|never|got)\b/iu;

/** Whether a piece can back a fact: it is about the same person, and is no mere wish. */
export function canBack({ text, isAsked, isOfOthers }: Statement, fact: string): boolean {
  if (isAsked || (HOPED.test(text) && !TELLS_HOPE.test(fact) && !isAgainst(fact))) return false;
  return !isOfOthers || PERSON.test(fact) || !OF_OWNER.test(fact);
}
