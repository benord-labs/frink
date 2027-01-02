/** Mirrors migration 0128: one with a later `when` landing first would make Drizzle skip it, and
 * every sidebar page reads these tables. Safe to run twice. */
export const ENSURE_CHAT_FOLDER_TABLES = `
  CREATE TABLE IF NOT EXISTS chat_folders (
    id text PRIMARY KEY NOT NULL,
    project_id text,
    name text NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON UPDATE no action ON DELETE cascade
  );
  CREATE TABLE IF NOT EXISTS chat_folder_members (
    chat_id text PRIMARY KEY NOT NULL,
    folder_id text NOT NULL,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (folder_id) REFERENCES chat_folders(id) ON UPDATE no action ON DELETE cascade
  );
  CREATE INDEX IF NOT EXISTS chat_folder_members_folder_idx ON chat_folder_members (folder_id);
`;
