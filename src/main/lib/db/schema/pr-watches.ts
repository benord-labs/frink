import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createId } from '../utils';
import { chats, subChats } from './index';

// `pending`: just linked, waiting for a read that shows the PR is the chat's own (hidden until then).
const PR_WATCH_STATUSES = ['pending', 'watching', 'paused', 'stopped', 'ended'] as const;
export type PrWatchStatus = (typeof PR_WATCH_STATUSES)[number];

/** A PR Frink watches for the chat that opened it (migration 0119); one watcher per PR, newest last.
 * `state` is what the agent was told, `snapshot` what the UI shows (both JSON). */
export const prWatches = sqliteTable(
  'pr_watches',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => createId()),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    subChatId: text('sub_chat_id')
      .notNull()
      .references(() => subChats.id, { onDelete: 'cascade' }),
    prUrl: text('pr_url').notNull().unique(),
    status: text('status', { enum: PR_WATCH_STATUSES }).notNull(),
    state: text('state').notNull(),
    snapshot: text('snapshot'),
  },
  (table) => [index('pr_watches_chat_idx').on(table.chatId)],
);
