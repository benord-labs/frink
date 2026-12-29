import { z } from 'zod';
import { buildNestedToolsMap } from '../../../../../shared/lib/assistant-parts/nested-tools';
import {
  isHiddenWakeMessage,
  stripHiddenWakeMarker,
} from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import {
  hasOpenMarker,
  stripMessageMarkers,
} from '../../../../../shared/lib/message-markers/strip-message-markers';
import {
  extractCanonicalPlanTextForFilter,
  filterCanonicalPlanParts,
  type CanonicalPlanPartLike,
} from '../../../../../shared/plan-parts-filter';
import { SUBAGENT_TEXT_PART_TYPE } from '../../../../../shared/subagent-parts';
import {
  isFrinkPlanMessagePartType,
  isPlanApprovalTriggerText,
  PLAN_ACCEPTED_LABEL,
  stripPlanFrontmatter,
} from '../../../../../shared/types/plan';
import type { MobileMessage, MobileMessagePart } from '../../../../../shared/types/remote/mobile';
import type { getLiveStreamSeed } from '../../../socket/streaming/live-stream';
import { record, text } from '../context';
import { projectPictures } from '../pictures';
import { answeredByMessage } from './answered';
import { projectMentions, projectMentionsAsText } from './mentions';
import { partsWithoutFrame, projectAgentNews } from './sub-agents';
import { projectTool, type StepsAround, type StreamStatus } from './tools';

type SavedPart = ReturnType<typeof record>;
/** The message a part is in, as far as its projection depends on it. */
type PartContext = StepsAround & { role: string; subChatId?: string };
/** What a transcript is read with, besides what was said. */
type Around = Omit<PartContext, 'role' | 'status'>;

/** Text as the phone shows it. Mention tokens are the composer's, so only a user's text has them;
 * an agent that writes one is quoting it, and the desktop shows it as written too. */
function textParts(body: string, role: string, subChatId?: string): MobileMessagePart[] {
  // Markers go first, so the badge runs describe the text exactly as the phone shows it.
  if (role === 'user') {
    const words = stripMessageMarkers(stripHiddenWakeMarker(body));
    if (isPlanApprovalTriggerText(words)) return [{ type: 'text', text: PLAN_ACCEPTED_LABEL }];
    return projectMentions(words, subChatId);
  }
  const trimmed = body.trim();
  return trimmed ? [{ type: 'text', text: trimmed }] : [];
}

type TextPart = Extract<MobileMessagePart, { type: 'text' }>;

/** Whether two texts in a row are one to the phone. A reply's stay apart, as its last one is its
 * answer, unless a marker that must not be seen runs over both. */
const isOneText = (role: string, previous: TextPart): boolean =>
  role === 'user' || hasOpenMarker(previous.text);

/** Appends a part's text on a new line, keeping both parts' badge runs. */
function appendText(into: TextPart, next: TextPart) {
  if (into.runs || next.runs)
    into.runs = [
      ...(into.runs ?? [{ text: into.text }]),
      { text: '\n' },
      ...(next.runs ?? [{ text: next.text }]),
    ];
  into.text += `\n${next.text}`;
}

function projectPlan(part: SavedPart, id: string): MobileMessagePart[] {
  const { planId, planText } = record(part.input);
  const body = stripPlanFrontmatter(text(planText));
  return body ? [{ type: 'plan', id: text(planId) || id, text: body }] : [];
}

function projectSteer(part: SavedPart): MobileMessagePart[] {
  const steered = projectMentionsAsText(text(record(part.input).text));
  return steered.text ? [{ type: 'steer', ...steered }] : [];
}

function projectPart(part: SavedPart, id: string, context: PartContext): MobileMessagePart[] {
  const type = text(part.type);
  if (type === 'text') return textParts(text(part.text), context.role, context.subChatId);
  if (type === SUBAGENT_TEXT_PART_TYPE)
    return textParts(text(record(part.input).text), 'assistant');
  if (isFrinkPlanMessagePartType(type)) return projectPlan(part, id);
  if (!type.startsWith('tool-')) return [];
  // Keyed on the tool name, not state: the marker's state reads 'unknown' once its stream expires.
  return part.toolName === 'Steer' ? projectSteer(part) : projectTool(part, id, context);
}

/** Whether a part is a subagent's own words or step, which the desktop shows inside its card only. */
function nestedIn(parts: SavedPart[]): (part: SavedPart) => boolean {
  const { nestedToolIds } = buildNestedToolsMap(
    parts.map((part) => ({
      type: text(part.type),
      toolCallId: text(part.toolCallId),
      toolName: text(part.toolName),
    })),
  );
  return (part) => nestedToolIds.has(text(part.toolCallId));
}

