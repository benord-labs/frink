-- One row per chat tab stopped at its AI plan's usage limit, deleted once the chat moves on.
-- message_id / after_id tie it to the turn that hit the limit (its reply, and what it came after);
-- resets_at is when the limit resets (NULL = unknown); resume_at is when Frink would carry on, and
-- armed whether it will. account is who was signed in to the login (NULL = the app can't tell).
--
-- IF NOT EXISTS because ensureLimitWaitsTable (db/index.ts) creates the same table on a machine whose
-- journal skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `limit_waits` (
	`sub_chat_id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`limit_key` text NOT NULL,
	`account` text,
	`message_id` text NOT NULL,
	`after_id` text NOT NULL,
	`resets_at` integer,
	`resume_at` integer,
	`armed` integer DEFAULT false NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sub_chat_id`) REFERENCES `sub_chats`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `limit_waits_resume_idx` ON `limit_waits` (`armed`,`resume_at`);
