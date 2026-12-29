/** A message's compact work log: consecutive tool steps fold into one run row, while text and
 * standalone parts (cards the user must see or act on) render on their own. */

import { HIDDEN_STEPS } from '../../../../shared/lib/work-log/step-words';

type WorkLogPart = { type: string; text?: string; toolCallId?: string };

/** A part with its position in the message, which cards key their per-part state by. */
export type IndexedPart<P> = { index: number; part: P };

export type WorkLogSegment<P> =
  | { kind: 'run'; key: string; entries: IndexedPart<P>[] }
  | ({ kind: 'part' } & IndexedPart<P>);

/** Bookkeeping parts with nothing to show, which therefore never break a run either. */
const HIDDEN_PART_TYPES: ReadonlySet<string> = new Set([
  'step-start',
  ...[...HIDDEN_STEPS].map((name) => `tool-${name}`),
]);

function isHidden(part: WorkLogPart, nestedToolIds: ReadonlySet<string>): boolean {
  if (HIDDEN_PART_TYPES.has(part.type)) return true;
  // A subagent's own steps render inside its card, never in the timeline.
  if (part.toolCallId && nestedToolIds.has(part.toolCallId)) return true;
  return part.type === 'text' && !part.text?.trim();
}

export function segmentWorkLog<P extends WorkLogPart>(
  entries: readonly IndexedPart<P>[],
  nestedToolIds: ReadonlySet<string>,
  isStandalone: (part: P, index: number) => boolean,
): WorkLogSegment<P>[] {
  const segments: WorkLogSegment<P>[] = [];
  let run: IndexedPart<P>[] | null = null;
  for (const entry of entries) {
    if (isHidden(entry.part, nestedToolIds)) continue;
    if (!entry.part.type.startsWith('tool-') || isStandalone(entry.part, entry.index)) {
      run = null;
      segments.push({ kind: 'part', ...entry });
    } else if (run) {
      run.push(entry);
    } else {
      run = [entry];
      // Keyed by its first step, so an expanded run stays open while it grows.
      const key = entry.part.toolCallId ?? `run-${entry.index}`;
      segments.push({ kind: 'run', key, entries: run });
    }
  }
  return segments;
}

/** A run's newest unfinished step, or undefined once it is done. Any step counts, since steps run in
 * parallel; it reads from the end, so a run whose newest step is streaming costs one check. */
export function newestPending<P>(
  entries: readonly IndexedPart<P>[],
  isPending: (part: P) => boolean,
): P | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (isPending(entries[i].part)) return entries[i].part;
  }
  return undefined;
}
