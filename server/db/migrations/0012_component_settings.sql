-- Per-type site settings (Spencer, 3 Dec 2026): CSS for every section of a type, and default props for new
-- placements. Additive: a new table.
CREATE TABLE `component_settings` (
	`site_id` text NOT NULL,
	`type` text NOT NULL,
	`css` text,
	`defaults` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	PRIMARY KEY(`site_id`, `type`),
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
