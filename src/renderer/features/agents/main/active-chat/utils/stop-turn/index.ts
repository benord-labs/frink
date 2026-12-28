import { toast } from 'sonner';
import { hasActiveTransport } from '../../../../../../lib/stores/active-transport-registry';
import { trpcClient } from '../../../../../../lib/trpc';
import { agentChatStore } from '../../../../stores/agent-chat-store';

type Turn = { chatId: string; subChatId: string; stop: () => Promise<void> | void };

/** Stops the turn a chat is on, as the owner asked. */
export async function stopTurn({ chatId, subChatId, stop }: Turn): Promise<void> {
  // Mark as manually aborted to prevent completion sound
  agentChatStore.setManuallyAborted(subChatId, true);
  const transportOwned = hasActiveTransport(subChatId);
  await stop();
  // A recovered run has no useChat AbortSignal: only the observer lane asks main to stop.
  if (transportOwned) return;
  try {
    const stopped = await trpcClient.socket.sendStop.mutate({ chatId, subChatId });
    if (!stopped.success) throw new Error(stopped.reason);
  } catch (error) {
    const description = error instanceof Error ? error.message : undefined;
    toast.error('Could not stop the recovered run', { description });
  }
}
