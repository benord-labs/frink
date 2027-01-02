-- bot_jobs.only_reads: whether the job can change nothing on its sites. Jobs from before may, as they did.
--
-- ensureBotJobsTable (db/index.ts) adds the same column on a machine whose journal skipped this
-- migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

ALTER TABLE `bot_jobs` ADD `only_reads` integer DEFAULT false NOT NULL;
