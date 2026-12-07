# Operations

**Draft, v1 baseline.** How the builder is installed, kept running, backed up and upgraded. Hosting and publishing are in [08-hosting.md](08-hosting.md).

## Install

- **Supported path: Docker Compose** on one small VPS ([ADR 0007](decisions/0007-single-site-install.md)):
  - `builder`: the Nuxt app (GUI, API) and the job worker,
  - `nginx`: serves `current/` and media, to Cloudflare or to the optional `caddy` service,
  - `caddy` (optional, `--profile https`): automatic HTTPS with Let's Encrypt when Cloudflare is not in front,
  - volumes: `data/` (SQLite database), `media/` (originals and renditions), `releases/` (release folders and the `current` symlink),
  - an environment file with `SITEBUILDER_SECRET_KEY`, the builder origin and, optionally, the Cloudflare Access audience tag. Google Workspace mail is connected in Settings, not with SMTP host settings.
- Quickest path, no Node or Cloudflare needed: `sudo ./deploy/quickstart.sh --site example.org --builder builder.example.org --email you@example.org`. It prepares `/srv/skewstone`, writes `.env`, starts builder, nginx and Caddy, and seeds the first admin. Walkthrough: `docs-site/guide/vps.md`.
- An install script (`deploy/install.sh --dir /srv/sitebuilder`, needs Node on the host) creates the data, media and site folders, writes an environment file and a secret key, then prints the `docker compose` command to build and start the containers. If you use Cloudflare, fill in the Access audience and zone id in `.env` before starting; Access goes only on the builder hostname. Without Access, people sign in with their password and can turn on two-factor sign-in.
- Back up `SITEBUILDER_SECRET_KEY` separately, at install. It is not included in site backups.
- A plain systemd install is documented in `deploy/systemd.md` for people who prefer it, but is not the tested path.


## Background jobs

From [ADR 0009](decisions/0009-sqlite-drizzle-and-jobs.md):

- A `jobs` table and one worker loop inside the builder process. It polls every second, claims the oldest due job by setting a lease (`lease_until`), runs it, and records `done` or the error.
- **Retries** with backoff (30 seconds, 2 minutes, 10 minutes), up to the job's maximum attempts. A job whose lease runs out (for example after a crash) is claimed again.
- **Concurrency:** `publish`, `render_preview` and `run_checks` share one lane with concurrency 1. `media_renditions` has its own lane with concurrency 1. Light jobs (`send_email`, `purge_cache`) run in a third lane.
- **Publish:** the worker renders only the changed pages into a new release folder (hard-link copy of the previous one), switches the `current` symlink, and enqueues a `purge_cache` job. Purge is by Cloudflare cache tag and is skipped until `SITEBUILDER_CLOUDFLARE_ZONE_ID` and a Cloudflare API token (`cloudflare_token` secret or `SITEBUILDER_CLOUDFLARE_TOKEN`) are set. Release folders live under `SITEBUILDER_SITE_ROOT` (default: next to the database).
- **Headless Chromium** (for checks and AI screenshots) runs inside the builder container, one instance at a time. The server should have at least 2 GB of RAM; 4 GB is comfortable.
- The GUI follows a job through `GET /api/v1/jobs/:id` (publish progress, upload processing).

## Email

Outbound email is needed for invites, password resets and approvals, so it is part of v1. The transport is decided in [ADR 0015](decisions/0015-gmail-workspace-mail.md).

- **v1: Google Workspace**, through the Gmail API. In Settings > Integrations, add a Google OAuth client (id and secret) and connect a Workspace account such as `noreply@`. No app passwords, and no SMTP settings in v1. SMTP or Postmark can be added later behind the same mail-transport interface.
- The OAuth client needs the Gmail API enabled and this redirect URI: `{builder origin}/api/v1/settings/mail/google/callback`. The scopes are send-only, plus reading the account's email so Settings can show who is connected. Refresh and access tokens are stored encrypted at rest and are never shown again.
- The from address defaults to the connected account and can be set in Settings (it must be a send-as address Google will accept).
- Settings has a **test-send**, so the operator can confirm mail works before inviting anyone.
- Emails (except the test-send) are sent through `send_email` jobs, so a slow Gmail call never blocks a request, and failures retry. If the connection expires, reconnect it in Settings.
- In development, messages are written to a file outbox unless a Workspace account is connected. `SITEBUILDER_MAIL_OUTBOX` always forces the outbox, including in tests.
- v1 emails:

