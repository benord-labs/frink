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
  return input.success ? thoughtHeadlines(input.data.text, isDone(part)) : [];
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

/** A finished row is named by the thought that opened its work, else the first among its steps. A
 * thought after its last step names the next stretch of work, so it never names this one. */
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
