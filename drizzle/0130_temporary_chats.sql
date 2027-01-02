-- is_temporary: set when the chat is made; Frink deletes such a chat a day after its last message.
-- Hand-written: drizzle's snapshot chain is stale (see 0078).

ALTER TABLE `chats` ADD COLUMN `is_temporary` integer DEFAULT false NOT NULL;
