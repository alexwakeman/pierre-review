-- THE TEAM CONFIG (2026-12-06; docs/TEAM-POLICY.md § Accepting a file). `.ensemble/policy.json` version 2 may
-- switch things ON and set values; those apply on THIS copy only after its reader accepted that exact file
-- once. ONE row per (account, repo, file hash) the reader accepted. Plus the hash of the file each stored
-- policy was read from, so a changed file asks again. Additive; no backfill (the next sync stores the hash, and
-- nothing was ever accepted). Tenancy via the named composite FK onto `repos (id, account_id)`.
ALTER TABLE `repo_team_policies` ADD `file_hash` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `team_policy_acceptances` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`repo_id` integer NOT NULL,
	`file_hash` text NOT NULL,
	`accepted_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `team_policy_acceptances_repo_account_fk` FOREIGN KEY (`repo_id`,`account_id`) REFERENCES `repos`(`id`,`account_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `team_policy_acceptances_account_repo_hash` ON `team_policy_acceptances` (`account_id`,`repo_id`,`file_hash`);
