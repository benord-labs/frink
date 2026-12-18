/** Pure readers for the SDK frames the agent record folds. Tool inputs and workflow snapshots are
 * untyped CLI output, so they are parsed and anything unrecognised is dropped. */

import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKTaskProgressMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type {
  AgentActivity,
  AgentActivityKind,
  AgentActivityStatus,
  AgentActivityStep,
} from '../../../../shared/types/wake-hold/agent-activity';

const MAX_TEXT = 200;
export const MAX_PROMPT = 2_000;
export const MAX_RESULT = 280;

/** Bounded at `max`, never splitting a surrogate pair: a lone half renders as a broken glyph. */
export function text(value: string | null | undefined, max = MAX_TEXT): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const cut = trimmed.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** The CLI's raw task kinds; housekeeping kinds (`dream`) are not the user's work and stay out. */
const KINDS = new Map<string, AgentActivityKind>([
  ['local_agent', 'agent'],
  ['remote_agent', 'agent'],
  ['in_process_teammate', 'agent'],
  ['local_workflow', 'workflow'],
  ['local_bash', 'command'],
  ['monitor_mcp', 'watcher'],
  ['mcp_task', 'background-task'],
]);

export function kindOf(
  taskType: string | undefined,
  subagentType: string | undefined,
): AgentActivityKind | null {
  const kind = taskType ? KINDS.get(taskType) : undefined;
  return kind ?? (subagentType ? 'agent' : null);
}

export const FINAL_STATUSES: ReadonlySet<AgentActivityStatus> = new Set([
  'done',
  'failed',
  'stopped',
]);

export function isLive(status: AgentActivityStatus): boolean {
  return status === 'running' || status === 'paused' || status === 'queued';
}

/** Run ids of one task sort, as strings, in the order the runs opened (the SDK's contract). */
export function isNewerRun(next: string | undefined, current: string | undefined): boolean {
  return next !== undefined && current !== undefined && next > current;
}

/** True when a frame of run `runId` may change `entry`: a settled outcome sticks unless a newer run
 * reopens it, and a frame naming an older run is late. */
export function acceptsRun(entry: AgentActivity, runId: string | undefined): boolean {
  if (runId !== undefined && entry.runId !== undefined && runId < entry.runId) return false;
  return !FINAL_STATUSES.has(entry.status) || isNewerRun(runId, entry.runId);
}

const optionalText = z.string().optional().catch(undefined);
const optionalNumber = z.number().finite().optional().catch(undefined);

/** The input fields a readable step is built from (by the renderer's tool registry), plus what an
 * Agent or SendMessage call says about the agent it addresses. */
const ToolInputSchema = z.object({
  description: optionalText,
  command: optionalText,
  file_path: optionalText,
  notebook_path: optionalText,
  pattern: optionalText,
  path: optionalText,
  url: optionalText,
  query: optionalText,
  skill: optionalText,
  subagent_type: optionalText,
  name: optionalText,
  prompt: optionalText,
  to: optionalText,
});
type ToolInput = z.infer<typeof ToolInputSchema>;

const STEP_KEYS = [
  'description',
  'command',
  'file_path',
  'notebook_path',
  'pattern',
  'path',
  'url',
  'query',
  'skill',
  'subagent_type',
] as const;

export type ToolUse = Extract<
  SDKAssistantMessage['message']['content'][number],
  { type: 'tool_use' }
>;

export function toolInput(use: Partial<Pick<ToolUse, 'input'>>): ToolInput {
  return ToolInputSchema.safeParse(use.input).data ?? {};
}

export function stepOf(name: string, input: ToolInput): AgentActivityStep {
  const picked: Record<string, string> = {};
  for (const key of STEP_KEYS) {
    const value = text(input[key]);
    if (value) picked[key] = value;
  }
  return { name, input: picked };
}

const SUMMARY_KEYS = new Map([
  ['Bash', 'command'],
  ['Read', 'file_path'],
  ['Edit', 'file_path'],
  ['MultiEdit', 'file_path'],
  ['Write', 'file_path'],
  ['Grep', 'pattern'],
  ['Glob', 'pattern'],
  ['WebFetch', 'url'],
  ['WebSearch', 'query'],
]);

/** A workflow agent's last step arrives as one summary string; file it under the field that
 * tool's own input carries it in. */
function summaryStep(name: string, summary: string | undefined): AgentActivityStep {
  if (!summary) return { name, input: {} };
  return { name, input: { [SUMMARY_KEYS.get(name) ?? 'description']: summary } };
}

/** Wire data can break the SDK's types (a frame with no message), so a missing body reads as empty. */
export function toolUses(message: SDKAssistantMessage['message'] | undefined): ToolUse[] {
  const content = message?.content;
  return Array.isArray(content)
    ? content.filter((block): block is ToolUse => block.type === 'tool_use')
    : [];
}

export type ToolResultBlock = { id: string; isError: boolean };

export type UserFrame = Extract<SDKMessage, { type: 'user' }>;

/** The tool calls a user frame answers. */
export function toolResults(message: UserFrame['message'] | undefined): ToolResultBlock[] {
  if (!message || !Array.isArray(message.content)) return [];
  return message.content.flatMap((block) =>
    block.type === 'tool_result'
      ? [{ id: block.tool_use_id, isError: block.is_error === true }]
      : [],
  );
}

