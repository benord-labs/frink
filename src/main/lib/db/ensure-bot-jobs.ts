import type { NodeSqliteDatabase } from './node-sqlite-driver';

/** Mirrors migrations 0122 and 0125 for the same risk; every send and the archived list read it. */
export function ensureBotJobsTable(dbInstance: NodeSqliteDatabase): void {
  dbInstance.exec(`
    CREATE TABLE IF NOT EXISTS bot_jobs (
      id text PRIMARY KEY NOT NULL,
      source_kind text NOT NULL,
      source_id text NOT NULL,
      source_name text NOT NULL,
      key text NOT NULL,
      title text NOT NULL,
      instructions text NOT NULL,
      data text,
      says text,
      preview text,
      said text,
      apps text NOT NULL,
      sites text NOT NULL,
      files text NOT NULL,
      state text NOT NULL,
      summary text,
      question text,
      ask text,
      reply text,
      nothing_new integer DEFAULT false NOT NULL,
      dismissed integer DEFAULT false NOT NULL,
      created_at integer NOT NULL,
      started_at integer,
      ended_at integer,
      chat_id text,
      sub_chat_id text,
      wait_ms integer,
      about text,
      seen_at integer,
      wrote_at integer,
      only_reads integer DEFAULT false NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON UPDATE no action ON DELETE set null
    );
    CREATE UNIQUE INDEX IF NOT EXISTS bot_jobs_source_key_idx ON bot_jobs (source_id, key);
    CREATE UNIQUE INDEX IF NOT EXISTS bot_jobs_chat_id_unique ON bot_jobs (chat_id);
  `);
  // A table made by an earlier build of the bot is there already, without what was added since.
  const hasColumn = dbInstance.prepare(
    "SELECT 1 FROM pragma_table_info('bot_jobs') WHERE name = ?",
  );
  const added = {
    says: 'text',
    preview: 'text',
    said: 'text',
    wait_ms: 'integer',
    about: 'text',
    seen_at: 'integer',
    wrote_at: 'integer',
    only_reads: 'integer DEFAULT false NOT NULL',
  };
  for (const [column, type] of Object.entries(added)) {
    if (hasColumn.get(column)) continue;
    dbInstance.exec(`ALTER TABLE bot_jobs ADD COLUMN ${column} ${type}`);
  }
}
