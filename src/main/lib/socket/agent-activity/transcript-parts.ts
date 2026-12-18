/** Folds one agent's transcript into chat messages, line by line, through the same transformer and
 * parts reducer the main chat builds its own messages with. */

import { z } from 'zod';
import {
  type AssistantPartsState,
  applyAssistantChunkToParts,
  assistantPartsSnapshot,
  createAssistantPartsState,
} from '../../../../shared/lib/assistant-parts';
import type {
  AgentTranscriptMessage,
  AgentTranscriptPart,
} from '../../../../shared/types/wake-hold/agent-transcript';
import { createTransformer } from '../../claude/transform';
import type { UIMessageChunk } from '../../claude/types';
import { text } from './frames';
import { agentMessagesIn } from './messages';
import { END_TURN_TOOLS } from './steps';

/** Each tool's output keeps its end: a long command's last lines are the ones that tell. */
const MAX_OUTPUT = 8 * 1024;
/** Enough for a long agent's whole run; past it, its earliest steps are left out. */
const MAX_PARTS = 400;
const MAX_MESSAGE = 20_000;

const KEPT_LINES: ReadonlySet<string> = new Set(['assistant', 'user', 'attachment']);
/** A line's own `type` when it comes before any nested object, read without a parse. */
const LEADING_TYPE = /^\{[^{]*?"type":"([^"]*)"/;

const optionalText = z.string().optional().catch(undefined);
const ResultContentSchema = z
  .union([z.string(), z.array(z.object({ text: optionalText }).nullable().catch(null))])
  .catch('');

/** What the chat's transformer reads of a block: words, thoughts, a call, or its result. */
const BlockSchema = z.object({
  type: z.string(),
  text: optionalText,
  thinking: optionalText,
  id: optionalText,
  name: optionalText,
  input: z.unknown().optional(),
  tool_use_id: optionalText,
  is_error: z.boolean().optional().catch(undefined),
  content: ResultContentSchema.optional(),
});
type Block = z.infer<typeof BlockSchema>;

const LineSchema = z.object({
  type: z.string(),
  uuid: optionalText,
  timestamp: optionalText,
  /** The CLI's own injections (reminders, skill bodies) are meta; a relayed message also has an origin. */
  isMeta: z.boolean().optional().catch(undefined),
  isCompactSummary: z.boolean().optional().catch(undefined),
  origin: z.unknown().optional(),
  attachment: z
    .object({ type: z.string(), content: z.array(z.string().catch('')).catch([]) })
    .optional()
    .catch(undefined),
  message: z
    .object({ content: z.union([z.string(), z.array(BlockSchema.nullable().catch(null))]) })
    .optional()
    .catch(undefined),
});
type Line = z.infer<typeof LineSchema>;

/** A transcript line as the SDK frame the chat's transformer takes. */
type Frame = {
  type: 'assistant' | 'user';
  message: { content: Block[] };
  tool_use_result?: { stdout: string };
};

const TextSchema = z.string().trim().min(1);
/** An end-of-turn call's plain fields; lists and nested objects are left out. */
const ReplyFieldsSchema = z.record(
  z.string(),
  z.union([TextSchema, z.number(), z.boolean()]).optional().catch(undefined),
);
type ReplyFields = z.infer<typeof ReplyFieldsSchema>;

type Segment = {
  role: 'assistant';
  id: string;
  parts: AssistantPartsState;
  firstAt?: number;
  lastAt?: number;
};
type Turn = { role: 'user'; id: string; text: string } | Segment;

export type TranscriptState = {
  turns: Turn[];
  /** One for the whole file: a step and its result can fall either side of a message it was sent. */
  transform: ReturnType<typeof createTransformer>;
  toolNames: Map<string, string>;
  lastAt?: number;
};

export function createTranscriptState(): TranscriptState {
  return { turns: [], transform: createTransformer(), toolNames: new Map() };
}

