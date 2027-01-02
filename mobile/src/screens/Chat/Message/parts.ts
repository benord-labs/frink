import { findFinalTextIndex } from '@frink/shared/lib/assistant-parts/final-text';
import { HIDDEN_STEPS, stepWords } from '@frink/shared/lib/work-log/step-words';
import { summarizeWorkRun } from '@frink/shared/lib/work-log/summarize-work-run';
import { isSubagentTaskPart, NARRATION_PART_TYPES } from '@frink/shared/subagent-parts';
import type {
  MobileActivity,
  MobileMessage,
  MobileMessagePart,
  MobileTextRun,
} from '@frink/shared/types/remote/mobile';
import type {
  MobileAgent,
  MobileAnswered,
  MobileAttachmentPart,
  MobileToolPart,
} from '@frink/shared/types/remote/mobile-agent';

export type Tool = MobileToolPart;
export type Attachment = MobileAttachmentPart;
const partType = ({ name }: Tool) => `tool-${name}`;
type Prose = { type: 'text'; text: string; runs?: MobileTextRun[] };
type ToolGroup = { type: 'tools'; tools: Tool[] };
/** What stands on its own in a reply, whether or not the work around it is folded away. */
type Kept =
  | { type: 'agent'; agent: MobileAgent }
  | { type: 'answered'; answered: MobileAnswered }
  | { type: 'steer'; text: string; runs?: MobileTextRun[] }
  | { type: 'pictures'; items: Attachment[] }
  | Extract<MobileMessagePart, { type: 'plan' }>;
/** The remarks and steps before a finished reply's answer. */
export type Work = { type: 'work'; groups: Group[] };
export type Group = Prose | ToolGroup | Kept | Work;

/** A picture Frink shows stands where it came up. What the user attached stays above their words. */
const standsInText = (
  message: MobileMessage,
  part: MobileMessagePart,
): part is Attachment & { picture: string } =>
  message.role !== 'user' && part.type === 'attachment' && !!part.picture;

function toolGroup(tool: Tool): Group | null {
  if (tool.agent) return { type: 'agent', agent: tool.agent };
  if (tool.answered) return { type: 'answered', answered: tool.answered };
  return HIDDEN_STEPS.has(tool.name) ? null : { type: 'tools', tools: [tool] };
}

function groupOf(message: MobileMessage, part: MobileMessagePart): Group | null {
  if (part.type === 'tool') return toolGroup(part);
  if (standsInText(message, part)) return { type: 'pictures', items: [part] };
  if (part.type === 'plan') return part;
  // A newer computer may send a kind of part this app does not know.
  if (part.type !== 'text' && part.type !== 'steer') return null;
  return part.text.trim() ? { type: part.type, text: part.text, runs: part.runs } : null;
}

/** Adds steps to the steps before them, and pictures to pictures; false for anything else. */
function joined(last: Group | undefined, next: Group): boolean {
  if (last?.type === 'tools' && next.type === 'tools') last.tools.push(...next.tools);
  else if (last?.type === 'pictures' && next.type === 'pictures') last.items.push(...next.items);
  else return false;
  return true;
}

function joinGroups(groups: Group[]): Group[] {
  const list: Group[] = [];
  for (const group of groups) if (!joined(list.at(-1), group)) list.push(group);
  return list;
}

const partsOf = ({ parts, text }: MobileMessage): MobileMessagePart[] =>
  parts?.length ? parts : [{ type: 'text', text }];

/** The part a reply's answer starts at: its last words, when they come after its last step. -1 while
 * it has none. */
export function answerStart(message: MobileMessage): number {
  return findFinalTextIndex(
    partsOf(message).map((part) => {
      if (part.type === 'text') return { type: 'text', text: part.text };
      // On the computer a steer, a plan and the drawing of a picture are steps too.
      const isStep = part.type !== 'attachment' || part.picture?.startsWith('drawn:');
      return { type: isStep ? 'tool-step' : part.type };
    }),
  );
}

/** Where the answer starts now, -1 while the reply is written. It never moves back: when background
 * work wakes a finished reply up again, what was folded stays folded. */
