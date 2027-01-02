import type { ReactElement } from 'react';
import { useUnseenAskingChat } from '../../../lib/agent-chat/asking-chat/use-unseen-asking-chat';

type Props = {
  chatId: string | undefined;
  /** What the sub-agent that asks is called; absent when an ordinary chat asks. */
  subAgentTitle: string | undefined;
};

/** Which sub-agent or chat asks, and the way to that chat; nothing when it is already on screen. */
export function WhoAsks({ chatId, subAgentTitle }: Props): ReactElement | null {
  const chat = useUnseenAskingChat(subAgentTitle ? undefined : chatId);
  if (subAgentTitle)
    return (
      <p className="truncate text-xs text-muted-foreground" title={subAgentTitle}>
        Sub-agent: {subAgentTitle}
      </p>
    );
  if (!chat) return null;
  return (
    <p className="truncate text-xs text-muted-foreground">
      In{' '}
      <button
        type="button"
        className="cursor-pointer underline decoration-foreground/25 underline-offset-2 hover:text-foreground"
        title={`Open ${chat.name}`}
        onClick={chat.onOpen}
      >
        {chat.name}
      </button>
    </p>
  );
}
