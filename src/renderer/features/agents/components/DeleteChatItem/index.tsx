import { Trash2 } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { requestChatDelete } from '@/lib/hooks/sidebar-delete-confirm/chat-delete-request';
import { trpc } from '@/lib/trpc';

type DeleteChatItemProps = {
  /** A pane with no chat yet passes an id no chat has. */
  chatId: string;
  /** Draws a line above, when other items come first. */
  hasSeparator?: boolean;
};

/** Deletes the chat, after the sidebar's confirmation. Nothing for the bot's chat or an empty pane. */
export function DeleteChatItem({ chatId, hasSeparator = false }: DeleteChatItemProps) {
  const { data: chat } = trpc.chats.get.useQuery({ id: chatId });
  if (!chat || chat.isBot) return null;
  return (
    <>
      {hasSeparator && <DropdownMenuSeparator />}
      <DropdownMenuItem
        onClick={(e) => e.stopPropagation()}
        onSelect={() => requestChatDelete({ chatId, chatName: chat.name })}
        className="text-destructive data-highlighted:text-destructive"
      >
        <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
        Delete chat permanently
      </DropdownMenuItem>
    </>
  );
}
