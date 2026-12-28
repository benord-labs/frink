import type { PageLogDrain } from './page-log';

const SNAPSHOT_MAX_CHARS = 20_000;
const DELTA_MAX_CHARS = 2_000;

/** The most characters a snapshot shows of one text and of one field's value. */
export type TextLimits = { name: number; value: number };
export const SHORT_TEXT: TextLimits = { name: 100, value: 200 };
export const FULL_TEXT: TextLimits = { name: 4_000, value: 4_000 };

/** Text on one line, cut with an ellipsis past `max` characters. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export type CappedSnapshot = {
  text: string;
  truncated: boolean;
  /** 'interactive' when the compact tree was too big and only actionable elements are shown. */
  mode: 'compact' | 'interactive';
};

type CutText = { text: string; omittedLines: number };

/** Cuts at a line boundary, keeping at most `max` characters. */
function cutAtLine(text: string, max: number): CutText {
  if (text.length <= max) return { text, omittedLines: 0 };
  const lines = text.split('\n');
  let used = 0;
  let kept = 0;
  while (kept < lines.length && used + lines[kept].length + 1 <= max)
    used += lines[kept++].length + 1;
  return { text: lines.slice(0, kept).join('\n'), omittedLines: lines.length - kept };
}

const TAIL_RESERVE = 80;
const INTERACTIVE_NOTE = '(page too large: interactive elements only)\n';

function moreLinesTail(lines: number): string {
  return `… ${lines} more lines; use scopeRef or query to see them`;
}

/** Compact first; past the cap, interactive-only; past it again, cut at a line with a tail. */
export function capSnapshot(
  compact: string,
  interactive: (() => string) | null,
  max = SNAPSHOT_MAX_CHARS,
): CappedSnapshot {
  if (compact.length <= max) return { text: compact, truncated: false, mode: 'compact' };
  const fallback = interactive?.();
  const mode = fallback === undefined ? 'compact' : 'interactive';
  const full = fallback === undefined ? compact : `${INTERACTIVE_NOTE}${fallback}`;
  if (full.length <= max) return { text: full, truncated: true, mode };
  const cut = cutAtLine(full, max - TAIL_RESERVE);
  return { text: `${cut.text}\n${moreLinesTail(cut.omittedLines)}`, truncated: true, mode };
}

/** Snapshot lines containing `query` (case-insensitive), with their ancestor lines for context. */
function filterLines(lines: readonly string[], query: string): string[] {
  const needle = query.toLowerCase();
  const keep = new Set<number>();
  const ancestors: number[] = [];
  lines.forEach((line, i) => {
    const depth = (line.length - line.trimStart().length) / 2;
    ancestors.length = depth;
    if (line.toLowerCase().includes(needle)) for (const index of [...ancestors, i]) keep.add(index);
    ancestors[depth] = i;
  });
  return lines.filter((_, i) => keep.has(i));
}

function emptyText(mode: CappedSnapshot['mode'], query?: string): string {
  if (query) return `(nothing matches ${JSON.stringify(query)})`;
  return mode === 'interactive' ? '(no interactive elements)' : '(empty page)';
}

/** Snapshot lines as text, narrowed to `query` when given, or a note when nothing is left. */
export function linesToText(
  lines: readonly string[],
  mode: CappedSnapshot['mode'],
  query?: string,
): string {
  const shown = query ? filterLines(lines, query) : lines;
  return shown.length ? shown.join('\n') : emptyText(mode, query);
}

/** The lines a snapshot gained since the previous one, for an action result. */
export function formatDelta(added: readonly string[], removed: number): string | null {
  if (!added.length && !removed) return null;
  const cut = cutAtLine(added.join('\n'), DELTA_MAX_CHARS);
  const more = cut.omittedLines
    ? `\n… ${cut.omittedLines} more new lines; call browser_snapshot`
    : '';
  const header = `Page changed (+${added.length} lines, -${removed}):`;
  return added.length ? `${header}\n${cut.text}${more}` : header;
}

export function formatLog(drain: PageLogDrain): string | null {
  if (!drain.entries.length) return null;
  const lines = drain.entries.map(
    (item) => `- ${item.kind}: ${item.text}${item.repeat > 1 ? ` (x${item.repeat})` : ''}`,
  );
  const earlier = drain.omitted ? ` (+${drain.omitted} earlier omitted)` : '';
  return `New page errors${earlier}:\n${lines.join('\n')}`;
}
