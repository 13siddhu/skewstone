-- A token is its owner (Spencer, 2 Dec 2026): no token publish/deny rules, no always-allow. Drop those columns.
ALTER TABLE `agent_tokens` DROP COLUMN `rules`;
--> statement-breakpoint
ALTER TABLE `agent_tokens` DROP COLUMN `always_allow_until`;
--> statement-breakpoint
ALTER TABLE `agent_tokens` DROP COLUMN `always_allow_permanent`;
