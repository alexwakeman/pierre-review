-- THE TEAM CONFIG (2026-12-06; docs/TEAM-CONFIG.md; after the dormant 0222). A workspace may be defined by a GitHub file the reader links
-- (its name, repos and settings); one row per (account, workspace) remembers the link, the version applied and the
-- latest read. Plus the workspace's own review effort (NULL = the reader's Settings → AI level), which a team config
-- or Settings → AI Review sets. Additive; no backfill. Tenancy via the named composite FK onto `workspaces (id, account_id)`.
ALTER TABLE `workspaces` ADD `review_effort` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `workspace_team_configs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`workspace_id` integer NOT NULL,
	`url` text NOT NULL,
	`owner` text NOT NULL,
	`repo` text NOT NULL,
	`ref` text NOT NULL,
	`ref_kind` text NOT NULL,
	`path` text NOT NULL,
	`applied_hash` text,
	`applied_at` integer,
	`applied_text` text,
	`seen_hash` text,
	`seen_text` text,
	`check_error` text,
	`checked_at` integer,
	`etag` text,
	`auto_applied_hash` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `workspace_team_configs_workspace_account_fk` FOREIGN KEY (`workspace_id`,`account_id`) REFERENCES `workspaces`(`id`,`account_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `workspace_team_configs_account_ws` ON `workspace_team_configs` (`account_id`,`workspace_id`);
