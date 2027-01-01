import { useCallback } from 'react';
import { formatWorkedLabel } from '../../../../../shared/lib/elapsed-time/format-elapsed-time';
import { tickTextContent } from '../../../../lib/agent-chat/work-log/second-tick';

type WorkedLabelProps = {
  durationMs: number | undefined;
  startedAt: number | undefined;
  /** The chat still waits on background work this turn started. */
  continuing: boolean;
  /** What the turn did to files: "changed 3 files", or empty. */
  changed: string;
};

/** A turn's "Worked for 2m" line, which keeps counting while its background work runs. */
export function WorkedLabel({ durationMs, startedAt, continuing, changed }: WorkedLabelProps) {
  const tick = useCallback(
    (node: HTMLSpanElement | null) =>
      node && startedAt !== undefined
        ? tickTextContent(node, (nowMs) => formatWorkedLabel(nowMs - startedAt, true, changed))
        : undefined,
    [startedAt, changed],
  );
  if (continuing && startedAt !== undefined) return <span ref={tick} />;
  return formatWorkedLabel(durationMs, continuing, changed);
}
