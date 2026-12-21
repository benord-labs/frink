import { atom, useAtomValue } from 'jotai';
import { memo, useCallback, useMemo, useState } from 'react';
import { formatWorkingLabel } from '../../../../lib/agent-chat/elapsed-time/format-elapsed-time';
import { tickTextContent } from '../../../../lib/agent-chat/work-log/second-tick';
import { providerRetryTextAtomFamily } from '../../../../lib/stores/active-transport-registry';
import {
  useStableStreaming,
  useStreamingStretch,
} from '../../../../lib/agent-chat/work-log/use-stable-streaming';
import { compactingForSubChatAtomFamily, pendingUserQuestionsAtom } from '../../atoms';

type WorkingRowProps = {
  subChatId: string;
  isStreaming: boolean;
};

/** Mounted for one streaming stretch (a turn or a wake burst), so it times from its own mount. */
function WorkingLine({ subChatId }: { subChatId: string }) {
  const [startedAt] = useState(Date.now);
  const isCompacting = useAtomValue(compactingForSubChatAtomFamily(subChatId));
  const retryText = useAtomValue(providerRetryTextAtomFamily(subChatId));
  const isWaiting = useAtomValue(
    useMemo(
      () =>
        atom((get) =>
          [...get(pendingUserQuestionsAtom).values()].some(
            (question) => question.subChatId === subChatId,
          ),
        ),
      [subChatId],
    ),
  );
  const timerRef = useCallback(
    (node: HTMLSpanElement | null) =>
      node ? tickTextContent(node, (nowMs) => formatWorkingLabel(nowMs - startedAt)) : undefined,
    [startedAt],
  );
  if (isWaiting) return <span>Waiting for you</span>;
  if (isCompacting) return <span>Compacting…</span>;
  return (
    <span>
      <span ref={timerRef} />
      {retryText && ` · ${retryText}`}
    </span>
  );
}

/** The one "Working for 12s" line under a streaming turn; its timer ticks without re-rendering. */
export const WorkingRow = memo(function WorkingRow({ subChatId, isStreaming }: WorkingRowProps) {
  const isShown = useStableStreaming(isStreaming);
  const stretch = useStreamingStretch(isStreaming);
  if (!isShown) return null;
  return (
    <div data-working-row className="px-2 text-sm leading-6 text-muted-foreground tabular-nums">
      <WorkingLine key={stretch} subChatId={subChatId} />
    </div>
  );
});
