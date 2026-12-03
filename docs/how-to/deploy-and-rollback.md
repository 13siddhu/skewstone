# How to deploy, back up and roll back an install

**Type:** how-to. Background: [16-operations.md](../16-operations.md) (install, backups, upgrades) and
[08-hosting.md](../08-hosting.md) (publishing, cache, site rollback).

## Deploy a new version (Docker Compose)

1. **Back up first.** Copy the SQLite database with its WAL files, or start an on-demand backup
   (`POST /api/v1/backups`). The secret key is not in backups; it must already be safe.
2. **Build the image from a known revision**, tagged with the commit so you can go back:

   ```bash
   git archive --format=tar.gz -o /tmp/src.tgz <sha>
   mkdir -p /opt/sitebuilder/src-<sha> && tar -xzf /tmp/src.tgz -C /opt/sitebuilder/src-<sha>
   docker build -f /opt/sitebuilder/src-<sha>/deploy/Dockerfile -t sitebuilder:<sha> /opt/sitebuilder/src-<sha>
   ```

3. **Copy the nginx files from that revision** (`deploy/nginx.conf.template`, `deploy/cloudflare-real-ip.conf`,
   `deploy/nginx-entrypoint.sh`) into the install, then start, pinning the image:

   ```bash
   SITEBUILDER_IMAGE=sitebuilder:<sha> docker compose up -d --remove-orphans
   SITEBUILDER_IMAGE=sitebuilder:<sha> docker compose up -d --force-recreate --no-deps nginx
   ```

   The nginx container renders its template only at start, so recreate it whenever the template might have
   changed.
4. **Check health:** `GET /api/v1/health` answers, and one published page loads.

On start the builder runs migrations and re-renders the site as a new release.

## Roll back the code

Start the previous image against the database backup taken in step 1:

```bash
SITEBUILDER_IMAGE=sitebuilder:<previous sha> docker compose up -d
```

If the new version ran migrations, restore the database copy first (stop the builder, put the files back, start).

## Roll back the published site

Publishing makes a new release folder and flips the `current` symlink. An admin can switch back to any kept release
in **Settings, Publishing** (the releases list). One page can go back to an earlier version from its history. See [08-hosting.md, Site rollback](../08-hosting.md#site-rollback).

## Restore from a backup archive

Stop the builder, then `npx tsx scripts/restore.ts --file path.sbk`. It restores the database and originals,
rebuilds renditions and re-renders the site. See [16-operations.md, Backups and restore](../16-operations.md#backups-and-restore).

## Several installs on one host

A second site can be a second Compose project on the same host: its own directory, `.env` (own secret key),
database, media and published tree, on its own loopback port, routed by the host's nginx. skewstone.com runs this way
until multisite hosts it ([ADR 0024](../decisions/0024-skewstone-com-own-install.md)).

Multisite is built through stage 6 ([ADR 0025](../decisions/0025-multisite-delivery-plan.md)) and live on the internal
install: one builder, one `install.db` and a `sites/<id>/` folder per site. Deploying is the same as for any install,
but also back up `install.db` and `sites/`. If a deploy changes `deploy/nginx.conf.template`, recreate the nginx
container (it renders the template only at start), and keep your multisite changes to that template
([how-to/multisite-go-live.md](multisite-go-live.md)). A code rollback needs no extra step; the flags stay in `.env`.
