-- bot_jobs.wait_ms: how long a job that answers somebody waits after it was asked for (NULL = none).
-- bot_jobs.about: the app's own id for what the job's open question is about.
--
-- ensureBotJobsTable (db/index.ts) adds the same columns on a machine whose journal skipped this
-- migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

ALTER TABLE `bot_jobs` ADD `wait_ms` integer;--> statement-breakpoint

ALTER TABLE `bot_jobs` ADD `about` text;
