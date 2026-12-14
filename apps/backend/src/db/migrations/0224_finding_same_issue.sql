-- SAME ISSUE (2026-12-13; docs/CLAUDE-REVIEW.md § Same issue). A finding may name the other items of its run that
-- describe the same defect: the keys ('thread:<id>', 'finding:<earlier finding id>') the server resolved from the refs
-- the reviewer named, JSON. NULL = none named (every row before this migration). Additive; no backfill.
ALTER TABLE `claude_review_findings` ADD `same_issue` text;
