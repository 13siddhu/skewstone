# 0028: Install-wide local backups, optional encryption with a dedicated key

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Backups were per site, left out `install.db`, and were encrypted with `SITEBUILDER_SECRET_KEY`. Restoring onto a fresh box lost people's roles and the operator flag (they live in `install.db`, ADR 0021), and losing the secret key lost the whole backup, not just the saved secrets. The S3 upload path had no users. A failed backup showed up only as a failed job.

## Decision

- **One run backs up the whole install** into a folder on the server, `backup-YYYYMMDDTHHMMSSZ/`: `install/install.db`, then for each site that is not deleted `sites/<id>/site.db` and `sites/<id>/media/originals/`. Databases are taken with SQLite's online backup and pass `PRAGMA integrity_check` before the media is copied. Renditions and releases are rebuilt on restore.
- **The folder** is a setting (Settings › Backups, stored in `install_settings`), else `SITEBUILDER_BACKUP_DIR`, else `/opt/skewstone/backups`. It must be absolute, outside the data, media and site folders, and writable. Folders are 0700 and files 0600. Copying the folder off the box is the sysadmin's job. S3 is removed.
- **`manifest.json`, `manifest.sha256` and `SHA256SUMS`** (in `sha256sum -c` format) list every file's size and SHA-256, the app version, each database's last migration, and fingerprints of the keys. Hashes cover the bytes on disk, so an encrypted backup can be verified without its key.
- **Encryption is optional.** It is on only when **Encrypt backups** is ticked and a backup key has been generated. Otherwise files are plain (still 0700/0600). Each file is AES-256-GCM on its own (`SKB1` + IV + tag + data, `.enc` suffix).
- **The backup key is separate from `SITEBUILDER_SECRET_KEY`.** It is 32 random bytes, shown once (copy or download) with a warning to store it off the box. The stored copy is encrypted under `SITEBUILDER_SECRET_KEY` like any other secret, so the server can make nightly encrypted backups unattended. Replacing it needs confirmation, because older backups still need the old key. Each manifest records the key's fingerprint (HMAC-SHA256 over a fixed label, first 16 hex digits), never the key.
- **Every run is recorded** in `install.db` `backup_runs` as `ok`, `failed` or `skipped`, with the reason. A failure also fails the job (one attempt) and notifies admins and operators. Admins and operators see a banner when the last run failed or was skipped, or the last good one is over 36 hours old. Retention (everything from the last 48 hours, then 14 daily and 8 weekly) runs only after an `ok` run.
- **Restore is a command** (`npm run backup -- restore <folder>`), with the builder stopped. It verifies first, refuses to overwrite data unless `--force` (which moves it aside), and stops when `SITEBUILDER_SECRET_KEY` does not match the backup's fingerprint unless `--without-secrets` (which drops the saved secrets and lists their names). The backup key is read from `--backup-key-file`, never from the command line.
- **Rights:** `backups.manage`, the same as other install settings, through the normal admin API. On a multisite install, a request from a site other than site #1 also needs the operator flag, because a backup holds every site. Agent tokens act with their owner's rights.

## Consequences

- A backup plus `SITEBUILDER_SECRET_KEY` (and the backup key, if encrypted) is enough to rebuild an install on a new box, people and roles included.
- Old `.sbk` archives cannot be restored by this version (pre-alpha; no import path).
- The secret key is still not in any backup. Without it a restore can go ahead with `--without-secrets`; content is not affected.
