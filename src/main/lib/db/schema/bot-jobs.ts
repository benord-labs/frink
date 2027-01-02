import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { BotAskKind, BotJobState, BotSay, BotSites } from '../../../../shared/types/bot';
import { appPreferences } from './app-preferences';
import { chats } from './index';
import { notASubAgent } from './sub-agents';

/** An app whose tools a job may use: the named ones, or every one it has. */
export type BotJobApp = { appId: string; tools: string[] | null };

/** One row per job the bot was asked to do; the chat it runs in is the bot's because a row names it. */
export const botJobs = sqliteTable(
  'bot_jobs',
  {
    id: text('id').primaryKey(),
    /** 'own' is a card of the bot's: something it needs a yes for, which runs no job. */
    sourceKind: text('source_kind', { enum: ['app', 'routine', 'own'] }).notNull(),
    sourceId: text('source_id').notNull(),
    sourceName: text('source_name').notNull(),
    /** The source's own name for the request: asking twice under one key is one job. */
    key: text('key').notNull(),
    title: text('title').notNull(),
    instructions: text('instructions').notNull(),
    /** Words by strangers that came with the request. */
    data: text('data'),
    /** The app's words for the owner alone: what happened, and exactly what the job will send. */
    says: text('says'),
    preview: text('preview'),
    /** What the owner last said to the request. */
    said: text('said').$type<BotSay>(),
    apps: text('apps', { mode: 'json' }).$type<BotJobApp[]>().notNull(),
    sites: text('sites', { mode: 'json' }).$type<BotSites>().notNull(),
    /** It can change nothing on its sites, whatever its instructions say. */
    onlyReads: integer('only_reads', { mode: 'boolean' }).notNull().default(false),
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
    /** For one that answers somebody: how long it waits after it was asked for. Null starts at once. */
    waitMs: integer('wait_ms'),
    /** The app's own id for what `question` is about. */
    about: text('about'),
    /** When the owner first had the chat open after it ended, and when they next wrote there. Kept to
     * see later whether what the bot says unasked is of use. */
    seenAt: integer('seen_at'),
    wroteAt: integer('wrote_at'),
  },
  (table) => [uniqueIndex('bot_jobs_source_key_idx').on(table.sourceId, table.key)],
);

/** A `chats` filter: Frink's bot has no job in it. Its chats are left out of every list. */
export const notABotChat = sql`not exists (select 1 from ${botJobs} where ${botJobs.chatId} = ${chats.id})`;

/** The preference that names the chat the bot has with its owner. */
export const BOT_HOME_KEY = 'bot.home';

const homeChatId = sql`(select json_extract(${appPreferences.value}, '$.chatId') from ${appPreferences} where ${appPreferences.key} = ${BOT_HOME_KEY})`;

/** A `chats` filter for the chat lists: not archived, not a sub-agent, and not the bot's own chat,
 * which has a place of its own. */
export const inChatLists = sql`(${chats.archivedAt} is null and ${chats.id} is not ${homeChatId} and ${notASubAgent})`;
