import { toast } from 'sonner';
import { hasActiveTransport } from '../../../../../../lib/stores/active-transport-registry';
import { trpcClient } from '../../../../../../lib/trpc';
import { agentChatStore } from '../../../../stores/agent-chat-store';

type Turn = { chatId: string; subChatId: string; stop: () => Promise<void> | void };

/** Stops the sub-agents a tab started, which wakes nobody. */
export async function stopSubAgents(subChatId: string): Promise<void> {
  try {
    await trpcClient.subAgents.stopStartedBy.mutate({ subChatId });
  } catch (error) {
    const description = error instanceof Error ? error.message : undefined;
    toast.error('Could not stop its sub-agents', { description });
  }
}

/** Ends the turn a chat is on, only to make way for a message: its sub-agents work on. */
export async function interruptTurn({ chatId, subChatId, stop }: Turn): Promise<void> {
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

/** The owner's own Stop: ends the turn, and what the sub-agents of this chat are doing. */
export async function stopTurn(turn: Turn): Promise<void> {
  await interruptTurn(turn);
  await stopSubAgents(turn.subChatId);
}