/** One agent of a running workflow, from the CLI's `workflow_progress` snapshot. */
export type WorkflowMember = {
  index: number;
  agentId?: string;
  label: string;
  status: AgentActivityStatus;
  phase?: { index: number; title: string };
  model?: string;
  prompt?: string;
  startedAt?: number;
  lastProgressAt?: number;
  durationMs?: number;
  steps?: number;
  lastStep?: AgentActivityStep;
  result?: string;
  error?: string;
};

const MAX_ENTRIES = 1_000;
const MAX_MEMBERS = 200;

const WorkflowEntrySchema = z.object({
  type: z.string(),
  index: z.number().finite(),
  title: optionalText,
  label: optionalText,
  state: optionalText,
  agentId: optionalText,
  model: optionalText,
  promptPreview: optionalText,
  startedAt: optionalNumber,
  lastProgressAt: optionalNumber,
  durationMs: optionalNumber,
  toolCalls: optionalNumber,
  phaseIndex: optionalNumber,
  phaseTitle: optionalText,
  lastToolName: optionalText,
  lastToolSummary: optionalText,
  resultPreview: optionalText,
  error: optionalText,
});
type WorkflowEntry = z.infer<typeof WorkflowEntrySchema>;

/** Not in the SDK's types: the CLI adds it to a workflow task's progress frames. */
const WorkflowProgressSchema = z.array(WorkflowEntrySchema.nullable().catch(null));

/** The snapshot's agents, or null when the frame carries none. Entries repeat per `type:index` and
 * the last one wins. */
export function workflowMembers(frame: SDKTaskProgressMessage): WorkflowMember[] | null {
  if (!('workflow_progress' in frame)) return null;
  const entries = WorkflowProgressSchema.safeParse(frame.workflow_progress).data;
  if (!entries) return null;
  const phases = new Map<number, string>();
  const members = new Map<number, WorkflowMember>();
  for (const entry of entries.slice(0, MAX_ENTRIES)) {
    if (entry?.type === 'workflow_phase' && entry.title) phases.set(entry.index, entry.title);
    if (entry?.type !== 'workflow_agent') continue;
    if (!members.has(entry.index) && members.size >= MAX_MEMBERS) continue;
    const member = workflowMember(entry);
    if (member) members.set(entry.index, member);
    else members.delete(entry.index);
  }
  return [...members.values()]
    .sort((a, b) => a.index - b.index)
    .map((member) => withPhaseTitle(member, phases));
}

function withPhaseTitle(member: WorkflowMember, phases: Map<number, string>): WorkflowMember {
  if (!member.phase) return member;
  const title = phases.get(member.phase.index) ?? member.phase.title;
  return { ...member, phase: { index: member.phase.index, title } };
}

function workflowMember(entry: WorkflowEntry): WorkflowMember | null {
  const label = text(entry.label);
  const status = memberStatus(entry.state, entry.startedAt);
  if (!label || !status) return null;
  const tool = text(entry.lastToolName);
  return {
    index: entry.index,
    agentId: text(entry.agentId),
    label,
    status,
    phase:
      entry.phaseIndex === undefined
        ? undefined
        : { index: entry.phaseIndex, title: text(entry.phaseTitle) ?? '' },
    model: text(entry.model),
    prompt: text(entry.promptPreview, MAX_PROMPT),
    startedAt: entry.startedAt,
    lastProgressAt: entry.lastProgressAt,
    durationMs: entry.durationMs,
    steps: entry.toolCalls,
    lastStep: tool ? summaryStep(tool, text(entry.lastToolSummary)) : undefined,
    result: text(answerOf(entry.resultPreview), MAX_RESULT),
    error: text(entry.error),
  };
}

/** Fields that hold a structured answer's gist, most telling first. */
const ANSWER_KEYS = ['summary', 'answer', 'result', 'verdict', 'conclusion', 'message', 'text'];

/** Each field's string value, read up to the end of the text when the CLI cut it off. */
const ANSWER_PATTERNS = ANSWER_KEYS.map(
  (key) => new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`),
);
const Answer = z.string().trim().min(1);
const JsonObject = z.record(z.string(), z.unknown());

/** A structured answer's preview is JSON the CLI may cut mid-string: the first non-empty
 * summary-like field reads as the answer, and anything else, such as a folder path, as none. */
function answerOf(preview: string | undefined): string | undefined {
  if (!preview?.trimStart().startsWith('{')) return preview;
  const fields = objectFields(preview);
  const values = fields
    ? ANSWER_KEYS.map((key) => fields.get(key))
    : ANSWER_PATTERNS.map((pattern) => jsonString(pattern.exec(preview)?.[1]));
  return values.map((value) => Answer.safeParse(value)).find((answer) => answer.success)?.data;
}

/** A whole JSON object's top-level fields, so a nested summary never stands in for the answer. */
function objectFields(json: string): Map<string, unknown> | undefined {
  try {
    const parsed = JsonObject.safeParse(JSON.parse(json));
    return parsed.success ? new Map(Object.entries(parsed.data)) : undefined;
  } catch {
    return undefined;
  }
}

/** A JSON string's decoded body; a cut can end inside a \u escape, which can't be decoded. */
function jsonString(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  try {
    return String(JSON.parse(`"${raw.replace(/\\u[\da-fA-F]{0,3}$/, '')}"`));
  } catch {
    return undefined;
  }
}

/** The CLI reports a queued agent and a running one both as 'start'; only the latter has started. */
function memberStatus(
  state: string | undefined,
  startedAt: number | undefined,
): AgentActivityStatus | null {
  if (state === 'start') return startedAt === undefined ? 'queued' : 'running';
  if (state === 'progress') return 'running';
  if (state === 'done') return 'done';
  if (state === 'error') return 'failed';
  return null;
}
