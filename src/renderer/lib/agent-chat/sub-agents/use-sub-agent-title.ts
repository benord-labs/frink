import { trpc } from '../../trpc';

/** What the sub-agent that asks is called; undefined when an ordinary chat asks. */
export function useSubAgentTitle(chatId = ''): string | undefined {
  const { data } = trpc.subAgents.byChat.useQuery({ chatId }, { enabled: chatId !== '' });
  return data?.title;
}
