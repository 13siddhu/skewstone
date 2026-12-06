# Back up and restore an install

Backups cover the whole install: people and roles (`install.db`), and every site's database and media originals. See [ADR 0028](../decisions/0028-local-backups.md).

## Set up

1. Make the folder on the host, owned by the builder's user (uid 1000 in the image), mode 0700:
   `sudo mkdir -p /srv/sitebuilder/backups && sudo chown 1000:1000 /srv/sitebuilder/backups && sudo chmod 700 /srv/sitebuilder/backups`
2. Mount it into the builder at `/opt/skewstone/backups` (the compose file does this with `SITEBUILDER_BACKUP_HOST_DIR`), then `docker compose up -d`.
3. In **Settings › Backups**, check the folder (empty means `/opt/skewstone/backups`) and press **Back up now**. The run shows `ok`, `failed` or `skipped`, with the reason.
4. Optional: tick **Encrypt backups** and press **Generate key**. The key is shown once: store it off the server.
5. Copy the backup folder off the server on your own schedule (rsync, restic, a NAS). Backups run nightly and keep 14 daily and 8 weekly copies.

From the command line, in the builder container:

```sh
docker compose exec builder npx tsx scripts/backup.ts status
docker compose exec builder npx tsx scripts/backup.ts run
docker compose exec builder npx tsx scripts/backup.ts verify /opt/skewstone/backups/backup-20261206T020000Z
```

`verify` checks every checksum without the key. With `--backup-key-file FILE` it also decrypts and checks the databases.
On a plain backup you can also run `cd <backup> && sha256sum -c SHA256SUMS`.

## Restore

**You need `SITEBUILDER_SECRET_KEY` from the old install** (it is not in any backup), and the backup key if the backup is encrypted.

1. Stop the builder: `docker compose stop builder`.
2. Run the restore in a one-off container with the same mounts and environment:
   `docker compose run --rm builder npx tsx scripts/backup.ts restore /opt/skewstone/backups/backup-… [--backup-key-file /path/key.txt] [--force]`
   - It verifies the backup first and stops on any problem.
   - It refuses to overwrite existing data unless `--force`, which moves the old files aside as `….pre-restore-<time>`.
   - If `SITEBUILDER_SECRET_KEY` is not the one the backup was made with, it stops. `--without-secrets` restores anyway, drops the saved secrets and lists their names to re-enter in Settings.
   - It remakes image renditions and re-renders every site.
3. Start the builder: `docker compose start builder`, sign in, and check the sites.

Put the key file somewhere the container can read it, and delete it afterwards. Never paste the key on the command line.
