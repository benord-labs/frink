import { z } from 'zod';
import { getDatabase } from '../../../../db';
import {
  createChatFolder,
  fileChats,
  listChatFolders,
  removeChatFolder,
  renameChatFolder,
} from '../../../../db/repos/chat-folders';
import { publicProcedure, router } from '../../../index';
import { withBatchIds } from '../list';
import { mapLocalChatResponse } from '../map-chat-response';

const idSchema = z.string().min(1);
const nameSchema = z.string().trim().min(1);

/** The folders and the rows of every chat in one, so a quiet chat never drops out of its folder. */
async function readFolders() {
  const { folders, chats } = listChatFolders(getDatabase());
  return { folders, chats: await withBatchIds(chats.map(mapLocalChatResponse)) };
}

/** Folders the owner makes inside a project to group its chats. Each change answers with the new list. */
export const chatFoldersRouter = router({
  list: publicProcedure.query(readFolders),

  create: publicProcedure
    .input(
      z.object({
        projectId: idSchema.nullable(),
        name: nameSchema,
        chatIds: z.array(idSchema).default([]),
      }),
    )
    .mutation(async ({ input }) => {
      const createdId = createChatFolder(getDatabase(), input);
      return { ...(await readFolders()), createdId };
    }),

  rename: publicProcedure
    .input(z.object({ id: idSchema, name: nameSchema }))
    .mutation(({ input }) => {
      renameChatFolder(getDatabase(), input.id, input.name);
      return readFolders();
    }),

  remove: publicProcedure.input(z.object({ id: idSchema })).mutation(({ input }) => {
    removeChatFolder(getDatabase(), input.id);
    return readFolders();
  }),

  file: publicProcedure
    .input(z.object({ chatIds: z.array(idSchema), folderId: idSchema.nullable() }))
    .mutation(({ input }) => {
      fileChats(getDatabase(), input.chatIds, input.folderId);
      return readFolders();
    }),
});
