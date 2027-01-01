import { useAtomValue, useSetAtom } from 'jotai';
import { navigateToAgentChatAtom, splitViewAtom } from '../../atoms';
import { selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { trpc } from '../../trpc';

/** The chat that asks, when no pane shows it: its card comes up over whichever chat is open. */
export function useUnseenAskingChat(chatId = '') {
  const openChatId = useAtomValue(selectedAgentChatIdAtom);
  const panes = useAtomValue(splitViewAtom);
  const open = useSetAtom(navigateToAgentChatAtom);
  const isSeen = chatId === openChatId || panes.chatIds.includes(chatId);
  const { data } = trpc.chats.get.useQuery({ id: chatId }, { enabled: chatId !== '' && !isSeen });
  return data?.name && !isSeen ? { name: data.name, onOpen: () => open(chatId) } : undefined;
}
