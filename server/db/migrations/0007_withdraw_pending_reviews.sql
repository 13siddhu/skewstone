-- Pending reviews and in_review workflow states are retired: anyone who can publish does so directly.
-- Turn leftover in-review work back into a draft (or the resting live/offline state). Publishing-in-flight
-- ('approved') rows are left alone. Historical reviews stay; pending ones are withdrawn.
UPDATE `pages` SET `workflow_state` = CASE
  WHEN `published_version_id` IS NOT NULL THEN 'published'
  WHEN `was_unpublished` = 1 THEN 'unpublished'
  ELSE 'draft'
END
WHERE `workflow_state` = 'in_review';

UPDATE `site_parts` SET `workflow_state` = CASE
  WHEN `published_version_id` IS NOT NULL THEN 'published'
  WHEN `was_unpublished` = 1 THEN 'unpublished'
  ELSE 'draft'
END
WHERE `workflow_state` = 'in_review';

UPDATE `brand_packs` SET `workflow_state` = CASE
  WHEN `published_version_id` IS NOT NULL THEN 'published'
  WHEN `was_unpublished` = 1 THEN 'unpublished'
  ELSE 'draft'
END
WHERE `workflow_state` = 'in_review';

UPDATE `templates` SET `workflow_state` = CASE
  WHEN `published_version_id` IS NOT NULL THEN 'published'
  WHEN `was_unpublished` = 1 THEN 'unpublished'
  ELSE 'draft'
END
WHERE `workflow_state` = 'in_review';

UPDATE `reviews` SET `state` = 'withdrawn' WHERE `state` = 'pending';
