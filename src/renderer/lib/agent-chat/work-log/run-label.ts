import { z } from 'zod';
import { TERMINAL_TOOL_PART_STATES } from '../../../../shared/types/assistant-message';
import { NARRATION_PART_TYPES } from '../../../../shared/subagent-parts';
import type { WorkLogSegment } from './segment-work-log';
import { thoughtHeadlines } from './thought-headline';

/** Only the fields a run's label reads. */
type LabelPart = { type: string; state?: string; input?: unknown };

const ThoughtInput = z.object({ text: z.string() });

const isThought = (part: LabelPart) => part.type === 'tool-Thinking';
const isStep = (part: LabelPart) => !NARRATION_PART_TYPES.has(part.type);
const isDone = (part: LabelPart) => TERMINAL_TOOL_PART_STATES.has(part.state ?? '');

function headlinesOf(part: LabelPart): string[] {
  if (!isThought(part)) return [];
  const input = ThoughtInput.safeParse(part.input);
  return input.success
    ? thoughtHeadlines(input.data.text, isDone(part)).flatMap(
        (headline) => briefPhrase(headline) ?? [],
      )
    : [];
}

/** The newest step still under way, else the newest one; a step whose input is still streaming has
 * nothing to name yet. */
function newestStepLabel<P extends LabelPart>(parts: readonly P[], stepLabel: (part: P) => string) {
  const steps = parts.filter((part) => isStep(part) && part.state !== 'input-streaming');
  const step = [...steps].reverse().find((part) => !isDone(part)) ?? steps.at(-1);
  return step && stepLabel(step);
}

/** A live row's label. The newest settled headline holds through the steps after it; a finished
 * thought without one hands over to its steps; a thought still streaming keeps what came before. */
export function liveRunLabel<P extends LabelPart>(
  parts: readonly P[],
  stepLabel: (part: P) => string,
): string | undefined {
  let stepsFrom = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const headline = headlinesOf(parts[i]).at(-1);
    if (headline) return headline;
    if (isThought(parts[i]) && isDone(parts[i])) {
      stepsFrom = i + 1;
      break;
    }
  }
  const thinking = parts.some((part) => isThought(part) && !isDone(part));
  return (
    newestStepLabel(parts.slice(stepsFrom), stepLabel) ??
    newestStepLabel(parts, stepLabel) ??
    (thinking ? 'Thinking' : undefined)
  );
}

/** A finished row is named by the thought that opened its work, else the first among its steps, else
 * its first described command. A thought after its last step names the next stretch of work. */
export function finishedRunLabel(parts: readonly LabelPart[]): string | undefined {
  const first = parts.findIndex(isStep);
  if (first === -1) return undefined;
  let last = parts.length - 1;
  while (!isStep(parts[last])) last--;
  for (let i = first - 1; i >= 0; i--) {
    const headline = headlinesOf(parts[i]).at(-1);
    if (headline) return headline;
  }
  for (let i = first + 1; i < last; i++) {
    const headline = headlinesOf(parts[i])[0];
    if (headline) return headline;
  }
  for (const part of parts) {
    const described = briefPhrase(commandDescription(part));
    // A command cut off part way must not read as one that finished.
    if (described) return isDone(part) ? asDone(described) : described;
  }
  return undefined;
}

/** Each run's lead-in: the thoughts that closed the run before it, which sit above the narration
 * and name the work that follows. */
export function runLeadIns<P extends LabelPart>(segments: readonly WorkLogSegment<P>[]): P[][] {
  let previous: P[] = [];
  return segments.map((segment) => {
    if (segment.kind !== 'run') return [];
    const leadIn = previous;
    const parts = segment.entries.map(({ part }) => part);
    let start = parts.length;
    while (start > 0 && isThought(parts[start - 1])) start--;
    previous = parts.slice(start);
    return leadIn;
  });
}

const DOUBLED = new Set(
  'commit debug format get grep log pin put rerun reset run set ship skip split stop submit swap tag trim wrap zip'.split(
    ' ',
  ),
);
/** The opening verbs of the step descriptions agents write most often. */
const COMMON_VERBS = new Set([
  ...DOUBLED,
  ...'add apply archive build check compare compute confirm copy count create deploy diff edit extract fetch find fix generate inspect install list locate look make measure merge move open prepare print probe pull push read rebuild record remove replace resolve restart review rewrite save search show start sync test update verify wait watch write'.split(
    ' ',
  ),
]);

/** About the length of the other agent apps' folded rows (15–45 characters). */
const PHRASE_BUDGET = 44;
/** A phrase with no clean cut inside the budget may stay whole up to about ten words. */
const PHRASE_CEILING = 52;
// A second action ("…, record the flow", "… and verify main") ends a phrase once two words precede it.
const PHRASE_END = new RegExp(
  `[.!?;:](?=\\s)|\\s[—–-]\\s|\\s\\(|\\n|\\s(?:because|since|so|then)\\s|(?<=\\s\\S+)(?:,|\\sand)\\s(?=(?:${[...COMMON_VERBS].join('|')})\\b)`,
  'i',
);
const TAIL =
  'and|or|but|for|to|in|on|at|from|with|without|after|before|via|through|by|against|across|into|around|about|over|under|between|within|when|where|while|whether|which|that|if|as|than|plus|including|using|per|until|once';
