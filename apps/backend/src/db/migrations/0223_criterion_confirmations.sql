-- "CONFIRMED BY HAND" (2026-12-13; docs/DATA-MODEL.md § criterion_confirmations). The reader's own statement that
-- they checked one acceptance criterion of one ticket themselves. ONE row per (account, workspace, ticket, folded
-- criterion words); withdrawing deletes it. Never a check result. Additive; no backfill. Tenancy via the named
-- composite FK onto `workspaces (id, account_id)`.
CREATE TABLE IF NOT EXISTS `criterion_confirmations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`workspace_id` integer NOT NULL,
	`ticket_ident` text NOT NULL,
	`criterion_key` text NOT NULL,
	`ref` text NOT NULL,
	`criterion_text` text NOT NULL,
	`login` text,
	`ticket_review_id` integer,
	`confirmed_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `criterion_confirmations_workspace_account_fk` FOREIGN KEY (`workspace_id`,`account_id`) REFERENCES `workspaces`(`id`,`account_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `criterion_confirmations_account_ws_ticket_key` ON `criterion_confirmations` (`account_id`,`workspace_id`,`ticket_ident`,`criterion_key`);
