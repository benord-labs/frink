import { asc, eq, inArray, sql } from 'drizzle-orm';
import { isSameCodebase } from '../../../../../shared/lib/project-codebase';
import type { getDatabase } from '../../index';
import { type Chat, chats, projects } from '../../schema';
import { inChatLists } from '../../schema/bot-jobs';
import { chatFolderMembers, chatFolders } from '../../schema/chat-folders';

type Db = ReturnType<typeof getDatabase>;

/** Every folder, A to Z, with the ids of its listed chats, and those chats' rows. */
export function listChatFolders(db: Db) {
  const filed: Array<{ folderId: string; chat: Chat }> = db
    .select({ folderId: chatFolderMembers.folderId, chat: chats })
    .from(chatFolderMembers)
    .innerJoin(chats, eq(chats.id, chatFolderMembers.chatId))
    .where(inChatLists)
    .all();
  const folders = db
    .select()
    .from(chatFolders)
    .orderBy(sql`${chatFolders.name} collate nocase`, asc(chatFolders.id))
    .all()
    .map((folder) => ({
      ...folder,
      chatIds: filed.flatMap((row) => (row.folderId === folder.id ? [row.chat.id] : [])),
    }));
  return { folders, chats: filed.map((row) => row.chat) };
}

/** The chats that may go in a folder: those of its own project, any clone of it included. A caller's
 * idea of where a chat is can be old, so this is read where the filing is written. */
function chatsOfFolderProject(db: Db, chatIds: string[], folderId: string): string[] {
  const folder = db.select().from(chatFolders).where(eq(chatFolders.id, folderId)).get();
  if (!folder) throw new Error('This folder is no longer there.');
  const allProjects = db.select().from(projects).all();
  return db
    .select({ id: chats.id, projectId: chats.projectId })
    .from(chats)
    .where(inArray(chats.id, chatIds))
    .all()
    .filter((chat) => isSameCodebase(allProjects, chat.projectId, folder.projectId))
    .map((chat) => chat.id);
}

/** Puts chats in a folder of their project, out of any other; null leaves them loose in it. */
export function fileChats(db: Db, chatIds: string[], folderId: string | null): void {
  if (chatIds.length === 0) return;
  if (folderId === null) {
    db.delete(chatFolderMembers).where(inArray(chatFolderMembers.chatId, chatIds)).run();
    return;
  }
  const fitting = chatsOfFolderProject(db, chatIds, folderId);
  if (fitting.length === 0) return;
  db.insert(chatFolderMembers)
    .values(fitting.map((chatId) => ({ chatId, folderId })))
    .onConflictDoUpdate({ target: chatFolderMembers.chatId, set: { folderId } })
    .run();
}

export function createChatFolder(
  db: Db,
  input: { projectId: string | null; name: string; chatIds: string[] },
): string {
  return db.transaction(() => {
    const { projectId, name } = input;
    const { id } = db.insert(chatFolders).values({ projectId, name }).returning().get();
    fileChats(db, input.chatIds, id);
    return id;
  });
}

export function renameChatFolder(db: Db, id: string, name: string): void {
  db.update(chatFolders).set({ name }).where(eq(chatFolders.id, id)).run();
}

/** Removes the folder alone: its chats stay, loose in their project. */
export function removeChatFolder(db: Db, id: string): void {
  db.delete(chatFolders).where(eq(chatFolders.id, id)).run();
}

/** A fork starts in the folder of the chat it came from. Runs inside the fork. */
export function copyChatFolder(db: Db, fromChatId: string, toChatId: string): void {
  const from = eq(chatFolderMembers.chatId, fromChatId);
  const source = db.select().from(chatFolderMembers).where(from).get();
  if (source) fileChats(db, [toChatId], source.folderId);
}
