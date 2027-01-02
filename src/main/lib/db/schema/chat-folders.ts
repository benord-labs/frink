import { sql } from 'drizzle-orm';
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createId } from '../utils';
import { chats, projects } from './index';

/** A folder the owner made inside a project (null = General Chats) to group its chats. */
export const chatFolders = sqliteTable('chat_folders', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => createId()),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
});

/** Which folder a chat is in; no row = loose in its project. Apart from `chats`, so filing one never
 * counts as activity in it. */
export const chatFolderMembers = sqliteTable(
  'chat_folder_members',
  {
    chatId: text('chat_id')
      .primaryKey()
      .references(() => chats.id, { onDelete: 'cascade' }),
    folderId: text('folder_id')
      .notNull()
      .references(() => chatFolders.id, { onDelete: 'cascade' }),
  },
  (table) => [index('chat_folder_members_folder_idx').on(table.folderId)],
);

/** A `chats` filter: the chat is in no folder. */
export const notInAFolder = sql`not exists (select 1 from ${chatFolderMembers} where ${chatFolderMembers.chatId} = ${chats.id})`;
