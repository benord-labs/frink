import { useAtomValue } from 'jotai';
import { splitViewAtom } from '../../atoms';
import { selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { useIsMobile } from '../../hooks/use-mobile';
import { trpc } from '../../trpc';

/** The chat that asks, when no pane shows it: its card comes up over whichever chat is open. */
export function useUnseenAskingChat(chatId = '') {
  const openChatId = useAtomValue(selectedAgentChatIdAtom);
  const { chatIds: panes } = useAtomValue(splitViewAtom);
  const isNarrow = useIsMobile();
  const { mutate: open } = trpc.brief.openTarget.useMutation();
  // Split view leaves the selected chat as it was, so there only its panes say what is on screen.
  const isSplit = !isNarrow && panes.length >= 2;
  const isSeen = isSplit ? panes.includes(chatId) : chatId === openChatId;
  const { data } = trpc.chats.get.useQuery({ id: chatId }, { enabled: chatId !== '' && !isSeen });
  return data?.name && !isSeen ? { name: data.name, onOpen: () => open({ chatId }) } : undefined;
}
