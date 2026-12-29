import type {
  MobileMessage,
  MobileMessagePart,
  MobileTextRun,
} from '@frink/shared/types/remote/mobile';
import type { MobileAgent } from '@frink/shared/types/remote/mobile-agent';

export type Tool = Extract<MobileMessagePart, { type: 'tool' }>;
export type Attachment = Extract<MobileMessagePart, { type: 'attachment' }>;
export type Group =
  | { type: 'text'; text: string; runs?: MobileTextRun[] }
  | { type: 'tools'; tools: Tool[] }
  | { type: 'agent'; agent: MobileAgent }
  | { type: 'steer'; text: string; runs?: MobileTextRun[] }
  | { type: 'pictures'; items: Attachment[] }
  | Extract<MobileMessagePart, { type: 'plan' }>;

/** A picture Frink shows stands where it came up. What the user attached stays above their words. */
const standsInText = (
  message: MobileMessage,
  part: MobileMessagePart,
): part is Attachment & { picture: string } =>
  message.role !== 'user' && part.type === 'attachment' && !!part.picture;

function groupOf(message: MobileMessage, part: MobileMessagePart): Group | null {
  if (part.type === 'tool')
    return part.agent ? { type: 'agent', agent: part.agent } : { type: 'tools', tools: [part] };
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

/** A message's body in reading order: prose, runs of tool steps (merged), sub-agents, steered notes,
 * plans. */
export function contentGroups(message: MobileMessage): Group[] {
  const parts: MobileMessagePart[] = message.parts?.length
    ? message.parts
    : [{ type: 'text', text: message.text }];
  const groups: Group[] = [];
  for (const part of parts) {
    const group = groupOf(message, part);
    if (group && !joined(groups.at(-1), group)) groups.push(group);
  }
  return groups;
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
    .flatMap((group) => (group.type === 'text' || group.type === 'plan' ? [group.text] : []))
    .join('\n\n');
}

// Plain words for the tools a reader meets most; anything else keeps the name it was given.
const TOOL_LABELS: Record<string, string> = {
  Bash: 'Running a command',
  Read: 'Reading a file',
  Edit: 'Editing files',
  Write: 'Editing files',
  MultiEdit: 'Editing files',
  Grep: 'Searching the code',
  Glob: 'Searching the code',
  WebFetch: 'Looking online',
  WebSearch: 'Looking online',
  TodoWrite: 'Updating the plan',
};

/** What a tool step is doing, for someone who has never seen a tool name. */
export function toolLabel(name: string): string {
  // Connected tools are `mcp__<server>__<tool>`; claude.ai connectors prefix the server name.
  const server = /^mcp__(.+?)__/.exec(name)?.[1];
  if (server) return `Using ${server.replace(/^claude_ai_/, '').replace(/_/g, ' ')}`;
  return TOOL_LABELS[name] ?? name;
}

const ENDED = new Map<string, string>([
  ['done', 'finished'],
  ['failed', 'failed'],
  ['stopped', 'stopped'],
  ['cut_off', 'was cut off'],
]);

/** That a sub-agent ended, as one line: "Codex finished: Clean desk photo". */
export function newsLine({ provider, state, title }: MobileAgent): string {
  return `${provider} ${ENDED.get(state) ?? 'has news'}: ${title}`;
}

const steps = (count: number) => `${count} ${count === 1 ? 'step' : 'steps'}`;

/**
 * One quiet line for a run of tool steps: "Working · Running a command" while one runs, otherwise
 * "Worked · 6 steps", naming failures and a stop so they are never hidden in the collapsed line.
 */
export function toolRunSummary(tools: Tool[]): {
  label: string;
  state: 'running' | 'failed' | 'stopped' | 'done';
} {
  const running = tools.findLast((tool) => tool.state === 'running');
  if (running) return { label: `Working · ${toolLabel(running.name)}`, state: 'running' };
  const failed = tools.filter((tool) => tool.state === 'failed').length;
  if (failed)
    return { label: `Worked · ${steps(tools.length)} · ${failed} failed`, state: 'failed' };
  if (tools.some((tool) => tool.state === 'interrupted'))
    return { label: `Stopped · ${steps(tools.length)}`, state: 'stopped' };
  return { label: `Worked · ${steps(tools.length)}`, state: 'done' };
}

export const TOOL_STATE_WORD: Record<Tool['state'], string> = {
  running: 'Working',
  completed: 'Done',
  failed: 'Failed',
  interrupted: 'Stopped',
  unknown: 'Status unavailable',
};
