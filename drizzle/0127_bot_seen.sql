-- bot_jobs.seen_at: when the owner first had the bot's chat open after the job ended (NULL = not yet).
-- bot_jobs.wrote_at: when they next wrote there after that.
--
-- ensureBotJobsTable (db/index.ts) adds the same columns on a machine whose journal skipped this
-- migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

ALTER TABLE `bot_jobs` ADD `seen_at` integer;--> statement-breakpoint

ALTER TABLE `bot_jobs` ADD `wrote_at` integer;
