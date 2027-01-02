import { describe, expect, it, vi } from 'vitest';
import { ensureBotJobsTable } from './ensure-bot-jobs';
import { ENSURE_CHAT_FOLDER_TABLES } from './ensure-chat-folders';
import {
  ensureBotPagesTable,
  ensureChatLinkedProjectsTable,
  ensureChatsTemporaryColumn,
  ensureLimitWaitsTable,
  ensureOpenTurnsTable,
  ensureSubAgentsTable,
} from './index';
import type { NodeSqliteDatabase } from './node-sqlite-driver';
import { botJobs } from './schema/bot-jobs';
import { freshDb } from './test-utils/fresh-db';

vi.mock('electron', () => ({ app: {} }));

/** Columns, keys, and indexes with their columns, so a safety net cannot drift from its migration. */
function tableDefinition(sqlite: NodeSqliteDatabase, table: string) {
  const pragma = (name: string, of = table) =>
    sqlite.prepare(`PRAGMA ${name}(${of})`).all() as Array<{ name: string }>;
  const indexes = pragma('index_list');
  const indexColumns = indexes.map((index) => pragma('index_info', index.name));
  return [pragma('table_info'), pragma('foreign_key_list'), indexes, indexColumns];
}

const ensureChatFolderTables = (sqlite: NodeSqliteDatabase) =>
  sqlite.exec(ENSURE_CHAT_FOLDER_TABLES);

describe('ensured tables', () => {
  // The last number is its key's own index, and one more for each other way the table is read.
  it.each([
    ['chat_linked_projects', ensureChatLinkedProjectsTable, 2],
    ['limit_waits', ensureLimitWaitsTable, 2],
    ['open_turns', ensureOpenTurnsTable, 1],
    ['bot_jobs', ensureBotJobsTable, 3],
    ['sub_agents', ensureSubAgentsTable, 5],
    ['bot_pages', ensureBotPagesTable, 1],
    ['chat_folder_members', ensureChatFolderTables, 2],
    ['chat_folders', ensureChatFolderTables, 1],
  ])('recreates a missing %s as migrated, and is safe to run twice', (table, ensure, indexes) => {
    const sqlite = freshDb().$client;
    const migrated = tableDefinition(sqlite, table);
    sqlite.exec(`DROP TABLE ${table}`);

    ensure(sqlite);
    ensure(sqlite);

    expect(tableDefinition(sqlite, table)).toEqual(migrated);
    expect(migrated[2]).toHaveLength(indexes);
  });

  it('adds the temporary column to chats as migrated, and is safe to run twice', () => {
    const sqlite = freshDb().$client;
    const migrated = tableDefinition(sqlite, 'chats');
    sqlite.exec('ALTER TABLE chats DROP COLUMN is_temporary');
    ensureChatsTemporaryColumn(sqlite);
    ensureChatsTemporaryColumn(sqlite);
    expect(tableDefinition(sqlite, 'chats')).toEqual(migrated);
  });

  it('adds what a bot_jobs table made by an earlier build lacks, and keeps its rows', () => {
    const db = freshDb();
    const sqlite = db.$client;
    const added = [
      'says',
      'preview',
      'said',
      'wait_ms',
      'about',
      'seen_at',
      'wrote_at',
      'only_reads',
    ];
    for (const column of added) sqlite.exec(`ALTER TABLE bot_jobs DROP COLUMN ${column}`);
    sqlite.exec(`
      INSERT INTO bot_jobs (id, source_kind, source_id, source_name, key, title, instructions,
        apps, sites, files, state, created_at)
      VALUES ('old', 'app', 'stockroom', 'Stockroom', 'phone-1', 'Post it', 'Post it.',
        '[]', '[]', '[]', 'done', 1)`);

    ensureBotJobsTable(sqlite);

    expect(db.select().from(botJobs).all()).toMatchObject([
      {
        id: 'old',
        title: 'Post it',
        says: null,
        preview: null,
        said: null,
        waitMs: null,
        about: null,
        seenAt: null,
        wroteAt: null,
        onlyReads: false,
      },
    ]);
  });

  it('adds the restart column to a limit_waits table made before it', () => {
    const sqlite = freshDb().$client;
    const migrated = tableDefinition(sqlite, 'limit_waits');
    sqlite.exec('ALTER TABLE limit_waits DROP COLUMN restart');
    ensureLimitWaitsTable(sqlite);
    expect(tableDefinition(sqlite, 'limit_waits')).toEqual(migrated);
  });
});
