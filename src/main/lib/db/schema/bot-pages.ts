import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { botJobs } from './bot-jobs';

/** One row per page the bot's browser was on for a job, in the order it got there. */
export const botPages = sqliteTable(
  'bot_pages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: text('job_id')
      .notNull()
      .references(() => botJobs.id, { onDelete: 'cascade' }),
    /** The site and path alone: what follows them can hold a secret of that site. */
    url: text('url').notNull(),
    openedAt: integer('opened_at').notNull(),
    /** Null while it is there, and for good when Frink closed in the middle of it. */
    leftAt: integer('left_at'),
  },
  (table) => [index('bot_pages_job_idx').on(table.jobId)],
);
