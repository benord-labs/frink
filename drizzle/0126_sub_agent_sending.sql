-- sub_agents.sending: what the bot let its sub-agent do with a message to somebody, for the current
-- job: 'draft', 'show' or 'send' (NULL = not one of the bot's, or from before this).
--
-- ensureSubAgentsTable (db/index.ts) adds the same column on a machine whose journal skipped this
-- migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

ALTER TABLE `sub_agents` ADD `sending` text;
