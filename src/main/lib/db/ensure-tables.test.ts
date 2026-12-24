import { describe, expect, it, vi } from 'vitest';
import {
  ensureChatLinkedProjectsTable,
  ensureLimitWaitsTable,
  ensureOpenTurnsTable,
} from './index';
import type { NodeSqliteDatabase } from './node-sqlite-driver';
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

describe('ensured tables', () => {
  it.each([
    ['chat_linked_projects', ensureChatLinkedProjectsTable],
    ['limit_waits', ensureLimitWaitsTable],
    ['open_turns', ensureOpenTurnsTable],
  ])('recreates a missing %s as migrated, and is safe to run twice', (table, ensure) => {
    const sqlite = freshDb().$client;
    const migrated = tableDefinition(sqlite, table);
    sqlite.exec(`DROP TABLE ${table}`);

    ensure(sqlite);
    ensure(sqlite);

    expect(tableDefinition(sqlite, table)).toEqual(migrated);
    // Its key's own index, and one more where the table is read another way too.
    expect(migrated[2]).toHaveLength(table === 'open_turns' ? 1 : 2);
  });

  it('adds the restart column to a limit_waits table made before it', () => {
    const sqlite = freshDb().$client;
    const migrated = tableDefinition(sqlite, 'limit_waits');
    sqlite.exec('ALTER TABLE limit_waits DROP COLUMN restart');
    ensureLimitWaitsTable(sqlite);
    expect(tableDefinition(sqlite, 'limit_waits')).toEqual(migrated);
  });
});
