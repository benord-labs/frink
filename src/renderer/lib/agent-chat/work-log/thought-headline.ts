/** A thought's intent phrases in the agent's own words: bold section headings ("**Adding bonus
 * buy**") or an "I'm checking …" opener, each counted only once its clause has arrived. */

const BOLD_LINE = /^\s*\*\*([^*\n]+?)\*\*\s*$/;
const OPENER =
  /^\s*(?:(?:now|next|so|first|okay|ok),?\s+)?i(?:'|’| a)m\s+(?:now\s+|also\s+|still\s+|just\s+)?([a-z]+ing)\b/i;
// A stop counts once the space after it arrives, so "v1." streaming into "v1.5" never cuts early.
const CLAUSE_END = /[.!?;:](?=\s)|,\s|\s[—–]\s|\n|\s(?:because|since|so|then)\s/;
/** Words that report an observation rather than name what the agent is doing; the -thing words
 * fit the -ing shape without being verbs ("I'm nothing like …"). */
const NOT_INTENT = new Set([
  'nothing',
  'something',
  'anything',
  'everything',
  'going',
  'noting',
  'noticing',
  'realising',
  'realizing',
  'wondering',
  'guessing',
  'seeing',
  'assuming',
  'thinking',
]);
/** Only the opening is read, so a long thought costs the same as a short one. */
const OPENING_CHARS = 300;

/** Bold heading lines; while the thought streams, its last line may still be growing. */
function boldHeadlines(text: string, isComplete: boolean): string[] {
  if (!text.includes('**')) return [];
  const lines = text.split('\n');
  if (!isComplete) lines.pop();
  return lines.flatMap((line) => BOLD_LINE.exec(line)?.[1]?.trim() || []);
}

/** "I'm checking the date tests, then …" reads as "Checking the date tests". */
function openerHeadline(text: string, isComplete: boolean): string | undefined {
  const opening = text.slice(0, OPENING_CHARS);
  const match = OPENER.exec(opening);
  if (!match || NOT_INTENT.has(match[1].toLowerCase())) return undefined;
  const clause = opening.slice(match.index + match[0].length - match[1].length);
  const end = CLAUSE_END.exec(clause);
  // With no stop inside the opening, only a whole short thought is a clause; never cut mid-word.
  if (!end && !(isComplete && text.length <= OPENING_CHARS)) return undefined;
  const words = (end ? clause.slice(0, end.index) : clause)
    .replace(/[`*]/g, '')
    .trim()
    .replace(/[.!?;:]+$/, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Headlines in the order the thought gives them; empty when it names no intent. */
export function thoughtHeadlines(text: string, isComplete: boolean): string[] {
  const bold = boldHeadlines(text, isComplete);
  if (bold.length > 0) return bold;
  const opener = openerHeadline(text, isComplete);
  return opener ? [opener] : [];
}
