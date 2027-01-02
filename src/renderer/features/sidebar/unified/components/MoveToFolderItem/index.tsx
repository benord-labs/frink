/** "Move to folder" in a chat's "…" menu: the folders of its project, a new one, or none. */

import { Check, Folder, FolderInput, FolderMinus, FolderPlus } from 'lucide-react';
import { type ReactElement, useContext } from 'react';
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '../../../../../components/ui/dropdown-menu';
import { ChatFoldersContext } from '../ChatFolders';

type MoveToFolderItemProps = { chatId: string; projectId: string | null };

export function MoveToFolderItem({ chatId, projectId }: MoveToFolderItemProps): ReactElement {
  const { foldersOf, file, askNew } = useContext(ChatFoldersContext);
  const folders = foldersOf(projectId);
  const current = folders.find((folder) => folder.chatIds.includes(chatId));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <FolderInput className="h-4 w-4 mr-2" />
        Move to folder
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {folders.map((folder) => (
          <DropdownMenuItem
            key={folder.id}
            disabled={folder === current}
            onClick={() => file(chatId, folder.id)}
          >
            <Folder className="h-4 w-4 mr-2 shrink-0" />
            <span className="truncate">{folder.name}</span>
            {folder === current && (
              <Check className="ml-auto h-4 w-4" aria-label="In this folder" />
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={() => askNew(projectId, chatId)}>
          <FolderPlus className="h-4 w-4 mr-2" />
          New folder
        </DropdownMenuItem>
        {current && (
          <DropdownMenuItem onClick={() => file(chatId, null)}>
            <FolderMinus className="h-4 w-4 mr-2" />
            Remove from folder
          </DropdownMenuItem>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
