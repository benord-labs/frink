-- One row per job Frink's bot was asked to do. source_id + key makes the same request one job; apps,
-- sites and files are what the job may use, as JSON; data is what strangers wrote; says and
-- preview are shown to the owner only; said is their yes, always or no; reply is their answer not
-- yet passed on; chat_id marks the chat the job runs in as the bot's.
--
-- IF NOT EXISTS because ensureBotJobsTable (db/index.ts) creates the same table on a machine whose
-- journal skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `bot_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`source_name` text NOT NULL,
	`key` text NOT NULL,
	`title` text NOT NULL,
	`instructions` text NOT NULL,
	`data` text,
	`says` text,
	`preview` text,
	`said` text,
	`apps` text NOT NULL,
	`sites` text NOT NULL,
	`files` text NOT NULL,
	`state` text NOT NULL,
	`summary` text,
	`question` text,
	`ask` text,
	`reply` text,
	`nothing_new` integer DEFAULT false NOT NULL,
	`dismissed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer,
	`chat_id` text,
	`sub_chat_id` text,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS `bot_jobs_source_key_idx` ON `bot_jobs` (`source_id`,`key`);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS `bot_jobs_chat_id_unique` ON `bot_jobs` (`chat_id`);
