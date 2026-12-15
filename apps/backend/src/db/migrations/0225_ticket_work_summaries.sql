-- THE STORY'S WORK SUMMARY (2026-12-15; docs/DATA-MODEL.md § ticket_work_summaries). One short paragraph
-- (≤ 3 sentences, no repo or PR named) saying what a story delivers, made by one cheap one-shot call the
-- first time an agent looks at the story's CURRENT text. ONE row per (account, ticket ident) — not per
-- workspace: the same ticket on the same site is one story. Current only while `text_hash` equals the hash
-- of the ticket's text as stored today. Additive; no backfill.
CREATE TABLE IF NOT EXISTS `ticket_work_summaries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`ident` text NOT NULL,
	`text_hash` text NOT NULL,
	`summary` text NOT NULL,
	`provider` text,
	`model` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ticket_work_summaries_account_ident` ON `ticket_work_summaries` (`account_id`,`ident`);
