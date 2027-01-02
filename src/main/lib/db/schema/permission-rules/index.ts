import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { createId } from '../../utils';

/** Permission rules for every project; `projectPermissionRules` holds one project's. */
export const userPermissionRules = sqliteTable(
  'user_permission_rules',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => createId()),
    ruleString: text('rule_string').notNull(),
    ruleType: text('rule_type').notNull(), // 'allow' | 'deny' | 'ask' (CHECK in migration SQL)
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [uniqueIndex('upr_unique_idx').on(table.ruleString, table.ruleType)],
);

export type UserPermissionRule = typeof userPermissionRules.$inferSelect;
