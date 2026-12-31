import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { SUB_AGENT_SAVED_STATES, SUB_AGENT_SENDING } from '../../../../shared/types/sub-agents';
import { createId } from '../utils';
import { chats, subChats } from './index';

/** One row per sub-agent: an ordinary chat with one tab, a sub-agent because a row names it. Times
 * are epoch ms. The chat's own name is its title. */
export const subAgents = sqliteTable(
  'sub_agents',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => createId()),
    chatId: text('chat_id')
      .notNull()
      .unique()
      .references(() => chats.id, { onDelete: 'cascade' }),
    subChatId: text('sub_chat_id').notNull(),
    parentChatId: text('parent_chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    parentSubChatId: text('parent_sub_chat_id')
      .notNull()
      .references(() => subChats.id, { onDelete: 'cascade' }),
    state: text('state', { enum: SUB_AGENT_SAVED_STATES }).notNull(),
    /** Why it did not finish, in words for the agent and the owner. */
    problem: text('problem'),
    /** The first message of its current job. */
    fromSeq: integer('from_seq').notNull().default(0),
    /** When its parent was given the answer of the current job. */
    toldAt: integer('told_at'),
    /** Messages that woke its parent since the owner last wrote there. */
    wakes: integer('wakes').notNull().default(0),
    /** The pictures of the current job are in the parent's chat. */
    picturesShown: integer('pictures_shown', { mode: 'boolean' }).notNull().default(false),
    /** What it may do with a message to somebody in the current job; null for one the bot did not give. */
    sending: text('sending', { enum: SUB_AGENT_SENDING }),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
  },
  (table) => [
    index('sub_agents_tab_idx').on(table.subChatId),
    index('sub_agents_parent_idx').on(table.parentChatId),
    index('sub_agents_parent_tab_idx').on(table.parentSubChatId),
  ],
);

/** A `chats` filter: no other chat started it. Sub-agents are opened from their parent, so every
 * list leaves them out, and a worktree they share stays their parent's. */
export const notASubAgent = sql`not exists (select 1 from ${subAgents} where ${subAgents.chatId} = ${chats.id})`;