/** Where an over-budget phrase may be cut: at a comma, or before a word that opens a tail. */
const CUT = new RegExp(`,(?=\\s)|\\s(?=(?:${TAIL})\\s)`, 'gi');
/** Words a cut may not end on, since each needs more after it. */
const DANGLING = new RegExp(
  `\\s(?:${TAIL}|the|a|an|of|its|their|his|her|my|our|your|this|these|idea|fact|notion|rather|how|what|why|is|are|was|were|be|has|have|had|will|would|can|could|should|must|does|did)$`,
  'i',
);
/** A cut one to three words into a "whether …" clause drops the verb that gives it sense. */
const OPEN_COMPLEMENT = /\s(?:whether|what|how|why|if|that)(?:\s\S+){1,3}$/i;
const FILLER = /\s(?:actually|currently|really|just|basically|simply)(?=\s)/gi;
const TRAILING =
  /\s+(?:first|now|next|again|too|also|here|still|already|directly|anyway|instead|together|yet|right now|as well|for now)$/i;

function tidy(text: string): string {
  return text
    .replace(/[.!?;:,]+$/, '')
    .replace(TRAILING, '')
    .trim();
}

/** At least two words, with no quote left open. */
function isWhole(text: string): boolean {
  return text.includes(' ') && (text.match(/["“”]/g)?.length ?? 0) % 2 === 0;
}

function isCleanCut(text: string): boolean {
  return (
    isWhole(text) &&
    text.split(' ').length >= 3 &&
    !DANGLING.test(text) &&
    !OPEN_COMPLEMENT.test(text)
  );
}

/** The agent's own phrase cut to its first clause, then to the budget at a phrase boundary, never
 * mid-word; undefined when no clean cut fits, so the row names its work another way. */
export function briefPhrase(text: string): string | undefined {
  const flat = text.replace(/[`*]/g, '').replace(FILLER, '').trim();
  const clause = tidy(flat.slice(0, PHRASE_END.exec(flat)?.index));
  if (!isWhole(clause)) return undefined;
  if (clause.length <= PHRASE_BUDGET) return clause;
  const cuts = [...clause.matchAll(CUT)]
    .map((cut) => tidy(clause.slice(0, cut.index)))
    .filter(isCleanCut);
  return (
    cuts.filter((cut) => cut.length <= PHRASE_BUDGET).at(-1) ??
    [...cuts, clause].find((cut) => cut.length <= PHRASE_CEILING)
  );
}

const IRREGULAR_PAST = new Map(
  Object.entries({
    build: 'built',
    find: 'found',
    get: 'got',
    make: 'made',
    put: 'put',
    read: 'read',
    rebuild: 'rebuilt',
    rerun: 'reran',
    reset: 'reset',
    rewrite: 'rewrote',
    run: 'ran',
    set: 'set',
    split: 'split',
    write: 'wrote',
  }),
);

const CommandInput = z.object({ description: z.string() });

/** The agent's own one-line account of a command, when it wrote one. */
export function commandDescription(part: LabelPart): string {
  if (part.type !== 'tool-Bash') return '';
  return CommandInput.safeParse(part.input).data?.description.trim() ?? '';
}

/** Swaps a description's common opening verb for another form of it; any other opening stays. */
function inflect(description: string, form: (verb: string) => string): string {
  const [first = '', ...rest] = description.split(' ');
  const verb = first.toLowerCase();
  if (!COMMON_VERBS.has(verb)) return description;
  const word = form(verb);
  return [`${word.charAt(0).toUpperCase()}${word.slice(1)}`, ...rest].join(' ');
}

function ongoingForm(verb: string): string {
  if (DOUBLED.has(verb)) return `${verb}${verb.slice(-1)}ing`;
  if (verb.endsWith('e') && !verb.endsWith('ee')) return `${verb.slice(0, -1)}ing`;
  return `${verb}ing`;
}

function pastForm(verb: string): string {
  const irregular = IRREGULAR_PAST.get(verb);
  if (irregular) return irregular;
  if (DOUBLED.has(verb)) return `${verb}${verb.slice(-1)}ed`;
  if (verb.endsWith('e')) return `${verb}d`;
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ied`;
  return `${verb}ed`;
}

/** "Run the date tests" reads as an order on a status line; a common opening verb becomes "Running". */
export function asOngoing(description: string): string {
  return inflect(description, ongoingForm);
}

/** A finished step's description in the past tense: "Run the date tests" becomes "Ran the date tests". */
export function asDone(description: string): string {
  return inflect(description, pastForm);
}
