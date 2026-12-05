-- People's roles and the operator flag live in install.db (ADR 0021). Before this runs, the opener copies any role not
-- already in install.db into it and backs up both files (server/services/install-db.ts). Contract step: the site file
-- no longer holds access.
ALTER TABLE `users` DROP COLUMN `role`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `is_operator`;
