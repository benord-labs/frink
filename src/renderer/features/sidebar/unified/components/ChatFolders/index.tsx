/** What a sidebar row needs to show and change the owner's chat folders, and the one name dialog. */

import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';
import type { ChatFolder } from '../../../../../../shared/types/sidebar/chat-folder';
import { RenameDialog } from '../../../../../components/rename-dialog';
import type { useChatFolders } from '../../../../../lib/hooks/sidebar-chat-folders/use-chat-folders';
import { getChatFolderKey } from '../../utils';

type ChatFoldersValue = {
  /** The folders a chat of this project can go in: every one under the project's sidebar row. */
  foldersOf: (projectId: string | null) => ChatFolder[];
  isExpanded: (key: string) => boolean;
  toggle: (key: string) => void;
  expand: (key: string) => void;
  file: (chatId: string, folderId: string | null) => void;
  /** Asks for a name, then makes the folder, with `chatId` in it when given. */
  askNew: (projectId: string | null, chatId?: string) => void;
  askRename: (folder: ChatFolder) => void;
  remove: (folder: ChatFolder) => void;
};

const nothing = () => {};

export const ChatFoldersContext = createContext<ChatFoldersValue>({
  foldersOf: () => [],
  isExpanded: () => false,
  toggle: nothing,
  expand: nothing,
  file: nothing,
  askNew: nothing,
  askRename: nothing,
  remove: nothing,
});

/** The folder the name dialog is open for: a new one, or one that is there. */
type Asked = { projectId: string | null; chatIds: string[] } | ChatFolder;

type ChatFoldersProviderProps = Pick<ChatFoldersValue, 'isExpanded' | 'toggle' | 'expand'> & {
  chatFolders: Pick<
    ReturnType<typeof useChatFolders>,
    'folders' | 'create' | 'rename' | 'file' | 'remove'
  >;
  isSameProject: (a: string | null, b: string | null) => boolean;
  children: ReactNode;
};

export function ChatFoldersProvider({
  chatFolders: { folders, create, rename, file, remove },
  isSameProject,
  isExpanded,
  toggle,
  expand,
  children,
}: ChatFoldersProviderProps): ReactElement {
  const [asked, setAsked] = useState<Asked | null>(null);
  const value = useMemo<ChatFoldersValue>(
    () => ({
      foldersOf: (projectId) => folders.filter((f) => isSameProject(f.projectId, projectId)),
      isExpanded,
      toggle,
      expand,
      file: (chatId, folderId) => {
        void file([chatId], folderId);
        if (folderId) expand(getChatFolderKey(folderId));
      },
      askNew: (projectId, chatId) => setAsked({ projectId, chatIds: chatId ? [chatId] : [] }),
      askRename: setAsked,
      remove: (folder) => void remove(folder),
    }),
    [folders, isSameProject, isExpanded, toggle, expand, file, remove],
  );

  const folderToRename = asked && 'id' in asked ? asked : null;
  const save = useCallback(
    async (name: string) => {
      if (!asked) return;
      if ('id' in asked) await rename(asked.id, name);
      else expand(getChatFolderKey(await create(asked.projectId, name, asked.chatIds)));
    },
    [asked, rename, create, expand],
  );

  return (
    <ChatFoldersContext.Provider value={value}>
      {children}
      <RenameDialog
        isOpen={asked !== null}
        onClose={() => setAsked(null)}
        onSave={save}
        currentName={folderToRename?.name ?? ''}
        title={folderToRename ? 'Rename folder' : 'New folder for chats'}
        placeholder="Folder name"
      />
    </ChatFoldersContext.Provider>
  );
}
