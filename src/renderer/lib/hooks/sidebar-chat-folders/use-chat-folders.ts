import { useCallback, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import type { ChatFolder } from '../../../../shared/types/sidebar/chat-folder';
import { trpc } from '../../trpc';

type FolderQuery = ReturnType<typeof trpc.useUtils>['chatFolders']['list'];
type FolderList = NonNullable<ReturnType<FolderQuery['getData']>>;

const NO_FOLDERS: FolderList = { folders: [], chats: [] };

/** The owner's chat folders, the rows of the chats in them, and the changes to them. `showLoose` gets
 * the rows that left a folder: for an old chat, this list was the only one that held it. */
export function useChatFolders({
  hideFlowChats,
  pollMs,
  showLoose,
}: {
  hideFlowChats: boolean;
  pollMs: number;
  showLoose: (rows: FolderList['chats']) => void;
}) {
  const utils = trpc.useUtils();
  // tRPC hands out new `utils.*` objects on most renders. Behind a ref, the callbacks below keep their
  // identity, and the chat rows that get them keep their memo.
  const query = useRef(utils.chatFolders.list);
  query.current = utils.chatFolders.list;
  const { data } = trpc.chatFolders.list.useQuery(undefined, { refetchInterval: pollMs });
  const { folders, chats } = data ?? NO_FOLDERS;
  const rows = useMemo(
    () => (hideFlowChats ? chats.filter((chat) => !chat.taskId) : chats),
    [chats, hideFlowChats],
  );

  const change = {
    // A poll already on its way would put the old list back.
    onMutate: () => query.current.cancel(),
    onSuccess: (next: FolderList) =>
      query.current.setData(undefined, { folders: next.folders, chats: next.chats }),
    onError: (error: { message: string }) =>
      toast.error("Couldn't change the folder", { description: error.message }),
  };
  const { mutateAsync: createFolder } = trpc.chatFolders.create.useMutation(change);
  const { mutateAsync: renameFolder } = trpc.chatFolders.rename.useMutation(change);
  const { mutateAsync: removeFolder } = trpc.chatFolders.remove.useMutation(change);
  const { mutateAsync: fileInFolder } = trpc.chatFolders.file.useMutation(change);

  /** Resolves to the new folder's id. Rejects after the toast, so the dialog stays open. */
  const create = useCallback(
    async (projectId: string | null, name: string, chatIds: string[] = []) =>
      (await createFolder({ projectId, name, chatIds })).createdId,
    [createFolder],
  );
  const rename = useCallback(
    async (id: string, name: string) => void (await renameFolder({ id, name })),
    [renameFolder],
  );

  /** Puts chats in a folder, or takes them out of theirs (null). Never rejects. */
  const file = useCallback(
    async (chatIds: string[], folderId: string | null) => {
      const before = query.current.getData() ?? NO_FOLDERS;
      const folderOf = (chatId: string) =>
        before.folders.find((folder) => folder.chatIds.includes(chatId))?.id ?? null;
      const moving = chatIds.filter((chatId) => folderOf(chatId) !== folderId);
      if (moving.length === 0) return;
      const filed = await fileInFolder({ chatIds: moving, folderId }).catch(() => null);
      if (filed && folderId === null) {
        showLoose(before.chats.filter((chat) => moving.includes(chat.id)));
      }
    },
    [fileInFolder, showLoose],
  );

  /** Removes the folder alone. Its chats stay in the project, and Undo puts them back in it. */
  const remove = useCallback(
    async ({ id, projectId, name }: ChatFolder) => {
      const before = query.current.getData() ?? NO_FOLDERS;
      const chatIds = before.folders.find((folder) => folder.id === id)?.chatIds ?? [];
      const removed = await removeFolder({ id }).catch(() => null);
      if (!removed) return;
      showLoose(before.chats.filter((chat) => chatIds.includes(chat.id)));
      toast.success(`Removed the folder "${name}"`, {
        description: chatIds.length > 0 ? 'Its chats are still in the project.' : undefined,
        action: {
          label: 'Undo',
          onClick: () => void create(projectId, name, chatIds).catch(() => null),
        },
      });
    },
    [removeFolder, showLoose, create],
  );

  /** Drops chats that are gone at once, before the next poll. */
  const forget = useCallback(
    (chatIds: readonly string[]) =>
      query.current.setData(
        undefined,
        (prev) => prev && { ...prev, chats: prev.chats.filter((c) => !chatIds.includes(c.id)) },
      ),
    [],
  );

  return { folders, rows, create, rename, file, remove, forget };
}
