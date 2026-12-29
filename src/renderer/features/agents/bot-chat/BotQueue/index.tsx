import type { ReactNode } from 'react';
import { useBotLook } from '@/lib/bot/bot-chat';
import { useBotWork } from '@/lib/bot/use-bot-work';
import type { QueuedJob } from '../../../../../shared/lib/bot/queue';
import { AgentQueueIndicator } from '../../ui/agent-queue-indicator';

type Props = {
  chatId: string;
  /** From `useBotQueue`. */
  jobs: QueuedJob[];
};

/** It takes them in turn, so they can only be removed. */
function Queue({ chatId, jobs }: Props): ReactNode {
  const name = useBotLook(chatId)?.name;
  const { stop } = useBotWork();
  const timestamp = new Date();
  const queue = jobs.map(({ id, words }) => ({
    id,
    message: words,
    timestamp,
    status: 'pending' as const,
  }));
  return <AgentQueueIndicator queue={queue} owner={name} onRemoveItem={stop} />;
}

/** What the bot does next, on its message box. Nothing when nothing waits. */
export function BotQueue(props: Props): ReactNode {
  return props.jobs.length > 0 && <Queue {...props} />;
}