/** One complete line of the file: a message the agent was sent, or a step of its work. */
export function foldTranscriptLine(state: TranscriptState, line: string): void {
  const record = isKept(line) ? parseLine(line) : undefined;
  if (!record || !KEPT_LINES.has(record.type)) return;
  const id = record.uuid ?? `line-${state.turns.length}`;
  const at = Date.parse(record.timestamp ?? '');
  if (record.type === 'assistant') foldAssistant(state, record, id, at);
  else if (record.type === 'user') foldUser(state, record, id, at);
  else {
    const sent = contextMessages(record);
    // The CLI's own attachments neither show nor start the clock on the next stretch of work.
    if (sent.length === 0) return;
    addSent(state, id, sent);
  }
  if (!Number.isNaN(at)) state.lastAt = at;
}

function foldAssistant(state: TranscriptState, record: Line, id: string, at: number): void {
  const content = blocksOf(record);
  for (const { type, id: callId, name } of content) {
    if (type === 'tool_use' && callId && name) state.toolNames.set(callId, name);
  }
  feed(state, { type: 'assistant', message: { content } }, id, at);
}

function foldUser(state: TranscriptState, record: Line, id: string, at: number): void {
  for (const frame of resultFrames(state, record)) feed(state, frame, id, at);
  addSent(state, id, sentTexts(record));
}

/** The user's messages Frink handed the agent through a hook, read back as messages it was sent. */
function contextMessages(record: Line): string[] {
  const { attachment } = record;
  if (attachment?.type !== 'hook_additional_context') return [];
  return attachment.content.flatMap(agentMessagesIn);
}

/** Skips the CLI's request logs before paying for a parse; a line whose type comes later is parsed. */
function isKept(line: string): boolean {
  const type = LEADING_TYPE.exec(line)?.[1];
  return type === undefined || KEPT_LINES.has(type);
}

function parseLine(line: string): Line | undefined {
  try {
    return LineSchema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

function blocksOf(record: Line): Block[] {
  const body = record.message?.content;
  return Array.isArray(body) ? body.flatMap((block) => (block ? [block] : [])) : [];
}

/** Meta lines are the CLI's own; a relayed message is meta too but carries an origin. */
function isInjected(record: Line): boolean {
  return (
    record.isCompactSummary === true || (record.isMeta === true && record.origin === undefined)
  );
}

function sentTexts(record: Line): string[] {
  const body = record.message?.content;
  if (body === undefined || isInjected(record)) return [];
  const texts = Array.isArray(body)
    ? blocksOf(record).flatMap((block) => (block.type === 'text' ? [block.text] : []))
    : [body];
  return texts.flatMap((words) => text(words, MAX_MESSAGE) ?? []);
}

function addSent(state: TranscriptState, id: string, texts: readonly string[]): void {
  texts.forEach((words, index) =>
    state.turns.push({ role: 'user', id: `${id}:${index}`, text: words }),
  );
}

/** Each result as its own frame, shaped the way the chat's cards read it: transcripts keep a
 * command's output only as text, so a Bash result carries it as `stdout`. */
function resultFrames(state: TranscriptState, record: Line): Frame[] {
  return blocksOf(record).flatMap((block) => {
    if (block.type !== 'tool_result' || !block.tool_use_id) return [];
    const output = outputText(block.content);
    const isBash = state.toolNames.get(block.tool_use_id) === 'Bash';
    return [
      {
        type: 'user',
        message: { content: [{ ...block, content: output }] },
        tool_use_result: isBash ? { stdout: output } : undefined,
      },
    ];
  });
}

/** Text only (an image's bytes never cross to the renderer), keeping the end of a long output. */
function outputText(content: Block['content']): string {
  const whole = Array.isArray(content)
    ? content.flatMap((part) => part?.text ?? []).join('\n')
    : (content ?? '');
  if (whole.length <= MAX_OUTPUT) return whole;
  return `…${whole.slice(-MAX_OUTPUT).replace(/^[\uDC00-\uDFFF]/, '')}`;
}

function feed(state: TranscriptState, frame: Frame, id: string, at: number): void {
  for (const chunk of state.transform(frame)) {
    const segment = ownerOf(state, chunk) ?? openSegment(state, id);
    applyAssistantChunkToParts(segment.parts, chunk);
    if (Number.isNaN(at)) continue;
    segment.firstAt ??= at;
    segment.lastAt = at;
  }
}

/** A result lands on the segment holding its call, even when a message it was sent came between. */
function ownerOf(state: TranscriptState, chunk: UIMessageChunk): Segment | undefined {
  if (chunk.type !== 'tool-output-available' && chunk.type !== 'tool-output-error') {
    return undefined;
  }
  return state.turns.findLast(
    (turn): turn is Segment =>
      turn.role === 'assistant' && turn.parts.toolPartsById.has(chunk.toolCallId),
  );
}

/** Its work since the last message it was sent, timed from that message. */
function openSegment(state: TranscriptState, id: string): Segment {
  const last = state.turns.at(-1);
  if (last?.role === 'assistant') return last;
  const segment: Segment = {
    role: 'assistant',
    id,
    parts: createAssistantPartsState(),
    firstAt: state.lastAt,
  };
  state.turns.push(segment);
  return segment;
}

/** Every message so far; past the part cap the earliest steps go, each stretch of work noting how
 * many it lost, but a message it was sent always stays. */
export function transcriptSnapshot(state: TranscriptState): AgentTranscriptMessage[] {
  const messages = state.turns.map(messageOf);
  let budget = MAX_PARTS;
  const kept: AgentTranscriptMessage[] = [];
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === 'user') {
      kept.unshift(message);
      continue;
    }
    const parts = message.parts.slice(Math.max(0, message.parts.length - budget));
    const omittedSteps = message.parts.length - parts.length;
    budget -= parts.length;
    kept.unshift(
      omittedSteps === 0
        ? message
        : { ...message, parts, metadata: { ...message.metadata, omittedSteps } },
    );
  }
  return kept;
}