| Email | To | Priority |
| --- | --- | --- |
| Invite | New user | must |
| Password reset | User | must |
| Review requested | All approvers (except the submitter) | must |
| Sent back, with the comment | Submitter | must |
| Published | Submitter | must |
| Publish failed | Admins | must |
| Emergency rollback done | Admins | must |
| Backup failed, disk nearly full | Operators | must |

- Users can turn off the non-security emails in their notification settings. In-app notifications always happen.
- Plain, short, in the organisation's name, with one button linking into the builder. No tracking pixels.

## Backups and restore

- **What:** the whole install, nightly: `install.db` (people, roles, the operator flag) and every site's database and media originals, into one folder per run with a manifest and SHA-256 checksums. Renditions and releases are rebuilt on restore. See [ADR 0028](decisions/0028-local-backups.md).
- **Where:** a folder on the server (Settings › Backups; default `/opt/skewstone/backups`). Copy it off the box yourself. Kept: everything from the last 48 hours, then 14 daily and 8 weekly.
- **Encryption:** optional, with a dedicated backup key shown once. The secret key is not in any backup; keep it separately ([15-security.md](15-security.md#secrets)).
- **Status:** every run is `ok`, `failed` or `skipped` with the reason; admins and operators see a banner when a run fails.
- **Restore:** [how-to/backup-and-restore.md](how-to/backup-and-restore.md). Do a test restore twice a year.
- **Export** (Settings > Backups, for "own your site"): still to come. The backup archive is already enough to restore this install; a portable JSON export will follow.

## Monitoring

- `GET /api/v1/health` for uptime checks (any external monitor).
- Settings > System (operators): builder version, disk space, database size, job queue, last publish, last backup, Cloudflare token check.
- Alerts by email to operators: backup failed, disk over 85 per cent, a job failed after all retries, Cloudflare token rejected.
- Structured JSON logs to stdout (Docker collects them). Errors carry a reference id that is also shown to the user.

## Multisite

One install can hold several sites: a SQLite file per site plus one small shared `install.db` for people, memberships, sessions, sites and domains ([ADR 0021](decisions/0021-multisite.md), delivered in stages by [ADR 0025](decisions/0025-multisite-delivery-plan.md)). It is **off by default**. Stages 1 to 6, stage 7 import (`scripts/site.ts import`, #72) and the manual-mode Domains screen (#74) are built. Cloudflare for SaaS is not yet. A fresh install runs one site exactly as before.

**Flags** (all in the builder's environment, see `deploy/env.example`; each step needs the ones above it):

| Variable | Effect |
| --- | --- |
| `SITEBUILDER_INSTALL_DB=/var/lib/sitebuilder/data/install.db` | Where `install.db` lives. Every install has one; the default is next to the site database. At every start-up the site is copied into it (people become identities and memberships, the site becomes site #1 with `storage_ref = legacy`, so its files never move). Roles and the operator flag are copied only for people it does not know yet. A failure is logged (`install.db sync failed`) and the builder carries on. |
| `SITEBUILDER_ROLES_FROM_INSTALL` | No longer needed. A person's role on a site always comes from `install.db`: an active identity with an active membership, or the platform operator flag (every site, no membership needed). Changes to people in the builder are written to `install.db` straight away. |
| `SITEBUILDER_MULTISITE=1` | Sign-in checks `install.db` identities and the session lives there, so one sign-in works on every site the person belongs to, with their role there. Sites are reachable at `/s/<slug>`, `/api/v1/s/<slug>/…` and `/agent/s/<slug>/…`. People sign in again once when it is switched on. |
| `SITEBUILDER_SITES_ROOT_DOMAIN=skewstone.com` | Optional. Gives each new site a built-in address `<slug>.<root>` (needs the wildcard DNS and edge config below). |
| `SITEBUILDER_SITE_POOL_CAP=32` | How many site databases the builder keeps open. |
| `SITEBUILDER_EDGE_SYNC=0` | Optional. The builder keeps `edge/sites.conf` in step whenever `<data>/edge` exists (see below). Set this to `0` to stop that. |
| `SITEBUILDER_SITES_DATA_ROOT` | Optional. Directory that holds each v2 site's files (`sites/<id>/`, with that site's database, media and releases). Default: the directory that contains `install.db`. |
| `SITEBUILDER_SOURCE_SECRET_KEY` | Used only when importing a standalone install with `npx tsx scripts/site.ts import`. The source install's secret key, needed only if that source stores secrets. Alternatively pass `--source-key-file`. Never printed. No default. |

**What you get**

- **Sites.** A platform operator creates a site from **Settings, Sites**, or with `POST /api/v1/sites` (`{ "name", "slug"? }`). Each new site gets `<data>/sites/<id>/` with its own `site.db`, media, releases and `current`, and the creator is its first admin. Someone who is not a member of a site gets a 404 there. Site #1 keeps its plain paths.
- **Switcher.** Builder pages for another site are at `/s/<slug>/…`; the left rail has a site switcher for people in more than one site ([04-gui.md](04-gui.md#several-sites)).
- **Invites.** On the first site, **Settings, Users** still sends the invite by email. On any other site, people live in `install.db`, and there is no per-site mail path yet: a brand-new person gets a one-time link (`/invite#token=…`), shown once to the admin who invited them, valid for 7 days, stored hashed; they set a name and password on that page. Someone who already has an account is given a membership and can sign in and open the site at once. Operators are made on the first site.
- **Worker and backups.** The worker drains every active site, and one site failing does not stop the others. One install-wide backup covers every site (ADR 0028).
- **Plugins** are installed per site, so two sites can run different versions of a plugin ([plugins.md](plugins.md)).
- **AI tokens** belong to a person and belong to one site; a token used on another site gets `401` ([agent-gateway.md](agent-gateway.md#make-a-token)).
- **Import.** `npx tsx scripts/site.ts import --from <copy dir> --slug <slug>` brings a standalone install in as a v2 site (#72). Always run it on a copy of the source data, never a live directory. If the source stores secrets, pass its key with `--source-key-file` or `SITEBUILDER_SOURCE_SECRET_KEY` (never printed). Re-running for the same source or slug is refused.
- **Domains and the edge config.** `server/services/multisite/domains.ts` keeps each site's hostnames in `install.db` (built-in `<slug>.<root>`, custom domains `pending` until an operator confirms the DNS, one primary, the rest redirect). `npm run edge-config -- --install <install.db> --out <dir> --sites-root <dir>` writes `sites.conf`: one nginx server block per v2 site with live domains, a 301 for redirect domains, and an empty 404 `default_server` for unknown hosts. Once `<data>/edge` exists, the builder keeps that file in step with `install.db` (a couple of seconds after start, every 10 seconds, and straight after a site is created; it only rewrites the file when the text changes). Set `SITEBUILDER_EDGE_SYNC=0` to stop that. The nginx entrypoint reloads when the file or a site's live maps change, and only after `nginx -t` passes. The shipped nginx config still does not include the file until you add the include at go-live; site #1 keeps its `PUBLIC_HOST` block. **Settings, Domains** is the manual-mode screen for this: on every site but the first, a site admin adds a custom hostname and sees the DNS records to create (a CNAME, or an ALIAS / flattened CNAME for a bare domain, pointing at the built-in address, and a TXT record at `_skewstone.<hostname>`). A platform operator confirms those records and puts the address live, or marks it failed. A live custom address can be made the primary; a custom address that is not the live primary can be removed. The first site's address stays in Settings, General (the list on Domains is read-only there). Every change syncs the edge config. Cloudflare for SaaS is not built yet.
- **nginx variable room.** Edge sites add per-site map variables, and the default 64-byte hash bucket is too small ("could not build variables_hash" from `nginx -t`). The shipped `deploy/nginx.conf.template` sets `variables_hash_bucket_size 128;` and `variables_hash_max_size 4096;`. Keep both lines if you use your own nginx config.

**Switching it on** is a staged, reversible job with its own checklist: [how-to/multisite-go-live.md](how-to/multisite-go-live.md).

**Rolling back.** Unset `SITEBUILDER_MULTISITE` (and the flags above it if you want) and restart. Site #1 works as before (people sign in again), and new sites stay on disk, unreachable, until it is set again. While only site #1 exists, `install.db` can be rebuilt from the site database (people sign in again). Once other sites exist, back it up with the site databases, because it is then the authority for roles, sessions and sites.

**Run the copy by hand.** `npm run install-db -- --site <sitebuilder.db> --install <install.db>` prints what changed. A second run with nothing changed prints all zeros.

**Not built yet** (planned in ADR 0025): Cloudflare for SaaS on the Domains screen, the cutover that moves skewstone.com in as a second site (the stage 7 import script is ready), and retiring the demo's process-wide sandboxes. Rolling a site back does not restore which plugin versions were enabled.

## Liquid Glass kill switch

Glass is off unless an admin turns it on for a site. To stop it quickly: set `SITEBUILDER_GLASS=off` and restart (the next render of every site drops the hooks; republish to rewrite live pages), or turn the site toggle off in Settings > Publishing, or roll the site back (releases pin the glass settings). For an instant stop without a rebuild, nginx can answer `/glass.js` with an empty script: pages then keep their normal buttons and cards.

## AI agent tokens

- An admin or operator token can create users (`invite_user` with `active: true`) and mint, rotate and revoke tokens from chat; the new secret is returned once. Minted tokens expire after 90 days unless the caller says otherwise. See [ADR 0018](decisions/0018-agent-gateway.md#amendment-7-december-2026-tokens-mint-tokens).
- **Provider choice:** minted secrets persist in chat history and the AI provider's logs. Run agents that hold admin or operator tokens on a provider or plan that does not train on your chats and has minimal or zero data retention.
- **Clean-up:** the audit log (`agent.token.created`, `agent.token.regenerated`, `agent.token.revoked`, `user.created`) names the token that acted. Revoke with `revoke_token`, Settings, Agents, or `npm run agent-token -- revoke agt_...`; `npm run agent-token -- pause-all` stops every token.

## Upgrades

- Releases follow semantic versioning; how a release is cut is in [releasing.md](releasing.md). Release notes say what changed in the block API ([ADR 0006](decisions/0006-site-layer.md)).
- Upgrade: take a backup, check out the new tag and rebuild the image (`docker compose build`; no image is published yet), then start it. On start the builder runs database migrations, migrates section documents forward where a section type changed, recompiles the render bundle with the site layer, and re-renders the whole site as a release (which can be rolled back).
- Read the CHANGELOG entry for the release first: it lists what breaks for self-hosters.
- If a migration fails, the builder does not start and the previous image can be run again against the backup.

## When the AI provider is down

The builder must be fully usable without the AI.

- If the provider times out, errors, or the key is rejected, the current AI turn stops cleanly: changes already made stay in the draft (each tool call is its own valid operation), and the panel says what happened.
- The panel then shows "The assistant isn't available right now. Everything else works as normal." with a retry button. Editing, preview, review and publish are unaffected.
- After 3 failures in 5 minutes the builder stops trying for 2 minutes (a simple circuit breaker) to avoid long waits.
- When a monthly cost cap is reached, the panel says so and the rest of the builder carries on.
