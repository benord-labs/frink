import { z } from 'zod';
import { NARRATION_PART_TYPES } from '../../subagent-parts';
import type { ConversationTurn } from '../../types/execution';
import { isFrinkPlanMessagePartType, stripPlanFrontmatter } from '../../types/plan';
import { stripHiddenWakeMarker } from '../message-markers/hidden-wake-marker';
import {
  dispatchMetadataSchema,
  isPersonAuthoredMessage,
} from '../message-markers/person-authored';
import { stripMessageMarkers } from '../message-markers/strip-message-markers';

/** A stored or in-memory chat message: the renderer's `UIMessage` and main's persisted row both fit. */
export type HistoryMessage = { role: string; parts?: readonly unknown[]; metadata?: unknown };

type ToolPartLike = { type: string; input?: unknown };

const TOOL_PART_PREFIX = 'tool-';
const TOOL_HINT_MAX_CHARS = 80;

/** A tool call as one line: its name and the first line of its first string input. */
function toolTrailLine(part: ToolPartLike): string {
  const values = part.input && typeof part.input === 'object' ? Object.values(part.input) : [];
  const hint = values.find((v): v is string => typeof v === 'string')?.split('\n')[0];
  const name = part.type.slice(TOOL_PART_PREFIX.length);
  return hint ? `[${name}] ${hint.slice(0, TOOL_HINT_MAX_CHARS)}` : `[${name}]`;
}

function partHistoryText(part: ToolPartLike & { text?: string }): string | null {
  if (part.type === 'text') return part.text ?? null;
  if (NARRATION_PART_TYPES.has(part.type)) return null;
  if (isFrinkPlanMessagePartType(part.type)) {
    const planText = (part.input as { planText?: unknown } | undefined)?.planText;
    return typeof planText === 'string'
      ? `<plan>\n${stripPlanFrontmatter(planText)}\n</plan>`
      : null;
  }
  return part.type.startsWith(TOOL_PART_PREFIX) ? toolTrailLine(part) : null;
}

type HistoryPart = ToolPartLike & { text?: string; data?: unknown };
type CompactData = { state?: string; summary?: unknown; partial?: boolean } | undefined;

/** The newest settled, summarised, non-partial compaction; null keeps the history whole. */
function findCompactBoundary(messages: readonly HistoryMessage[], current?: HistoryMessage) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] === current) continue;
    const parts = (messages[i].parts ?? []) as HistoryPart[];
    for (let j = parts.length - 1; j >= 0; j--) {
      const data = parts[j].data as CompactData;
      if (parts[j].type !== 'data-compact' || data?.state !== 'output-available') continue;
      if (typeof data.summary === 'string' && data.summary.trim() && !data.partial) {
        return { messageIndex: i, partIndex: j, summary: data.summary };
      }
    }
  }
  return null;
}

const STEER_PART_TYPE = 'tool-Steer';
const steerInputSchema = z.object({ text: z.string().trim().min(1) });

/** A steer is a person's message the running turn took in, stored inside the assistant message. */
function steerTurn(part: HistoryPart): ConversationTurn[] {
  const input = steerInputSchema.safeParse(part.input);
  return input.success ? [{ role: 'user', content: input.data.text, personAuthored: true }] : [];
}

/** One stored message as replayed turns, flagged when a person wrote them; none when empty. Each
 * steer splits an assistant message and replays as the person's own turn. */
function historyTurn(
  role: 'user' | 'assistant',
  message: HistoryMessage,
  parts: HistoryPart[],
): ConversationTurn[] {
  const steerAt = role === 'assistant' ? parts.findIndex((p) => p.type === STEER_PART_TYPE) : -1;
  if (steerAt >= 0) {
    return [
      ...historyTurn(role, message, parts.slice(0, steerAt)),
      ...steerTurn(parts[steerAt]),
      ...historyTurn(role, message, parts.slice(steerAt + 1)),
    ];
  }
  const raw = parts.flatMap((part) => partHistoryText(part) ?? []).join('\n');
  const content = stripMessageMarkers(stripHiddenWakeMarker(raw));
  if (!content) return [];
  // Read before the markers go: they are what tell a person's turn from Frink's own. Metadata of
  // an unexpected shape counts as not a person's.
  const metadata = dispatchMetadataSchema.safeParse(message.metadata);
  const person =
    metadata.success && isPersonAuthoredMessage({ role, metadata: metadata.data, text: raw });
  return [person ? { role, content, personAuthored: true as const } : { role, content }];
}

/** A fresh session's seed (all but the message being sent): text, plans, one line per tool call and
 *  steers as the person's turns; a compacted chat starts from its newest compaction summary. */
export function buildTurnHistory(
  messages: readonly HistoryMessage[],
  current?: HistoryMessage,
): ConversationTurn[] {
  const boundary = findCompactBoundary(messages, current);
  const head: ConversationTurn[] = boundary
    ? [
        {
          role: 'user',
          content: `[Earlier conversation was compacted. Summary:]\n\n${boundary.summary}`,
        },
      ]
    : [];
  const tail = messages.slice(boundary?.messageIndex ?? 0).flatMap((m, offset) => {
    const { role } = m;
    if (m === current || (role !== 'user' && role !== 'assistant')) return [];
    const parts = (m.parts ?? []) as HistoryPart[];
    // The boundary's own message keeps only what followed it (an auto-compact mid-turn).
    const kept = boundary && offset === 0 ? parts.slice(boundary.partIndex + 1) : parts;
    return historyTurn(role, m, kept);
  });
  return [...head, ...tail];
}
