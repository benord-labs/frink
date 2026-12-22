import type { BriefRow } from '../../types/brief';

type NamedRow = Pick<BriefRow, 'chat' | 'title' | 'asked' | 'options'>;

/** Lowercase words, with a plural counted as its singular. */
export function wordsOf(text: string): string[] {
  const words = text
    .toLowerCase()
    .replaceAll('’', "'")
    .match(/[\p{L}\p{N}]+(?:'\p{L}+)*/gu);
  return (words ?? []).map((word) => word.replace(/s$/, ''));
}

const wordSet = (text: string) => new Set(wordsOf(text));

/** Words that join or point, so leaving one out of an answer changes nothing. */
export const LINKING = wordSet('a an and also as at chat for i in is of on one please the then to');
/** Leaving one of these out turns an answer around. */
export const REFUSING = wordSet("cancel don't never no nope not stop without");
/** Everyday words that do not say which chat is meant. */
const EVERYDAY = wordSet(
  `about after again all any are ask be before both but by can could do does done first from get
  give go good had has have how if it just later let let's look make me more my need next now ok
  okay or other our out over ready run same say see should skip so some start still sure take tell
  that them there they thing this today tomorrow two up us use want was we what when which who will
  with work would yeah yep yes yet you your`,
);

export const rowWords = ({ chat, title, asked, options }: NamedRow): Set<string> =>
  wordSet([chat, title, asked ?? '', ...options].join(' '));

const isNaming = (word: string) =>
  !LINKING.has(word) && !REFUSING.has(word) && !EVERYDAY.has(word) && !/^\d*$/.test(word);

/** Whether the text has a telling word of this row that none of the others share. */
export function namesRow(text: string, row: NamedRow, others: NamedRow[]): boolean {
  const own = rowWords(row);
  const shared = others.map(rowWords);
  return wordsOf(text).some(
    (word) => isNaming(word) && own.has(word) && !shared.some((words) => words.has(word)),
  );
}

const JOINS_ANSWERS =
  /\b(?:both|all of them|the others|the rest)\b|\b(?:and|then|but|also),? (?:yes|no|ok|okay|skip|approve)\b/i;

/** Whether typed words may be for more than the open row. When false they go to it as typed. */
export function mayAnswerSeveral(text: string, open: NamedRow, others: NamedRow[]): boolean {
  if (others.length === 0 || open.options.includes(text)) return false;
  return JOINS_ANSWERS.test(text) || others.some((row) => namesRow(text, row, [open]));
}
