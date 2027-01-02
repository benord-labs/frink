/** What a reply asks of the person: the ask in the agent's own words, and answers it offers. */
export type Ask = {
  title: string;
  /** The words right before the ask, which often say what its "they" or "the old ones" are. */
  before?: string;
  /** The rest of its paragraph, which often says what a yes costs. */
  after?: string;
  why: string | null;
  options: string[];
};

/** The end of a reply: older prose may ask things the turn then settled itself. */
const TAIL_CHARS = 1_500;
const TAIL_BLOCKS = 3;
const TITLE_CHARS = 200;
export const DETAIL_CHARS = 140;

const OFFER =
  /\b(?:want me to|(?:should|shall|may|can) I|do you want|would you like|would you rather|are you (?:ok|okay|happy)|(?:ok|okay|happy) (?:for me )?to)\b.*\?$/i;
const YES_OR_NO =
  /\b(?:want me to|(?:should|shall|may|can) I|do you want|would you like me to|(?:ok|okay|happy) (?:for me )?to)\b/i;
const OPEN_ENDED = /\bor\b|^(?:what|which|how|when|where|who|why)\b/i;
/** A request to answer that opens its sentence, so "if it breaks, tell me" is not one. */
const REQUEST =
  /^(?:reply|confirm|approve|pick|choose|decide|say|tell me|let me know)\b(?! (?:and|so)\b)(?!.*\b(?:any (?:other |more )?questions?|anything else|if (?:it|that|this|something|anything|you['’]d (?:rather|prefer)|you (?:see|hit|spot|need|run into)))\b)/i;
/** `Say "go" and I'll start.`, anywhere in a sentence that sets no condition. */
const PASSWORD =
  /^(?!(?:if|when|once|after)\b).*\b(?:say|reply|tell me) ["“][^"”]{1,40}["”] and I\b/i;
const WAITING = /\b(?:waiting (?:on|for) you|(?:need|needed) from you|decisions? for you)\b/i;
const NOTHING =
  /\b(?:nothing|no (?:action|input|decisions?|reply|answer)|(?:do not|don['’]t|didn['’]t) need|not waiting|isn['’]t waiting)\b/i;
const LABEL = /^(?:next(?: steps?)?|decisions? for you|questions?(?: for you)?|your call)\s*:\s*/i;
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+/;

/** Drops code and quotes, which show words rather than ask them. */
function prose(reply: string): string {
  return reply
    .replace(/```[\s\S]*?(?:```|$)/g, '')
    .slice(-TAIL_CHARS)
    .replace(/^\s*(?:>|\||#).*$/gm, '');
}

/** Plain words from one line of markdown. */
export function plainLine(line: string): string {
  return line
    .replace(LIST_ITEM, '')
    .replace(/^#+\s*/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\W|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The first thing a reply says, as one plain line. */
export function openingLine(text: string): string {
  const opening = text.split('\n').map(plainLine).find(Boolean);
  return clip(opening ?? 'Finished', DETAIL_CHARS);
}

function sentencesIn(block: string): string[] {
  return block
    .split('\n')
    .flatMap((line) => plainLine(line).split(/(?<=[.!?])\s+(?=\S)/))
    .filter(Boolean);
}

/** A list often reports what someone else asked, so only running text can request an answer. */
function requestIn(block: string): string | undefined {
  const text = block.split('\n').filter((line) => !LIST_ITEM.test(line));
  return sentencesIn(text.join('\n')).find((sentence) => {
    const words = sentence.replace(LABEL, '');
    return !NOTHING.test(sentence) && (REQUEST.test(words) || PASSWORD.test(words));
  });
}

type Around = Pick<Ask, 'before' | 'after'>;

/** What was said right before a sentence (at the end of the paragraph above when it opens its own)
 * and after it. Another question or a heading like "Two things:" explains nothing. */
function around(blocks: string[], index: number, sentence: string): Around {
  const said = (block: string) => sentencesIn(block).filter((line) => !line.endsWith(':'));
  const own = said(blocks[index] ?? '');
  const at = own.indexOf(sentence);
  const above = (blocks[index - 1] ?? '').trimEnd().split('\n');
  const items = LIST_ITEM.test(above.at(-1) ?? '') ? above.filter((l) => LIST_ITEM.test(l)) : [];
  const before = own[at - 1] ?? (items.map(plainLine).join('; ') || said(above.join('\n')).at(-1));
  const after = at === -1 ? [] : own.slice(at + 1);
  return {
    ...(before && !before.endsWith('?') && { before: clip(before, TITLE_CHARS) }),
    ...(after.length > 0 &&
      !after.some((line) => line.endsWith('?')) && { after: clip(after.join(' '), TITLE_CHARS) }),
  };
}

function titled(sentence: string): string {
  const words = sentence.replace(LABEL, '');
  return clip(words.charAt(0).toUpperCase() + words.slice(1), TITLE_CHARS);
}

function offeredAnswers(sentence: string): string[] {
  if (/\b(?:reply|say|tell me)\b/i.test(sentence)) {
    const quoted = [...sentence.matchAll(/["“]([^"”]{1,40})["”]/g)].map((match) => match[1]);
    if (quoted.length > 0) return quoted.slice(0, 3);
  }
  return YES_OR_NO.test(sentence) && !OPEN_ENDED.test(sentence) ? ['Yes', 'No'] : [];
}

/** "Still waiting on you:" and the list under it. */
function waitingAsk(blocks: string[], index: number, sentence: string): Ask {
  const below = `${blocks[index]}\n${blocks[index + 1] ?? ''}`.split('\n');
  const header = below.findIndex((line) => WAITING.test(line));
  const items = below.slice(header + 1).filter((line) => LIST_ITEM.test(line));
  const [first, ...rest] = items.map(plainLine);
  if (!sentence.endsWith(':') || !first)
    return { title: titled(sentence), why: null, options: offeredAnswers(sentence) };
  const why = rest.length > 0 ? clip(`Also: ${rest.join(' ')}`, TITLE_CHARS) : null;
  return { title: titled(first), why, options: [] };
}

function questionAsk(sentences: string[], context: (sentence: string) => Around): Ask | null {
  // One with words after its question still asks only when it speaks to the reader.
  const closing = sentences.at(-1)?.endsWith('?') ?? false;
  const questions = sentences.filter((line) => line.endsWith('?') && (closing || OFFER.test(line)));
  const first = questions.find((line) => OFFER.test(line)) ?? questions[0];
  if (!first) return null;
  const more = questions.length - 1;
  return {
    title: titled(first),
    ...context(first),
    why: more > 0 ? `And ${more} more question${more > 1 ? 's' : ''}` : null,
    options: more > 0 ? [] : offeredAnswers(first),
  };
}

/** What a finished reply still asks of the person, or null. Reads only its last few paragraphs and
 * prefers missing an ask to inventing one. */
export function findAsk(reply: string): Ask | null {
  const blocks = prose(reply)
    .split(/\n\s*\n/)
    .filter((block) => block.trim());
  const from = Math.max(0, blocks.length - TAIL_BLOCKS);
  for (let index = blocks.length - 1; index >= from; index--) {
    const sentences = sentencesIn(blocks[index] ?? '');
    const last = index === blocks.length - 1;
    const context = (sentence: string) => around(blocks, index, sentence);
    const question = questionAsk(last ? sentences : [...sentences, ''], context);
    if (question) return question;
    const request = requestIn(blocks[index] ?? '');
    if (request)
      return {
        title: titled(request),
        ...context(request),
        why: null,
        options: offeredAnswers(request),
      };
    const waiting = sentences.find((line) => WAITING.test(line) && !NOTHING.test(line));
    if (waiting) return waitingAsk(blocks, index, waiting);
  }
  return null;
}
