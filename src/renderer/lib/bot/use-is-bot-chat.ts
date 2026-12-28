import { trpc } from '../trpc';

/** Whether a chat is the bot's: only the bot writes there, and it stays out of the owner's lists. */
export function useIsBotChat(chatId: string | null): boolean {
  const { data } = trpc.chats.get.useQuery({ id: chatId ?? '' }, { enabled: !!chatId });
  return data?.isBot ?? false;
}
