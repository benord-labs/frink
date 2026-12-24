import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { LostWork, RestartCut } from '../../../../shared/types/limit-wait';
import { subChats } from './index';

/** One row per chat tab stopped at its plan's usage limit or cut off by Frink closing (`restart`),
 * tied to the stopped turn by its reply and the message it came after. Deleting the tab cascades. */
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
    restart: text('restart', { mode: 'json' }).$type<RestartCut>(),
  },
  (table) => [index('limit_waits_resume_idx').on(table.armed, table.resumeAt)],
);

/** One row per chat tab with a turn running or background work it waits for, so the next launch can
 * tell what Frink closing cut off. Emptied at launch; no foreign key, so a write never fails a turn. */
export const openTurns = sqliteTable('open_turns', {
  subChatId: text('sub_chat_id').primaryKey(),
  messageId: text('message_id').notNull(),
  startedAt: integer('started_at').notNull(),
  /** Written every minute while Frink runs, so it says about when Frink closed. */
  seenAt: integer('seen_at').notNull(),
  running: integer('running', { mode: 'boolean' }).notNull(),
  asking: integer('asking', { mode: 'boolean' }).notNull().default(false),
  background: text('background', { mode: 'json' }).$type<LostWork[]>(),
});
