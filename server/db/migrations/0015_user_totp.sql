-- Optional TOTP two-factor sign-in. AES-256-GCM ciphertext, or null when it is off.
-- Additive: a nullable column. A build from before this ignores it.
ALTER TABLE `users` ADD `totp` text;
