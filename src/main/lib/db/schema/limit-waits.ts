import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { subChats } from './index';

/** One row per chat tab stopped at its plan's usage limit (migration 0120), tied to the turn that
 * hit it by its reply and the message it came after. Deleting the tab cascades. */
export const limitWaits = sqliteTable(
  'limit_waits',
  {
    subChatId: text('sub_chat_id')
      .primaryKey()
      .references(() => subChats.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    limitKey: text('limit_key').notNull(),
    account: text('account'),
    messageId: text('message_id').notNull(),
    afterId: text('after_id').notNull(),
    resetsAt: integer('resets_at'),
    resumeAt: integer('resume_at'),
    armed: integer('armed', { mode: 'boolean' }).notNull().default(false),
    attempts: integer('attempts').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('limit_waits_resume_idx').on(table.armed, table.resumeAt)],
);