/** The parts the desktop shows of a saved message. `savedAt` is a part's place in that message. */
function shownParts(message: SavedPart) {
  // SAFETY: the filter only reads fields, and copes with any that are missing.
  const raw = partsWithoutFrame(message) as CanonicalPlanPartLike[];
  // As desktop shows it: plan markdown the agent also wrote as prose appears once, in the plan.
  const parts = filterCanonicalPlanParts(raw, extractCanonicalPlanTextForFilter(raw));
  const isNested = nestedIn(parts);
  return parts
    .map((part, index) => ({ part, index, savedAt: raw.indexOf(part) }))
    .filter(({ part }) => !isNested(part));
}

/** Woken by Frink itself: the marker leads the first words, and projected text no longer has it. */
function isHiddenWake(role: string, parts: ReturnType<typeof shownParts>): boolean {
  if (role !== 'user') return false;
  const words = parts.flatMap(({ part }) => (part.type === 'text' ? [text(part.text)] : []));
  return isHiddenWakeMessage(words.map((each) => each.trimStart()).find(Boolean) ?? '');
}

const withoutMarkers = (body: string) => stripMessageMarkers(stripHiddenWakeMarker(body));

const identitySchema = z.object({ id: z.string(), role: z.string() });
const timesSchema = z
  .object({
    startedAt: z.number().optional().catch(undefined),
    durationMs: z.number().optional().catch(undefined),
  })
  .catch({});

/** When a reply began and how long it took, known once it is over. */
function timesOf(message: SavedPart): Pick<MobileMessage, 'at' | 'durationMs'> {
  const { startedAt: at, durationMs } = timesSchema.parse(message.metadata);
  return { ...(at !== undefined && { at }), ...(durationMs !== undefined && { durationMs }) };
}

/** What a saved message holds, in the phone's parts and in reading order. */
function projectParts(
  saved: ReturnType<typeof shownParts>,
  messageId: string,
  context: PartContext,
): MobileMessagePart[] {
  const { role, subChatId } = context;
  const parts: MobileMessagePart[] = [];
  for (const { part, index, savedAt } of saved) {
    const at = subChatId ? { subChatId, messageId, index: savedAt } : undefined;
    const next = projectPictures(part, at) ?? projectPart(part, `${messageId}:${index}`, context);
    for (const projected of next) {
      const previous = parts.at(-1);
      if (projected.type === 'text' && previous?.type === 'text' && isOneText(role, previous))
        appendText(previous, projected);
      else parts.push(projected);
    }
  }
  return parts;
}

/** A reply's part without the markers in its words; the user's lost theirs as they were read. */
const cleanPart = (part: MobileMessagePart): MobileMessagePart =>
  part.type === 'text' ? { type: 'text', text: withoutMarkers(part.text) } : part;

function projectMessage(
  message: SavedPart,
  streamStatus: StreamStatus | undefined,
  around: Around,
): MobileMessage | null {
  const identity = identitySchema.safeParse(message).data;
  if (!identity) return null;
  const { id, role } = identity;
  const news = projectAgentNews(id, message, around.agents);
  if (news !== undefined) return news;
  const saved = shownParts(message);
  if (isHiddenWake(role, saved)) return null;
  const status = record(message.metadata).interruptedBy ? 'settled' : streamStatus;
  const parts = projectParts(saved, id, { ...around, role, status });
  const body = parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
  const answered = role === 'user' && answeredByMessage(message);
  return {
    id,
    role,
    text: withoutMarkers(body),
    parts: role === 'user' ? parts : parts.map(cleanPart),
    ...timesOf(message),
    ...(answered && { answered }),
  };
}

export function mergeMobileTranscript(
  history: unknown[],
  seed: ReturnType<typeof getLiveStreamSeed>,
  around: Around = {},
): MobileMessage[] {
  const messages = new Map<string, MobileMessage>();
  const statuses = new Map(
    [...seed.terminals, ...seed.streams].map((stream) => [
      stream.assistantMessageId,
      stream.status,
    ]),
  );
  for (const raw of history) {
    const saved = record(raw);
    const message = projectMessage(saved, statuses.get(text(saved.id)), around);
    if (message) messages.set(message.id, message);
  }
  for (const stream of [...seed.terminals, ...seed.streams]) {
    if (!stream.parts?.length) continue;
    if (stream.status !== 'active' && messages.has(stream.assistantMessageId)) continue;
    const message = projectMessage(
      { id: stream.assistantMessageId, role: 'assistant', parts: stream.parts },
      stream.status,
      around,
    );
    if (message) messages.set(message.id, message);
  }
  return [...messages.values()];
}
