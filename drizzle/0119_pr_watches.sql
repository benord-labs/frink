-- Pull requests Frink watches for the chat that opened them: one row per PR (UNIQUE pr_url), several
-- per chat. Both keys cascade, so deleting a chat or sub-chat drops its watches with no sweep.
-- `state` (what the agent was told) and `snapshot` (what the UI shows) are JSON text.
--
-- IF NOT EXISTS because ensurePrWatchesTable (db/index.ts) creates the same table on a machine whose
-- journal skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `pr_watches` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`sub_chat_id` text NOT NULL,
	`pr_url` text NOT NULL,
	`status` text NOT NULL,
	`state` text NOT NULL,
	`snapshot` text,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sub_chat_id`) REFERENCES `sub_chats`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS `pr_watches_pr_url_unique` ON `pr_watches` (`pr_url`);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `pr_watches_chat_idx` ON `pr_watches` (`chat_id`);
