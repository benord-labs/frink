/** The words a row of the Agents tab shows: its title, role, plain "what now" line and time. */

import type {
  AgentActivity,
  AgentActivityStep,
} from '../../../../shared/types/wake-hold/agent-activity';
import { type DisplayState, isQuiet } from './display-state';

/** Turns a tool call into words; the UI passes the chat's tool registry in. */
export type DescribeStep = (step: AgentActivityStep) => string;

/** `mono`: a shell command line, shown as code. */
export type NowLine = { text: string; tone: 'muted' | 'attention'; mono?: boolean };

/** A summary older than this is stale enough that the current step says more. */
const FRESH_SUMMARY_MS = 90_000;
const MAX_PREVIEW = 280;
const GENERIC_ROLES: ReadonlySet<string> = new Set(['general-purpose', 'default', 'fork']);

/** "<1m", "4m", "1h 12m": minutes are enough for a list, and steadier to read. */
export function formatSpan(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h ${rest}m`;
}

/** A workflow agent's label repeats its phase ("critique:product" in phase "Critique"). */
export function agentTitle(entry: AgentActivity): string {
  const phase = entry.phase?.title.trim().toLowerCase();
  const title = entry.title.trim();
  if (phase && title.toLowerCase().startsWith(`${phase}:`)) {
    return title.slice(phase.length + 1).trim() || title;
  }
  return title;
}

export function roleLabel(entry: AgentActivity): string | null {
  const role = entry.role?.trim();
  if (!role || GENERIC_ROLES.has(role)) return null;
  return role.toLowerCase() === agentTitle(entry).toLowerCase() ? null : role;
}

/** The first sentence of a result, without markdown, cut on a whole character. */
export function previewText(text: string): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sentence = plain.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? plain;
  const chars = [...new Intl.Segmenter().segment(sentence)].map((part) => part.segment);
  return chars.length > MAX_PREVIEW ? `${chars.slice(0, MAX_PREVIEW - 1).join('')}…` : sentence;
}

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** A row's second line, unless it only restates the title (either one a prefix of the other). */
export function distinctLine(title: string, text: string): string | null {
  const [a, b] = [squash(title), squash(text)];
  if (!b) return null;
  return a && (a.startsWith(b) || b.startsWith(a)) ? null : text;
}

/** True when the text is the title again, word for word. */
export function repeatsTitle(title: string, text: string): boolean {
  return squash(title) === squash(text);
}

function firstLine(text: string | undefined): string | undefined {
  return text
    ?.split('\n')
    .find((line) => line.trim().length > 0)
    ?.trim();
}

export const COMMAND_KINDS: ReadonlySet<AgentActivity['kind']> = new Set([
  'command',
  'watcher',
  'background-task',
]);

type SettledLine = (entry: AgentActivity, now: number) => string | null;

/** An error that only repeats the title says how long it ran instead. */
function failedLine(entry: AgentActivity, now: number): string {
  const error = distinctLine(agentTitle(entry), firstLine(entry.error) ?? '');
  return error ? `Failed: ${error}` : `Failed after ${formatSpan(spanOf(entry, now))}`;
}

/** States whose line says only how it ended or why it is not running. */
const SETTLED_LINES: Partial<Record<DisplayState, SettledLine>> = {
  failed: failedLine,
  // An agent that finished without words of its own still says it is done, and how long it took.
  done: (entry, now) =>
    distinctLine(agentTitle(entry), previewText(entry.result ?? '')) ??
    `Done in ${formatSpan(spanOf(entry, now))}`,
  stopped: (entry, now) => `Stopped after ${formatSpan(spanOf(entry, now))}`,
  ended: (entry) =>
    COMMAND_KINDS.has(entry.kind) ? 'No longer running' : 'Ended when the chat’s session closed',
  paused: () => 'Paused',
  'up-next': () => 'Up next',
};

/** What the row says now, first match wins; null when a second line would add nothing. `command`
 * is a live command's shell line, when the held snapshot names it. */
export function nowLine(
  entry: AgentActivity,
  state: DisplayState,
  now: number,
  describe: DescribeStep,
  command?: string,
): NowLine | null {
  const settled = SETTLED_LINES[state];
  if (settled) {
    const text = settled(entry, now);
    return text ? { text, tone: 'muted' } : null;
  }
  const attention = attentionLine(entry, state, now, describe);
  if (attention) return attention;
  if (!COMMAND_KINDS.has(entry.kind))
    return { text: liveLine(entry, now, describe), tone: 'muted' };
  return command ? { text: `$ ${command}`, tone: 'muted', mono: true } : null;
}

function attentionLine(
  entry: AgentActivity,
  state: DisplayState,
  now: number,
  describe: DescribeStep,
): NowLine | null {
  if (state === 'needs-you') {
    const step = entry.tool ? `: ${describe(entry.tool)}` : '';
    return { text: `Needs your OK${step}`, tone: 'attention' };
  }
  if (entry.retry) {
    const { attempt, max } = entry.retry;
    return { text: `Retrying after an error (${attempt} of ${max})`, tone: 'attention' };
  }
  if (state !== 'maybe-stuck') return null;
  return {
    text: `Quiet for ${formatSpan(now - entry.lastActivityAt)} · may be stuck`,
    tone: 'attention',
  };
}

function liveLine(entry: AgentActivity, now: number, describe: DescribeStep): string {
  if (entry.kind === 'workflow-agent') {
    const step = entry.lastStep ? describe(entry.lastStep) : 'Working';
    return withAge(step, now - entry.lastActivityAt);
  }
  if (isQuiet(entry, now)) {
    const last = entry.lastStep ? ` · last step: ${describe(entry.lastStep)}` : '';
    return `Quiet for ${formatSpan(now - entry.lastActivityAt)}${last}`;
  }
  return activeLine(entry, now, describe);
}

function activeLine(entry: AgentActivity, now: number, describe: DescribeStep): string {
  if (entry.summary && now - entry.summary.at < FRESH_SUMMARY_MS) return entry.summary.text;
  if (entry.tool) return withAge(describe(entry.tool), now - entry.tool.since);
  if (entry.lastStep) return describe(entry.lastStep);
  return entry.summary?.text ?? 'Starting';
}

/** A step under a minute old reads alone; an older one says for how long. */
function withAge(step: string, age: number): string {
  return age < 60_000 ? step : `${step} · ${formatSpan(age)}`;
}

/** How long it ran: until it ended, or until now. */
function spanOf(entry: AgentActivity, now: number): number {
  return (entry.endedAt ?? now) - entry.startedAt;
}

/** The one time an item shows, on the right: none before a minute, nor for what never ran. */
export function elapsedLabel(
  entry: AgentActivity,
  state: DisplayState,
  now: number,
): string | null {
  if (state === 'stopped' || state === 'ended' || state === 'up-next') return null;
  const span = spanOf(entry, now);
  return span < 60_000 ? null : formatSpan(span);
}