export const nextAnswerStart = (
  furthest: number,
  message: MobileMessage,
  activity: MobileActivity,
): number => Math.max(furthest, activity === 'running' ? -1 : answerStart(message));

/** A subagent that works on after its reply ended stays in sight until it is done. */
const isAtWork = (tool: Tool) =>
  tool.state === 'running' && isSubagentTaskPart({ type: partType(tool) });

const isWork = (group: Group) =>
  group.type === 'text' || (group.type === 'tools' && !group.tools.some(isAtWork));

/** A message's body in reading order: prose, runs of tool steps (merged), and what stands on its
 * own. From `answerAt` on it is the answer: the remarks and steps before that become one group, with
 * what stays in sight after it. */
export function contentGroups(message: MobileMessage, answerAt = 0): Group[] {
  const groups = (parts: MobileMessagePart[]) =>
    parts.flatMap((part) => groupOf(message, part) ?? []);
  const parts = partsOf(message);
  const start = Math.max(answerAt, 0);
  const before = groups(parts.slice(0, start));
  const work = joinGroups(before.filter(isWork));
  return [
    ...(work.length ? [{ type: 'work' as const, groups: work }] : []),
    ...joinGroups(before.filter((group) => !isWork(group))),
    ...joinGroups(groups(parts.slice(start))),
  ];
}

export function attachmentsOf(message: MobileMessage): Attachment[] {
  return (message.parts ?? []).filter(
    (part): part is Attachment => part.type === 'attachment' && !standsInText(message, part),
  );
}

/** The last `count` pictures of a transcript, which are fetched without being asked for. */
export function newestPictures(messages: MobileMessage[], count: number): Set<string> {
  const all = messages.flatMap(({ parts = [] }) =>
    parts.flatMap((part) => (part.type === 'attachment' && part.picture ? [part.picture] : [])),
  );
  return new Set(all.slice(-count));
}

/** What a Copy action copies: the prose and plans, never tool names or steers. */
export function copyText(groups: Group[]): string {
  return groups
    .flatMap((group) => {
      if (group.type === 'work') return copyText(group.groups) || [];
      return group.type === 'text' || group.type === 'plan' ? group.text : [];
    })
    .join('\n\n');
}

/** The steps of a run that did something: thinking is no work, and counts for nothing. */
export const realSteps = (tools: Tool[]) =>
  tools.filter((tool) => !NARRATION_PART_TYPES.has(partType(tool)));

/** What a run that is still going does: its newest unfinished step, else its newest one. */
export function liveStepWords(
  tools: Tool[],
  words: (name: string, isOver: boolean) => string = stepWords,
): string {
  const steps = realSteps(tools);
  const step = steps.findLast(({ state }) => state === 'running') ?? steps.at(-1);
  return step ? words(step.name, step.state !== 'running') : 'Thinking';
}

/** One quiet line for a run of steps: what it does while it goes on, then what it did, naming
 * failures and a stop so they are never hidden in the closed line. */
export function toolRunSummary(
  tools: Tool[],
  isLive = false,
): { label: string; state: 'running' | 'failed' | 'stopped' | 'done' } {
  if (isLive || tools.some(({ state }) => state === 'running'))
    return { label: liveStepWords(tools), state: 'running' };
  const label = summarizeWorkRun(tools.map((tool) => ({ type: partType(tool) })));
  const failed = tools.filter(({ state }) => state === 'failed').length;
  if (failed) return { label: `${label} · ${failed} failed`, state: 'failed' };
  if (tools.some(({ state }) => state === 'interrupted'))
    return { label: `${label} · Stopped`, state: 'stopped' };
  return { label, state: 'done' };
}

/** How a step ended, where its own words do not say. */
export const STEP_ENDS: Partial<Record<Tool['state'], string>> = {
  failed: 'Failed',
  interrupted: 'Stopped',
  unknown: 'Status unavailable',
};

/** Which group of a reply Copy sits under: its last prose or plan, not the steps after it. None (-1)
 * while there is more to come. */
export function copyPlace(groups: Group[], activity: MobileActivity): number {
  if (activity === 'running') return -1;
  return groups.findLastIndex(({ type }) => type === 'text' || type === 'plan');
}
