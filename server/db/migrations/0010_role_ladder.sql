-- Role ladder (Spencer, 2 Dec 2026): Operator (flag) > Admin > Editor > Publisher. Approver is gone: every approver
-- becomes an admin, invited or active. Editors and admins keep their names; publisher is new (below editor).
-- SQLite stores the role as text with no CHECK constraint, so only the data changes.
UPDATE `users` SET `role` = 'admin' WHERE `role` = 'approver';
