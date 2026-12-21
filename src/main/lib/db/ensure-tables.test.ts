import { describe, expect, it, vi } from 'vitest';
import { ensureChatLinkedProjectsTable, ensureLimitWaitsTable } from './index';
import type { NodeSqliteDatabase } from './node-sqlite-driver';
import { freshDb } from './test-utils/fresh-db';

vi.mock('electron', () => ({ app: {} }));

/** Columns, keys, and indexes with their columns, so a safety net cannot drift from its migration. */
function shape(sqlite: NodeSqliteDatabase, table: string) {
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
  ])('recreates a missing %s as migrated, and is safe to run twice', (table, ensure) => {
    const sqlite = freshDb().$client;
    const migrated = shape(sqlite, table);
    sqlite.exec(`DROP TABLE ${table}`);

    ensure(sqlite);
    ensure(sqlite);

    expect(shape(sqlite, table)).toEqual(migrated);
    expect(migrated[2]).toHaveLength(2);
  });
});
