import { atom, useAtomValue } from 'jotai';
import { memo, useCallback, useMemo, useState } from 'react';
import { formatWorkingLabel } from '../../../../../shared/lib/elapsed-time/format-elapsed-time';
import { tickTextContent } from '../../../../lib/agent-chat/work-log/second-tick';
import {
  providerRetryTextAtomFamily,
  runStartedAtAtomFamily,
} from '../../../../lib/stores/active-transport-registry';
import {
  useStableStreaming,
  useStreamingStretch,
} from '../../../../lib/agent-chat/work-log/use-stable-streaming';
import { permissionSubChatIdsAtom } from '../../../../lib/atoms/permission-sub-chats';
import { useBotColour } from '../../../../lib/bot/bot-chat';
import { compactingForSubChatAtomFamily, pendingUserQuestionsAtom } from '../../atoms';
import { BotTyping } from '../../bot-chat/BotTyping';
import { messageAtomFamily } from '../../stores/message-store';

type WorkingRowProps = {
  subChatId: string;
  /** The message being written, once there is one. */
  messageId?: string;
  isStreaming: boolean;
};

/** Times from the earliest start known: this row's mount (before main reports the run), the run's
 * own start (a chat reopened mid-run), or the turn a wake burst carries on, from its message. */
function WorkingLine({ subChatId, messageId = '' }: Omit<WorkingRowProps, 'isStreaming'>) {
  const [mountedAt] = useState(Date.now);
  const turnStartedAt = useAtomValue(
    useMemo(
      () => atom((get) => get(messageAtomFamily(messageId))?.metadata?.startedAt),
      [messageId],
    ),
  );
  const runStartedAt = useAtomValue(runStartedAtAtomFamily(subChatId));
  const startedAt = Math.min(mountedAt, runStartedAt ?? mountedAt, turnStartedAt ?? mountedAt);
  const isCompacting = useAtomValue(compactingForSubChatAtomFamily(subChatId));
  const retryText = useAtomValue(providerRetryTextAtomFamily(subChatId));
  const isWaiting = useAtomValue(
    useMemo(
      () =>
        atom(
          (get) =>
            get(permissionSubChatIdsAtom).includes(subChatId) ||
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
export const WorkingRow = memo(function WorkingRow({
  subChatId,
  messageId,
  isStreaming,
}: WorkingRowProps) {
  const isShown = useStableStreaming(isStreaming);
  const stretch = useStreamingStretch(isStreaming);
  const isBotHome = useBotColour() !== null;
  if (!isShown) return null;
  if (isBotHome) return <BotTyping messageId={messageId} />;
  return (
    <div data-working-row className="px-2 text-sm leading-6 text-muted-foreground tabular-nums">
      <WorkingLine key={stretch} subChatId={subChatId} messageId={messageId} />
    </div>
  );
});