function messageOf(turn: Turn): AgentTranscriptMessage {
  if (turn.role === 'user') {
    return { id: turn.id, role: 'user', parts: [{ type: 'text', text: turn.text }] };
  }
  const { firstAt, lastAt } = turn;
  const durationMs = firstAt === undefined || lastAt === undefined ? undefined : lastAt - firstAt;
  return {
    id: turn.id,
    role: 'assistant',
    parts: withReply(assistantPartsSnapshot(turn.parts)),
    metadata: { durationMs },
  };
}

/** The last accepted end-of-turn call becomes the agent's reply, so the chat shows a Response. */
function withReply(parts: AgentTranscriptPart[]): AgentTranscriptPart[] {
  const index = parts.findLastIndex(
    (part) => END_TURN_TOOLS.has(part.toolName ?? '') && part.state === 'output-available',
  );
  const fields = index === -1 ? undefined : ReplyFieldsSchema.safeParse(parts[index].input).data;
  const unpacked = fields && handbackFields(fields);
  const reply = fields && ((unpacked && replyText(unpacked)) ?? replyText(fields));
  if (!reply) return parts;
  return [...parts.slice(0, index), ...parts.slice(index + 1), { type: 'text', text: reply }];
}

/** A handback's message may itself be the JSON of a reply's fields. */
function handbackFields(fields: ReplyFields): ReplyFields | undefined {
  const message = TextSchema.safeParse(fields.message).data;
  if (!message?.startsWith('{')) return undefined;
  try {
    return ReplyFieldsSchema.safeParse(JSON.parse(message)).data;
  } catch {
    return undefined;
  }
}

/** `summary` (else the first text field) leads and the other plain fields follow as a list. */
function replyText(fields: ReplyFields): string | undefined {
  const plain = Object.entries(fields).flatMap(([key, value]) =>
    value === undefined ? [] : [{ key, value }],
  );
  const texts = plain.filter(({ value }) => TextSchema.safeParse(value).success);
  const lead = texts.find(({ key }) => key === 'summary') ?? texts[0];
  if (!lead) return undefined;
  const rest = plain
    .filter((field) => field !== lead)
    .map(({ key, value }) => `- **${key}:** ${String(value).replace(/\n/g, '\n  ')}`);
  return [String(lead.value), ...(rest.length > 0 ? [rest.join('\n')] : [])].join('\n\n');
}
