-- Agent changes no longer wait for a person: a token publishes as its owner. A change left in "review" goes back to
-- "open" (a draft the agent or an admin can publish or discard). The always-allow switch no longer exists, so clear it.
UPDATE `agent_changes` SET `status` = 'open' WHERE `status` = 'review';

UPDATE `agent_tokens` SET `always_allow_until` = NULL, `always_allow_permanent` = 0;
