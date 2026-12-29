-- One row per sub-agent: a separate chat (chat_id, sub_chat_id) doing a job for another one
-- (parent_*). from_seq is the first message of its current job; told_at is when its parent was given
-- the answer; wakes counts messages to the parent since its owner last wrote.
--
-- IF NOT EXISTS because ensureSubAgentsTable (db/index.ts) creates the same table on a machine whose
-- journal skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `sub_agents` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`sub_chat_id` text NOT NULL,
	`parent_chat_id` text NOT NULL,
	`parent_sub_chat_id` text NOT NULL,
	`state` text NOT NULL,
	`problem` text,
	`from_seq` integer DEFAULT 0 NOT NULL,
	`told_at` integer,
	`wakes` integer DEFAULT 0 NOT NULL,
	`pictures_shown` integer DEFAULT false NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_sub_chat_id`) REFERENCES `sub_chats`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS `sub_agents_chat_id_unique` ON `sub_agents` (`chat_id`);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `sub_agents_tab_idx` ON `sub_agents` (`sub_chat_id`);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `sub_agents_parent_idx` ON `sub_agents` (`parent_chat_id`);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `sub_agents_parent_tab_idx` ON `sub_agents` (`parent_sub_chat_id`);
