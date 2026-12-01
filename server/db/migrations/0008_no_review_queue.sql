-- 2 Dec 2026 ("can or can't"): nobody waits for anyone. Close any review still waiting and put its target back to
-- where it rests, so the person who can edit it can publish it. Reviews stay only as the record of a publish.
UPDATE `reviews` SET `state` = 'withdrawn', `decision_comment` = 'Closed: the approval queue was removed. Publish it again.' WHERE `state` = 'pending';
--> statement-breakpoint
UPDATE `pages` SET `workflow_state` = CASE WHEN `published_version_id` IS NOT NULL THEN 'published' WHEN `was_unpublished` = 1 THEN 'unpublished' ELSE 'draft' END WHERE `workflow_state` = 'in_review';
--> statement-breakpoint
UPDATE `site_parts` SET `workflow_state` = CASE WHEN `published_version_id` IS NOT NULL THEN 'published' WHEN `was_unpublished` = 1 THEN 'unpublished' ELSE 'draft' END WHERE `workflow_state` = 'in_review';
--> statement-breakpoint
UPDATE `templates` SET `workflow_state` = CASE WHEN `published_version_id` IS NOT NULL THEN 'published' WHEN `was_unpublished` = 1 THEN 'unpublished' ELSE 'draft' END WHERE `workflow_state` = 'in_review';
--> statement-breakpoint
UPDATE `brand_packs` SET `workflow_state` = CASE WHEN `published_version_id` IS NOT NULL THEN 'published' WHEN `was_unpublished` = 1 THEN 'unpublished' ELSE 'draft' END WHERE `workflow_state` = 'in_review';
