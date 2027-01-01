import * as Sentry from '@sentry/electron/renderer';
import { useMessageQueueStore } from '../../stores/message-queue-store';
import { type AgentQueueItem, isInternalQueueItem } from '../queue-utils';

type Main = {
  noteQueued: { mutate: (note: { subChatId: string; text: string; id: string }) => Promise<void> };
  noteUnqueued: { mutate: (note: { subChatId: string; id: string }) => Promise<void> };
};

const isTyped = (item: AgentQueueItem) =>
  !item.source && !item.dispatchTaskId && !isInternalQueueItem(item);

const captured = (telling: Promise<void>) =>
  telling.catch((error) => {
    Sentry.captureException(error, { tags: { surface: 'message-queue' } });
  });

/** Tells main of what the owner writes while the agent is busy, as it is queued: it may take back a
 * yes, and the turn it waits for can still be sending. Also once it waits no longer. */
export function tellOfQueued(main: () => Main): () => void {
  const waiting = new Map<string, string>();
  const look = (queues: Record<string, AgentQueueItem[]>) => {
    const now = new Set<string>();
    for (const [subChatId, queue] of Object.entries(queues))
      for (const { id, message: text } of queue.filter(isTyped)) {
        now.add(id);
        if (waiting.has(id)) continue;
        waiting.set(id, subChatId);
        void captured(main().noteQueued.mutate({ subChatId, text, id }));
      }
    for (const [id, subChatId] of waiting) {
      if (now.has(id)) continue;
      waiting.delete(id);
      void captured(main().noteUnqueued.mutate({ subChatId, id }));
    }
  };
  look(useMessageQueueStore.getState().queues);
  return useMessageQueueStore.subscribe((state) => state.queues, look);
}
