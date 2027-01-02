import type React from 'react';
import { connectedName } from '../../../../../shared/lib/frink-tool-words';
import { parseMcpToolFullName } from '../../../../../shared/lib/mcp-tool-name';
import { TERMINAL_TOOL_PART_STATES } from '../../../../../shared/types/assistant-message';
import type { MessagePart } from '../../stores/message-store';

export { isSubagentTaskPart } from '../../../../../shared/subagent-parts';

/**
 * Types + value readers shared by agent-tool-registry.tsx and the per-surface entry modules split
 * out of it.
 *
 * They live here rather than in the registry because a split module importing them BACK from the
 * registry is a cycle: the registry spreads those modules into `AgentToolRegistry` at module init,
 * so a cycle leaves the spread reading an uninitialised binding and the entries silently vanish
 * from the map (caught by the MCP short-form routing test).
 */
/** Card layout for a tool part. Consumed only by {@link ToolMeta.variant}. */
type ToolVariant = 'simple' | 'collapsible';

export type ToolMeta = {
  icon: React.ComponentType<{ className?: string }>;
  title: (part: MessagePart) => string;
  subtitle?: (part: MessagePart) => string;
  /** When set, used instead of subtitle when full text should be shown (e.g. task card expanded). No truncation. */
  subtitleLong?: (part: MessagePart) => string;
  tooltipContent?: (part: MessagePart) => string;
  variant: ToolVariant;
};

/** A title that reads as under way until the step reports a result, in the words the phone shares. */
export const stepTitle =
  ({ running, done }: { running: string; done: string }) =>
  ({ state }: Pick<MessagePart, 'state'>): string =>
    TERMINAL_TOOL_PART_STATES.has(state ?? '') ? done : running;

/** Safely extract a string value from a tool part's input. */
export function getStringValue(input: Record<string, unknown> | undefined, key: string): string {
  if (!input) return '';
  const value = input[key];
  return typeof value === 'string' ? value : '';
}

/** Safely extract a number value from a tool part's input. */
export function getNumberValue(input: Record<string, unknown> | undefined, key: string): number {
  if (!input) return 0;
  const value = input[key];
  return typeof value === 'number' ? value : 0;
}

const LINE_CONTINUATION = /\\\s*\n\s*/g;
const LEADING_CD = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/;
const LEADING_ENV = /^[A-Z_][A-Z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+/;

/** A Bash call in plain words: its own description, else its command without a leading `cd …&&`
 * or env assignments; '' when it has neither. */
export function bashCommandLabel(input: Parameters<typeof getStringValue>[0], max = 50): string {
  const description = getStringValue(input, 'description').trim();
  if (description) return description;
  let command = getStringValue(input, 'command').replace(LINE_CONTINUATION, ' ').trim();
  for (let previous = ''; previous !== command;) {
    previous = command;
    command = command.replace(LEADING_CD, '').replace(LEADING_ENV, '').trim();
  }
  const firstLine = command.split('\n')[0] ?? '';
  const line = firstLine === command ? command : `${firstLine} …`;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const PICKS_BY_NAME = 'select:';

/** What a tool search looks for. Tools picked by full name go by their app, each app once. */
export function toolSearchLabel(input: Parameters<typeof getStringValue>[0]): string {
  const query = getStringValue(input, 'query');
  if (!query.startsWith(PICKS_BY_NAME)) return query;
  const labels = query
    .slice(PICKS_BY_NAME.length)
    .split(',')
    .map((name) => {
      const tool = parseMcpToolFullName(name.trim());
      return tool ? connectedName(tool.serverName) : name.trim();
    });
  return [...new Set(labels)].filter(Boolean).join(', ');
}

const FLOW_ID_SUBTITLE_MAX = 8;

export function formatFlowIdForSubtitle(flowId: string): string {
  if (flowId.length === 0) return '';
  return flowId.length > FLOW_ID_SUBTITLE_MAX
    ? `${flowId.slice(0, FLOW_ID_SUBTITLE_MAX)}…`
    : flowId;
}

/** Directory names that usually mark the start of the interesting part of a repo path. */
const ROOT_INDICATORS = ['apps', 'packages', 'src', 'lib', 'components'];

/**
 * An absolute path re-rooted at the first recognised project directory, or null when there is no
 * such directory (callers apply their own fallback).
 *
 * Shared because two tool cards shorten paths the same way — the registry's generic card and the
 * Edit card — and had drifted into duplicate copies of this scan. They still differ in what they do
 * before and after it (the Edit card resolves worktree-relative paths first; the registry falls back
 * to the last few segments), so only the common step lives here.
 */
export function reRootAtProjectDir(filePath: string): string | null {
  if (!filePath.startsWith('/')) return null;
  const parts = filePath.split('/');
  const rootIndex = parts.findIndex((part: string) => ROOT_INDICATORS.includes(part));
  return rootIndex > 0 ? parts.slice(rootIndex).join('/') : null;
}

/**
 * A part's lifecycle state. `data-*` parts keep theirs inside `data`: the SDK upserts a data part
 * by replacing that field alone, so a sibling top-level field would stay frozen at whatever the
 * opening chunk set and the card would never settle.
 */
export function partLifecycleState(part: MessagePart): string | undefined {
  const dataState = part.data?.state;
  return part.state ?? (dataState === undefined ? undefined : String(dataState));
}
