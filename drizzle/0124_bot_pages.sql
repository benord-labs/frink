-- One row per page the bot's browser was on for a job, in order. url is the site and path alone;
-- left_at stays null when Frink closed in the middle of it.
--
-- IF NOT EXISTS because ensureBotPagesTable (db/index.ts) creates the same table on a machine whose
-- journal skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `bot_pages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` text NOT NULL,
	`url` text NOT NULL,
	`opened_at` integer NOT NULL,
	`left_at` integer,
	FOREIGN KEY (`job_id`) REFERENCES `bot_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `bot_pages_job_idx` ON `bot_pages` (`job_id`);
