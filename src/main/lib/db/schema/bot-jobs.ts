import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { BotAskKind, BotJobState } from '../../../../shared/types/bot';
import { chats } from './index';

/** An app whose tools a job may use: the named ones, or every one it has. */
export type BotJobApp = { appId: string; tools: string[] | null };

/** One row per job the bot was asked to do; the chat it runs in is the bot's because a row names it. */
export const botJobs = sqliteTable(
  'bot_jobs',
  {
    id: text('id').primaryKey(),
    sourceKind: text('source_kind', { enum: ['app', 'routine'] }).notNull(),
    sourceId: text('source_id').notNull(),
    sourceName: text('source_name').notNull(),
    /** The source's own name for the request: asking twice under one key is one job. */
    key: text('key').notNull(),
    title: text('title').notNull(),
    instructions: text('instructions').notNull(),
    /** Words by strangers that came with the request. */
    data: text('data'),
    apps: text('apps', { mode: 'json' }).$type<BotJobApp[]>().notNull(),
    sites: text('sites', { mode: 'json' }).$type<string[]>().notNull(),
    /** Real paths the browser may attach. */
    files: text('files', { mode: 'json' }).$type<string[]>().notNull(),
    state: text('state').$type<BotJobState>().notNull(),
    summary: text('summary'),
    question: text('question'),
    ask: text('ask').$type<BotAskKind>(),
    /** The owner's answer, until the bot has been given it. */
    reply: text('reply'),
    /** It looked and there was nothing to do, so no list has it. */
    nothingNew: integer('nothing_new', { mode: 'boolean' }).notNull().default(false),
    /** The owner does not need it in the brief. */
    dismissed: integer('dismissed', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at'),
    chatId: text('chat_id')
      .unique()
      .references(() => chats.id, { onDelete: 'set null' }),
    subChatId: text('sub_chat_id'),
  },
  (table) => [uniqueIndex('bot_jobs_source_key_idx').on(table.sourceId, table.key)],
);

/** A `chats` filter: Frink's bot has no job in it. Its chats are left out of every list. */
export const notABotChat = sql`not exists (select 1 from ${botJobs} where ${botJobs.chatId} = ${chats.id})`;
