-- Folders the owner makes inside a project (project_id NULL = General Chats) to group its chats. They
-- mean nothing else: a chat keeps its project, worktree and place in time. No row in
-- chat_folder_members = the chat is loose in its project.
--
-- IF NOT EXISTS because ENSURE_CHAT_FOLDER_TABLES creates the same tables on a machine whose journal
-- skipped this migration. Hand-written: drizzle's snapshot chain is stale (see 0078).

CREATE TABLE IF NOT EXISTS `chat_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`name` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `chat_folder_members` (
	`chat_id` text PRIMARY KEY NOT NULL,
	`folder_id` text NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`folder_id`) REFERENCES `chat_folders`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `chat_folder_members_folder_idx` ON `chat_folder_members` (`folder_id`);
