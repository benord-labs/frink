-- open_turns: one row per chat tab with a turn running, or waiting on its own background work, so the
-- next launch can carry on what Frink closing cut off. seen_at is stamped every minute, asking is a
-- question the person has not answered, background is the work it waits for (JSON, NULL = none).
-- limit_waits.restart: NULL = a usage limit, else what Frink closing cut off (JSON).
--
-- IF NOT EXISTS because ensureLimitWaitsTable (db/index.ts) creates the same shape on a machine whose
-- journal skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `open_turns` (
	`sub_chat_id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	`running` integer NOT NULL,
	`asking` integer DEFAULT false NOT NULL,
	`background` text
);--> statement-breakpoint

ALTER TABLE `limit_waits` ADD `restart` text;
