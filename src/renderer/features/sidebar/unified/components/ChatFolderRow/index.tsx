/** ChatFolderRow - one of the owner's folders inside a project, with its chats. Drop a chat anywhere
 * on it to put it in. */

import { useDroppable } from '@dnd-kit/core';
import { Folder, FolderMinus, Pencil } from 'lucide-react';
import { type ReactElement, type ReactNode, useContext, useEffect, useMemo } from 'react';
import type { ChatFolder } from '../../../../../../shared/types/sidebar/chat-folder';
import { DropdownMenuItem } from '../../../../../components/ui/dropdown-menu';
import { cn } from '../../../../../lib/utils';
import type { SidebarTaskStatus } from '../../constants';
import type { ChatItem } from '../../types';
import { getChatFolderKey, getFolderActiveState } from '../../utils';
import { ChatFoldersContext } from '../ChatFolders';
import { FolderRowMeta } from '../FolderRowMeta';
import { RowMenu } from '../RowMenu';
import { TreeItem } from '../TreeItem';

type ChatFolderRowProps = {
  folder: ChatFolder;
  /** Its chats, in the order to show them. */
  chats: ChatItem[];
  renderChat: (chat: ChatItem) => ReactNode;
  isChatOpen: (chatId: string) => boolean;
  chatPaneMap?: Map<string, number>;
  chatTaskStatusByChatId?: Map<string, SidebarTaskStatus>;
};

export function ChatFolderRow({
  folder,
  chats,
  renderChat,
  isChatOpen,
  chatPaneMap,
  chatTaskStatusByChatId,
}: ChatFolderRowProps): ReactElement {
  const {
    isExpanded: isKeyExpanded,
    toggle,
    expand,
    askRename,
    remove,
  } = useContext(ChatFoldersContext);
  const key = getChatFolderKey(folder.id);
  const isExpanded = isKeyExpanded(key);

  // Opens when it comes to hold the open chat or one that needs the owner; a manual collapse sticks.
  const holdsAttention = chats.some(
    (chat) =>
      isChatOpen(chat.id) ||
      chat.hasPendingQuestion ||
      chatTaskStatusByChatId?.get(chat.id) === 'needs_attention',
  );
  useEffect(() => {
    if (holdsAttention) expand(key);
  }, [holdsAttention, expand, key]);

  const { projectId } = folder;
  const dropData = useMemo(
    () => ({ type: 'folder' as const, projectId, folderId: folder.id }),
    [projectId, folder.id],
  );
  const { setNodeRef, isOver } = useDroppable({ id: key, data: dropData });

  return (
    <div
      ref={setNodeRef}
      className={cn('rounded-md', isOver && 'bg-primary/10 ring-1 ring-inset ring-primary/30')}
    >
      <TreeItem
        label={
          <span className="flex min-w-0 items-center gap-2 pl-2">
            <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate" title={folder.name}>
              {folder.name}
            </span>
          </span>
        }
        rightContent={
          chats.length > 0 ? (
            <FolderRowMeta
              isExpanded={isExpanded}
              chats={chats}
              chatPaneMap={chatPaneMap}
              folderState={isExpanded ? null : getFolderActiveState(chats, chatTaskStatusByChatId)}
              totalChats={chats.length}
            />
          ) : undefined
        }
        trailingAction={
          <RowMenu label="Folder actions">
            <DropdownMenuItem onClick={() => askRename(folder)}>
              <Pencil className="h-4 w-4 mr-2" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => remove(folder)}>
              <FolderMinus className="h-4 w-4 mr-2" />
              Remove, keep chats
            </DropdownMenuItem>
          </RowMenu>
        }
        isExpanded={isExpanded}
        onToggle={() => toggle(key)}
        itemId={key}
        chevronInGripColumn
        className="py-1"
      >
        <fieldset aria-label={`${folder.name} chats`} className="min-w-0 pl-4">
          {chats.length > 0 ? (
            chats.map(renderChat)
          ) : (
            <div role="note" className="py-1.5 pl-9 text-xs text-muted-foreground/60 italic">
              Empty. Drag a chat here.
            </div>
          )}
        </fieldset>
      </TreeItem>
    </div>
  );
}
