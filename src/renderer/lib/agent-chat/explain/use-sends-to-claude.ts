import { answersOneShots } from '../../../../shared/lib/ai-providers';
import { trpc } from '../../trpc';

/** Whether another company's agent runs this chat, so explaining it sends its text to Claude. */
export function useSendsToClaude(chatId: string): boolean {
  // Moving the chat to another login refreshes this, so the many buttons asking need not.
  const { data } = trpc.chats.get.useQuery({ id: chatId }, { staleTime: Infinity });
  return data ? !answersOneShots(data.provider) : false;
}
