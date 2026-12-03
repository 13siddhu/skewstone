-- Preview links (G12, Spencer 3 Dec 2026): a read-only link that shows pinned draft versions to someone with no builder
-- sign-in. Only the SHA-256 of the link secret is stored. Additive: a new table and its indexes.
CREATE TABLE `preview_links` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`secret_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`pinned` text NOT NULL,
	`label` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`revoked_by` text,
	`last_viewed_at` text,
	`view_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `preview_links_secret_hash` ON `preview_links` (`secret_hash`);
--> statement-breakpoint
CREATE INDEX `preview_links_subject` ON `preview_links` (`site_id`,`subject_type`,`subject_id`);
