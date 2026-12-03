# 0021: Multisite is core: sites are first-class, one login, a role per site, plugins unique to each site

- **Status:** Accepted (Spencer, 2 Dec 2026). Built in stages 1 to 6 of [ADR 0025](0025-multisite-delivery-plan.md#progress-updated-3-dec-2026) and live on the internal install; stages 7 and 8 are planned.
- **Date:** 2026-12-02
- **Supersedes in part:** [ADR 0007](0007-single-site-install.md) ("one site per install", the operator flag on a user row, and "the operator cannot edit or publish content"). The rest of 0007 (Docker Compose install, Cloudflare Access in front of the builder) stands.
- **Touches:** [0003](0003-static-output.md) (static output), [0004](0004-incremental-publish.md) (publish), [0009](0009-sqlite-drizzle-and-jobs.md) (SQLite and jobs), [0018](0018-agent-gateway.md) (tokens), [0020](0020-plugins.md) (plugins), [0020 addendum](0020-addendum-public-demo.md) (demo sandboxes).
- **Companion:** [multisite-scoping.md](../multisite-scoping.md) has the module-by-module change list, the phases with sizes, and the gate tests.

## Summary

Make "a site" a first-class thing the install knows about, now, while there is only one real site, so nothing has to be retrofitted later (the WordPress Multisite mistake). In plain terms:

- **One install holds many sites.** Each site has its own database file, media, published files, plugin settings, brand, settings, tokens and members. An install-level database holds only the small shared part: who the people are, which sites exist, which domains point where, and the platform operators.
- **One login per person, a role per site.** Kate can be a publisher on one site and an admin on another. `can()` is told which site.
- **Plugins are unique to each site.** The same plugin has to be installed separately on every site that wants it. Code, settings, CSS and on/off all stay in the site's database, as they do today. There is no install-level plugin library. The process-wide block registry becomes one list per site, so site A's plugins and blocks never appear on or clash with site B's, and two versions of the same plugin can coexist.
- **Two settings levels, no inheritance.** Almost everything is a site setting. The install level is deliberately tiny. A new site copies defaults from a template once, at creation.
- **Domains.** An operator creates a site and it gets a built-in address, `<slug>.skewstone.com`. Custom domain certificates use Cloudflare for SaaS on one Skewstone zone. The site admin adds custom domains in Site settings > Domains. A domain belongs to exactly one site, and that is enforced by the database. The public front door is "hostname, then site".
- **Recommendation on storage: one SQLite file per site**, with an install-level file beside them. The honest trade-off is in [Options considered](#options-considered).

Nothing here changes how a visitor gets a page: the public site is still static files served by nginx behind Cloudflare.

## Context

[ADR 0007](0007-single-site-install.md) decided "one site per install in v1" and promised that because every table has a `site_id`, "multi-site later is a feature, not a rewrite". Spencer has now decided multisite should be core now. A site is the unit that owns pages, page types and templates, plugin state, brand, settings, tokens and roles.

The `site_id` column turned out to be necessary but far from sufficient. The next section records what the code does today, checked against `test/kate-publisher-usecase` at `125b793`.

## Current state (as built, at 125b793)

### The install is one process, one database, one site

| Thing | Where it lives today | Evidence |
| --- | --- | --- |
| Database | One SQLite file, `SITEBUILDER_DB_PATH` (compose: `/var/lib/sitebuilder/data/sitebuilder.db`). WAL, foreign keys on, busy timeout 5 s. 34 tables, 11 migration files. Opened once at boot by a Nitro plugin and held in a module variable. | `server/plugins/01.database.ts`, `server/utils/state.ts`, `server/db/client.ts`, `server/db/schema.ts` |
| "The site" | `useServiceCtx()` calls `getOnlySite(db)`, which is `SELECT * FROM sites` and takes the first row. The id is cached for the life of the process. If there were two rows it would silently serve whichever came first. | `server/utils/state.ts`, `server/services/site.ts:18` |
| Service context | `ServiceCtx = { db, siteId, registry, now }`. Every service function takes it. This is the good news: the seam is already there. | `server/services/context.ts` |
| Base URL and hostname | Three separate sources, none of them a site property: `SITEBUILDER_ORIGIN` (builder origin, used for CSRF, invite links, OAuth redirects, agent preview links), `PUBLIC_HOST` (nginx `server_name` and fallback canonical origin), and `sites.primary_domain` (a free text column). | `server/middleware/api-auth.ts`, `server/services/render.ts:1899` (`siteOrigin`), `deploy/nginx.conf.template`, `deploy/nginx-entrypoint.sh` |
| Primary domain | A text column validated only by a regex (`/^[a-z0-9.-]{3,253}$/`). Not verified, not unique, not tied to DNS or nginx. Read in about ten places (canonical URLs, sitemap, robots, agent test URLs, address confirmation, the sidebar link). | `shared/settings.ts:91`, `server/services/settings.ts`, `server/services/{publish,address}.ts`, `server/services/agent/{gateway,changes}.ts` |
| Site settings | One JSON column on the `sites` row (`settings`), with one zod schema: title pattern, tracking, SEO, AI, mail, agent pause and webhook, allowed embed providers. So "site settings" already exist as a per-site thing. | `shared/settings.ts`, `server/services/settings.ts` |
| "Install settings" | There is no install level in the database. It is environment variables (about 55 `SITEBUILDER_*` names): secret key, Access team and audience, Cloudflare zone and token, backup destination, plugin repository and signing keys, Turnstile, demo mode, agent gateway switches. | `grep SITEBUILDER_` over `server/ shared/ app/ scripts/` |
| Secrets | A `secrets` table per site (`ai_api_key`, `cloudflare_token`, `google_oauth_client_secret`, plus OAuth tokens), encrypted with one install-wide key (`SITEBUILDER_SECRET_KEY`). | `server/services/auth.ts:207` |
| Media | Directory from `SITEBUILDER_MEDIA_DIR` (default `<data>/media`), with `originals/` and `renditions/`. nginx serves `/media/` from one `alias`. | `server/utils/state.ts`, `deploy/nginx.conf.template` |
| Releases | `<site root>/releases/<id>/` and a `current` symlink, from `SITEBUILDER_SITE_ROOT`. Renamed into place atomically. nginx's `root` is `.../site/current`. | `server/services/release.ts`, `deploy/nginx.conf.template` |
| Edge maps | `redirects.map`, `redirect-status.map`, `cache-tags.map`, `csp.map` are written into each release and included by nginx as `map $uri ...`. They are keyed by path only, with no host. A shell loop in the nginx container reloads nginx when `current` or a map changes. | `server/services/release.ts` (`writeSiteFiles`), `deploy/nginx-entrypoint.sh` |
| Cache purge | One Cloudflare zone id from the environment (`SITEBUILDER_CLOUDFLARE_ZONE_ID`). Tags are `page-<id>`, `shell`, `media`. `shell` and `media` are the same string for every site. | `server/services/cloudflare.ts`, `release.ts` |
| Worker | One loop in the builder process, started with handlers built from the single set of paths (`siteRoot()`, `mediaDir()`). | `server/plugins/02.worker.ts` |
| Plugins | The block registry and the plugin runtimes (compiled templates, CSS) are process-wide variables, rebuilt at boot and after plugin changes from one site's rows. Plugin code is stored per site, as blobs in `plugin_files`. Settings per site in `plugin_settings`. | `server/utils/state.ts` (`setBlockRegistry`), `server/services/plugins/{load,runtime}.ts`, `server/services/render.ts:521`, `server/db/schema.ts` |
| Backups | An online backup of the one database file plus the media originals, encrypted, to one destination (`SITEBUILDER_BACKUP_DIR` or `SITEBUILDER_BACKUP_S3_*`). Restore overwrites one db path and one media dir. | `server/services/backup.ts`, `scripts/restore.ts` |
| Deploy | One builder container, one nginx container, three volumes (data, media, site). `PUBLIC_HOST` and `BUILDER_HOST` are substituted into one nginx template. The `deploy/skewstone/` bundle is a separate hand-written nginx for skewstone.com, docs, plugins, the demo and the demo builder. | `deploy/docker-compose.yml`, `deploy/nginx.conf.template`, `deploy/skewstone/` |

### Operator versus admin, sessions, tokens

- **A user is a row in `users`**, scoped by `site_id`, with `email` unique per site (`users_site_email`), one `role` (publisher, editor, admin, `NOT NULL`) and an `is_operator` boolean. A person on two sites would be two unrelated rows with two passwords.
- **Sessions** (`sessions`) and invite/reset tokens (`auth_tokens`) are per-site rows pointing at that user row. The cookie is `sb_session`, holding a random token whose sha-256 is the row id. 12 hours idle, 14 days absolute.
- **`can(actor, action)`** (`shared/roles.ts`) takes `{ role, isOperator }`. Three actions are "operator actions": `system.read` (operator only), `backups.manage` and `secrets.write` (operator, or admin). Every other action is a minimum role on the ladder. There is no site argument because there is only one.
- **Operator is not "without content rights" in code.** ADR 0007 and `docs/04-gui.md` say the operator cannot edit or publish. In the code an operator is a flag on a user who also has a content role, so an operator who is also an editor can edit and publish. Nothing removes content rights from an operator.
- **Any admin can make anyone an operator.** `POST /api/v1/users` and `PATCH /api/v1/users/:id` accept `isOperator` and only require `users.manage` (admin). In one site that is harmless: the admin is the owner. In a multi-site install it would let a site admin make themselves a platform operator. This is a hole to close as part of the work, not carry over.
- **Agent tokens** (`sbt_...`, `agent_tokens`) are per-site rows. `authenticateAgent` hashes the bearer secret, looks it up filtered by `site_id`, then reads the owner's `users` row and acts as that role. Since 2 Dec 2026 a token is its owner (`0009_token_is_its_owner`).
- **Cloudflare Access** is checked in `server/middleware/00.access.ts` against one team domain and audience. It gates the builder hostname and is independent of the app login.
- **CSRF**: writes to `/api/v1/` must carry an `Origin` equal to `SITEBUILDER_ORIGIN`.

### What the `site_id` column does and does not give us

- 31 of the 34 tables carry a `site_id` column, and most services filter by `ctx.siteId`.
- By a crude search over statements in `server/` and `scripts/`, roughly **208 of 453** do not mention `siteId` (mostly lookups by primary key). That is fine with one site. In a shared database it is a cross-site data leak waiting for one careless route. Treat the number as an order of magnitude, not an audit.
- Things that are site-scoped by design today but should not be once there is a real identity: `users`, `sessions`, `auth_tokens`.
- Things that are per site today but that Spencer wants per install: email sender and Gmail connection, Cloudflare token. Plugin code (`plugin_files`) stays per site (decided 2 Dec 2026). The process-wide block registry and plugin runtimes must still become per site.
- Things that are process-global and must become per site: the block registry, the plugin runtimes, the worker's paths, `PUBLIC_HOST`, `SITEBUILDER_ORIGIN` as a base for site links, the Cloudflare zone.

### The demo already proves most of the pattern

`server/services/demo-sandbox.ts` gives every demo visitor their own database file, media directory and published site (`sandboxes/<id>/{sitebuilder.db,media,site}`), opened on demand through `AsyncLocalStorage`, capped and evicted by LRU, with a worker that loops over the open ones and an nginx `try_files` that picks the visitor's tree from a cookie. `useServiceCtx()` and `mediaDir()` already branch on "which database handle for this request". One hack came with it: Nitro does not keep `AsyncLocalStorage` across middleware, so `server/plugins/04.demo-request.ts` replaces the h3 handler after startup. A multisite design should not depend on that hack (see [Request flow](#request-flow)).

### Surprises worth knowing before reading on

1. Admins can grant the operator flag (above).
2. Operator has no real "no content rights" rule in the code (above). ADR 0007 said they cannot edit or publish; Spencer has now decided the opposite (god mode, see [Decision 2](#2-one-login-per-person-a-role-per-site-membership)).
3. Email is unique per site, not per person, and sessions, invites and tokens are per site. "One login" is a real change, not a column.
4. The `/_test/<uuid>/` prefix is reserved and not served. Agents are no longer told about it (2 Dec 2026); a route that serves it waits on a security review.
5. nginx maps are keyed by `$uri` only, and the cache tags `shell` and `media` are identical for every site. On a shared Cloudflare zone, one site's publish would purge another's shell and media.
6. The block registry and plugin runtimes are process-wide, and plugin code lives in the site's database. That is the biggest real blocker, bigger than the data model.
7. `sites.primary_domain` is just text. Any admin can type any domain.
8. Spencer's install-level list includes "email delivery", but the code sends mail per site (a Gmail connection and from address per site). A shared login means invite and reset mail cannot be per site.

## Decision

### 1. A site is a first-class unit, with its own storage

**Recommendation: one SQLite file per site, plus one small install-level SQLite file.** Per-site means: `site.db`, `media/`, `releases/` and `current`, all under one directory per site. The install file (`install.db`) holds the shared part.

Options and the honest trade-offs are below. The deciding points: the code already looks up "the handle for this request" (the demo), per-site isolation makes the roughly 208 id-only queries safe by construction, backup/restore/export/delete of a site becomes a file operation, and SQLite's single writer stops being shared across sites.

### 2. One login per person, a role per site membership

- A **person** (identity) is one row in `install.db`: unique lowercase email, name, password hash, status.
- A **membership** says "this person has this role on this site", with its own status and an invite state. Roles stay `publisher < editor < admin` (approver became admin in migration 0010, 2 Dec 2026).
- **Platform operator** is a flag on the identity, at install level. It is no longer a flag in a site's user table. Decided 2 Dec 2026: operator is "god mode". A platform operator has full access to the whole install, including all content on every site, with no site membership or site role needed. The rationale is the NOC use case: an operator can log in and remove offending content on any site without finding that site's admin. This reverses the earlier stance (and ADR 0007) that an operator has no content rights unless they hold a membership.
- Only an existing operator may grant or clear the operator flag. A separate code fix for this grant hole is in progress on `fix/operator-and-cache-gaps`.
- All operator actions across sites are audit-logged (actor, site, action, time).
- `can(principal, siteId, action)` takes the site. A platform operator is allowed every action on every site.
- Sessions are install-level: one cookie, valid across sites, with the site chosen by the URL and checked against memberships on every request.

### 3. Plugins: unique to each site (decided 2 Dec 2026)

Spencer decided that plugins are unique to each site. The same plugin has to be installed separately on every site that wants it. There is no install-level shared plugin library, no per-site version pins against a shared library, and no cross-site upload permissions. Each site's admin installs its own, as today.

- Plugin code stays in the site's database (`plugin_files`), with settings, CSS, on/off and proposals in the existing `plugin_*` tables. `plugin.install` and `plugin.configure` are both Editor (Spencer, 2 Dec 2026, 18:34 BKK). There is no `plugin.library` action. Origin confirmation by the operator stays as it is today.
- The work is to make the **process-wide block registry and plugin runtimes per site**, built only from that site's installed plugins, cached by site and a plugin-state version. Site A's plugins and blocks must never appear on or clash with site B's. Two versions of the same plugin, installed on different sites, must coexist in the same process.
- Trade-offs, accepted: the same plugin is installed and updated separately on each site, and versions can drift apart. At a handful of sites that is fine. A later "copy plugin to another site" helper can be added if it gets annoying; it is out of scope here.

### 4. Settings: two levels, no inheritance

- **Site settings** (in the site's database): name, domains and redirects, brand, menus and site parts, publishing and indexing, tracking, donation forms and embeds, SEO, AI choices and caps, agent pause and webhook, plugin settings and CSS, mail "reply as" details if kept, and the site's secrets (AI key, Google client secret, agent webhook).
- **Install settings** (in `install.db`, with the environment still holding bootstrap values): site list, platform operators, signing keys and trusted publishers, the official plugin repository setting (a site fetches an official package from there, then stores it in its own database), email delivery (the single mailer for invites, resets and system mail), backup destination, Cloudflare account token and zone (for the shared edge), resource limits (open sites, upload sizes, sites per install), the built-in address root domain.
- **No inheritance.** A site never falls back to an install value for a site setting. There is no merge order to reason about. A new site is created from a **site template** that copies defaults once. Changing the template later does not change existing sites.

### 5. Domains

- The operator creates a site (name, slug, template). It immediately gets a **built-in address**, `<slug>.skewstone.com` (decided 2 Dec 2026). It works with no DNS work by the site. This needs a wildcard `*.skewstone.com` DNS record and certificate. Creating that record still requires Spencer's explicit OK at the time; this ADR does not create it.
- The site admin adds **custom domains** in Site settings > Domains. The screen shows the DNS records to create, verification state, certificate state, which domain is primary, and which others redirect to it.
- **A domain belongs to exactly one site**, enforced by a unique index on active domains in `install.db`. Several sites may have a pending claim on the same name, but only one can complete verification. A pending claim never receives traffic.
- **Hostnames are normalised** (lowercase, no port, no trailing dot, punycode for non-ASCII) before lookup and before storing. IP literals and names under the built-in root are refused as custom domains.
- The **front door** is `hostname -> site`. nginx resolves it from a generated config. The builder also has a resolver for the few dynamic paths on a site's host (the verification challenge, and `/_test/` (reserved, not served today) when it is built). An unknown host gets an empty 404 and never another site's content.
- **Preview and test addresses (`/_test/<uuid>/ (reserved, not served today)` and the like) stay on the built-in address**, never on a custom domain, so a preview can never be indexed or cached under the real domain.
- Built-in addresses send `X-Robots-Tag: noindex` once the site has a verified primary custom domain, so the two do not compete in search.

### 6. The showcase and the admin demo become sites

The showcase site (seeded from Riverside) and the demo sandboxes stop being special cases. A demo visitor's sandbox is an ephemeral copy of a site directory, which is already what it is. The Riverside content moves into a **site template** that both the showcase and the demo golden snapshot use.

## Options considered

### A. One database file per site, plus `install.db` (recommended)

| Strengths | Costs |
| --- | --- |
| A bug in one query cannot read another site's rows. This matters because about half of today's statements filter on the primary key only. | The upgrade has to migrate N files, with a partial-failure story (some sites on the new schema, some not). |
| Backup, restore, export, copy to another install, and delete are file operations. Restoring one site cannot touch another. | Cross-site reads ("all sites with last published time") need either a fan-out or small denormalised fields kept in `install.db`. |
| SQLite's one writer is per site. A big publish or media job on one site does not block edits on another. | More open file handles and WAL files. Needs an LRU pool of open sites (the demo already does this). |
| Matches what exists: tests already create one in-memory database per test, and the demo sandbox is a per-visitor file. | No atomic transaction across `install.db` and a site file. Provisioning a site is a short ordered procedure with a clean-up rule, not a single transaction. |
| Code change is mostly plumbing (which handle), not rewriting 450 queries. | Foreign keys from site tables to `users` cannot point into `install.db`. Needs a small per-site `people` table (see data model). |
| A site backup is one directory and one file, including that site's plugin code. Two sites can run different versions of the same plugin with no shared library. | At very large site counts, handle and file count become a limit. Design target is a few hundred sites per install. Beyond that, ADR 0009's Postgres door is the answer, not this design. |

### B. One shared database with `site_id` on every table

| Strengths | Costs |
| --- | --- |
| One file to migrate, back up and query. Cross-site reporting is a join. | Isolation depends on every one of about 450 statements being right, forever. SQLite has no row-level security to catch a miss. A wrapper that injects the site filter is a large rewrite and still bypassable. |
| One handle, no pool, no LRU. | One writer for all sites. Publish, renditions, backups and an editor's autosave compete. |
| One transaction can span site and identity data. | Restoring or deleting one site means row surgery across 34 tables. A backup of one site is not a file copy. |
| | The user and session tables still need the same install-level split as A. |

B is less code to start, and more risk and more operational pain once there are several sites. A needs more care around migrations and provisioning, and fails more safely.

### C. A separate install (container, data) per site

This is the status quo times N. It needs no code change, and gives up one login and a single operator view. Not chosen, because it does not meet the goal. It remains the right answer for a site that must be physically isolated.

## Design

### Data model

#### `install.db` (new, small)

| Table | Columns (main ones) | Notes |
| --- | --- | --- |
| `identities` | `id`, `email` (unique, lowercase), `name`, `password_hash`, `status` (invited, active, deactivated), `platform_operator` (bool), `created_at`, `last_login_at` | One per person. |
| `memberships` | `identity_id`, `site_id`, `role`, `status` (invited, active, removed), `invited_by`, `created_at` | Primary key `(identity_id, site_id)`. The source of truth for who can do what where. |
| `sessions` | `id` (sha-256 of token), `identity_id`, `created_at`, `last_seen_at`, `expires_at` | Moved from per-site. |
| `auth_tokens` | invite and reset tokens, purpose, expiry, optional `site_id` | Invite tokens can name a site. |
| `sites` | `id`, `slug` (unique), `name`, `status` (provisioning, active, archived, deleted), `storage_ref` (legacy or v2), `template_id`, `created_at`, `deleted_at`, small cached fields (`last_published_at`, `primary_host`) | The directory of sites. Cached fields are updated by site events and can be rebuilt. |
| `domains` | `id`, `site_id`, `hostname` (normalised), `kind` (builtin, custom), `role` (primary, redirect), `status` (pending, verifying, active, failed, removed), `verification` (token, method), `cert_status`, `edge_ref` (for example a Cloudflare custom-hostname id), `created_at`, `verified_at` | Unique index on `hostname` where status is active. Index on `site_id`. |
| `slug_tombstones` | `slug`, `released_at` | A deleted site's slug is held back (suggest 30 days) so nobody inherits its links. |
| `trusted_keys` | official and extra signing keys, publisher names | Today these are `official-keys.ts` plus env. Signing keys stay install-level so every site verifies official packages the same way. They are not a plugin library. |
| `install_settings` | key, JSON value | Mailer, backup destination, Cloudflare account, limits, built-in root domain. Environment values seed it at first boot and win when set. |
| `audit_events` | operator-level events (site created, operator granted) | Site events stay in the site's own audit table. |
| `schema_versions` | `site_id`, `schema_version`, `migrated_at`, `last_error` | Lets the upgrade and the worker see which sites are behind. |

#### `site.db` (per site, the existing schema, minus what moved)

- Keeps: `pages`, `versions`, `draft_ops`, `templates`, `site_parts`, `brand_packs`, `media`, `media_crops`, `embeds`, `redirects`, `releases`, `jobs`, `reviews`, `review_comments`, `audit_events`, `ai_sessions`, `ai_messages`, `memory_entries`, `notifications`, `secrets`, `oauth_states`, `page_briefs`, `agent_tokens`, `agent_changes`, `agent_soul_proposals`, `agent_calls`, `plugins`, `plugin_files`, `plugin_settings`, `plugin_proposals`.
- `sites` shrinks to one row: the site's own settings JSON, name, locale. `primary_domain` becomes a read-only cache of `install.db`'s primary domain, then goes away.
- `users` becomes **`people`**: `id` (equal to the identity id), `display_name`, `email_snapshot`, `role_snapshot`, `status`. It exists so that existing foreign keys (ten foreign keys point at `users`) and audit screens keep working inside one file. It is written by the membership code, never by routes. Authority stays in `install.db`; a snapshot that drifts changes what a name looks like, not what anyone is allowed to do.
- `sessions` and `auth_tokens` move out. `plugin_files` stays in the site file.
- `site_id` columns stay for now (cheap, harmless, and they keep the existing queries and unique indexes working). They can be dropped much later, if ever.

### Request flow

```
Visitor -> Cloudflare (cache key includes host; tags carry the site id)
        -> origin nginx
             map $host -> site id   (generated from install.db domains; unknown host -> empty 404)
             root  <sites>/<site id>/site/current
             maps  per site: redirects, cache tags, CSP (keys are per server block)
             /media/ -> <sites>/<site id>/media/renditions/
        -> static file

Builder user -> Cloudflare Access (one builder hostname) -> nginx -> Node
             1. Access check (unchanged)
             2. CSRF origin check against the builder origin (unchanged, install-level)
             3. session cookie -> identity (install.db)
             4. site from the URL: /api/v1/s/<slug>/...  (rewritten to /api/v1/..., site in event.context)
             5. membership lookup for (identity, site); none -> 404, not 403
             6. site runtime: open handle from the pool, registry, paths
             7. can(principal, siteId, action), then the same service code as today

Agent        -> /agent/s/<slug>/mcp  (token looked up in that site's file; a token for A never matches B)
Worker       -> loops over active sites; one SiteRuntime per site; handlers built per site
Preview URL  -> <builtin host>/_test/<uuid>/ (reserved, not served today)  (Node resolves host -> site; needs the security review first)
```

Choices that matter:

- **The builder stays on one hostname behind Cloudflare Access.** The site is in the path, not the hostname, so there is one cookie, one Access application, one CSRF origin, and two tabs on two sites do not share an ambient "current site".
- **No ambient "current site".** The site comes from the URL on every request. After there is more than one site, a request with no site gets a site picker, never a default. While an install has exactly one site, old URLs (`/api/v1/...`, `/agent/mcp`) keep working as aliases to it, which is what makes the migration zero-downtime for connectors.
- **Explicit context instead of `AsyncLocalStorage`.** Almost all routes go through `defineApi((event, ctx) => ...)`, which already has the event. Put the site runtime on `event.context` and have `useServiceCtx(event)` read it. The few callers that do not (`server/routes/agent/*`, `ai/sessions/[id]/messages.post.ts`, `api-auth` middleware, the worker) get it passed in. This avoids the Nitro handler replacement the demo needed.
- **Site UI routes** are `/s/<slug>/...`. The existing 28 pages can be mounted under that prefix with the Nuxt `pages:extend` hook without moving files (to be proven in a spike, see the scoping doc).
- **Unknown or unverified host fails closed**: the nginx `default_server` for the public port returns an empty 404.

### Roles

```ts
// shared/roles.ts (shape, not final code)
type Principal = { identityId: string; platformOperator: boolean }
type SiteRole = 'publisher' | 'editor' | 'admin'
can(principal, site: { id: string; role: SiteRole | null }, action): boolean
```

- Site actions (everything in `ACTIONS` today) need a membership and compare the site role as now. No membership means no, except for a platform operator.
- **A platform operator has full access to the whole install** (decided 2 Dec 2026): every site action and every operator action (`system.read`, `backups.manage`, `secrets.write`, and the new install actions), on every site, with no membership required. This is the NOC use case: an operator can log in and remove offending content on any site without finding that site's admin. It reverses the earlier "no content rights without a membership" stance and ADR 0007's "cannot edit or publish".
- A site **admin** still has `backups.manage` and `secrets.write` on their own site, as today, but cannot grant the operator flag.
- **Only an existing operator can grant or revoke the platform operator flag.** `isOperator` comes out of the site user routes. A separate code fix for this grant hole is in progress on `fix/operator-and-cache-gaps`.
- **All operator actions across sites are audit-logged** (actor, site, action, time). Site-scoped actions are written in that site's audit table; install-level events (site created, operator granted) stay in `install.db`.
- `plugin.install` and `plugin.configure` are both Editor (2 Dec 2026, 18:34 BKK). There is no `plugin.library` action.
- New actions: `members.manage` (site admin, replaces `users.manage` for adding people to that site), `domains.manage` (site admin), `site.create` and `site.delete` (operator).
- On migration, every existing `is_operator` user becomes a platform operator, and keeps their site membership and role.
- Memberships are loaded per request (a short cache, invalidated on change). Deactivating an identity kills all its sessions. Removing a membership affects only that site.

### Disk layout

```
<data>/                              (one volume; site #1 may stay on its three legacy mounts, see Migration)
  install.db  (+ -wal, -shm)
  sites/<site-id>/
    site.db   (+ -wal, -shm)
    media/originals/  media/renditions/
    releases/<release-id>/    current -> releases/<release-id>
    tmp/
  edge/
    sites.conf, hosts.map     generated from install.db, read by nginx
  backups/<site-id>/...       local store; S3 prefix is <prefix>/<site-id>/
```

- nginx gets read-only access to `sites/*/media/renditions`, `sites/*/releases`, and `edge/`.
- The site id is a generated opaque id, never the slug, so a rename changes no path.

### Edge (nginx and Cloudflare)

- A small generator in the builder renders `edge/sites.conf` from `install.db` (one `server` block per active domain group, `server_name` set to the site's domains, `root` and `alias` set to that site's directories, redirects for non-primary domains). The existing shell watcher in `deploy/nginx-entrypoint.sh` is extended to also watch the generated files, with the same "test, then reload" rule.
- Per-site redirect, cache-tag and CSP maps remain files in each release, included per server block, so keys stay path-only and cannot collide.
- **Cache tags get a site prefix** (for example `s_<short id>:page-<id>`, `s_<short id>:shell`, `s_<short id>:media`) before a second site shares a Cloudflare zone. Purge by tag is then per site.
- **Cloudflare for SaaS custom hostnames**, on one Skewstone zone, is the accepted way to add custom domains and certificates (decided 2 Dec 2026). Cloudflare zone and token are one install setting, not one per site. One API call per domain returns the DNS records to show and a certificate status to poll. It allows a free quota of 100 hostnames per account and charges $0.10 per extra hostname, from Cloudflare's published plans page checked on 2 Dec 2026. It supports verifying ownership with a DNS TXT record or an HTTP token, and the front door has to be able to serve that token on the site's own host. The code sits behind an interface so a manual mode (operator pastes records, marks verified) can work first. Creating hostnames, DNS records or certificates still needs Spencer's explicit OK at the time; this ADR does not create them.

## Migration: the current single site becomes site #1, with no downtime

Visitors are never affected by builder restarts: the public site is static files served by nginx. "Zero downtime" here means the public site stays up throughout, the builder has no more than a restart blip, and every step can be rolled back by turning a switch off. Each phase ships on its own and leaves a working install. Sizes are rough days for one engineer who knows the code (S about 2, M 3 to 5, L 5 to 10); detail and module lists are in the [scoping doc](../multisite-scoping.md).

| Phase | What | Size |
| --- | --- | --- |
| 0 | Gate tests, then a seam refactor with no behaviour change: a `SiteRuntime`, explicit context, path accessors per site, per-site registry and runtimes, worker handlers built per site. Still one site, same paths. | M to L |
| 1 | `install.db`. Copy users into `identities` and `memberships`, the site into `sites`, `primary_domain` into `domains`, sessions across (hashes, so nobody is signed out). Site #1 keeps its existing file and legacy paths (`storage_ref = legacy`). Old and new code both run. | L |
| 2 | Roles by membership, `can(principal, site, action)`, close the operator-grant hole, platform operator as god mode (full content access, audit log). | M |
| 3 | Per-site block registry and plugin runtimes. Plugin install stays per site, as today. Site A's plugins never appear on or clash with site B's; two versions of the same plugin coexist. | M |
| 4 | Domains and the front door: verification, generated nginx, per-site cache tags, built-in address, the `/_test/` (reserved, not served today) route (after review), Cloudflare interface and a manual mode. | L |
| 5 | The second site: provisioning, site template copy, slug rules, switcher UI, `/s/<slug>` routes, worker over many sites, handle pool, per-site backups, `storage_ref = v2` layout. | L |
| 6 | Showcase and demo as sites: a template for Riverside, `buildDemoGolden` uses it, retire the handler replacement and the ALS demo path. | M |
| 7 | Contract: drop `users.role`, `users.is_operator`, `getOnlySite`, env fallbacks, legacy aliases (`/api/v1/...` without a site, `/agent/mcp`). | S |

Rules that make it zero-downtime:

- **Expand, then contract.** New tables and columns first. Old columns stay until phase 7. Every migration is additive and re-runnable.
- **Site #1 never moves.** It keeps its database, media and release paths. `storage_ref = legacy` makes the path resolver return the three configured legacy locations, so nginx and the compose mounts do not change. New sites use the new layout. Moving site #1 into `sites/<id>/` is an optional, separate, reversible step after phase 5.
- **A switch back.** Until phase 7, the old single-site code path works on a migrated database. The test for that is a gate test.
- **The builder blip**: a restart with the new image. Sessions survive because their hashes were copied.
- **Existing agent connectors** keep working through the alias to the one site. Tokens in `site.db` do not change.

## Gate tests (write these first)

Full list in the scoping doc. The ones that would catch the mistakes this ADR is trying to avoid:

1. Two sites in one install: the same page path, slug and plugin on both, and a page id from A is not found through B.
2. `can()` matrix: Kate publisher on A and admin on B, no membership means no (unless the person is a platform operator), a platform operator without a membership can edit content on any site, a site admin cannot grant the operator flag, and every operator action is audit-logged (actor, site, action, time).
3. Hostname resolution: normalisation, one active domain per site enforced, pending claims receive no traffic, built-in root cannot be claimed, unknown host is an empty 404.
4. Plugin: the same plugin installed separately on A and on B (or only on A). B's registry lacks the block if it is not installed there. A's CSS is absent from B's release. Two versions of the same plugin coexist on A and B without clashing. Installing on A never makes the block appear on B.
5. Release and edge: A and B publish to different directories and flip `current` independently, cache tags carry the site prefix, generated nginx config exposes no site's files on another site's host.
6. Token and session: a token for A is rejected at B, one session works on both with different roles, deactivating a membership affects only that site.
7. Migration: a fixture of today's single-site database goes through phase 1; site tables are unchanged byte for byte; re-running it changes nothing; the old code path still reads the migrated database.
8. Worker: jobs for A and B both drain, a failing handler in A does not hold up B, and a site evicted from the pool is reopened when it has pending jobs.

## Risks

| Risk | Likelihood and effect | What reduces it |
| --- | --- | --- |
| A route uses a global instead of the site context and writes to the wrong site. | Medium. Worst case: cross-site data change. | Explicit context from the URL, no default once there are two sites, a lint or test that bans `getOnlySite`, `process.env.SITEBUILDER_*` path reads and module-level site state outside `server/utils/site-runtime.ts`. Per-site files make a miss a wrong-file bug, not a leak inside one table. |
| Per-site migration fails halfway. | Medium. Some sites stuck on the old schema. | Migrate lazily on open plus a `migrate --all` step with a report. A schema-version table. Refuse to serve a site whose file is newer than the code. Keep a pre-migration copy per site (cheap with SQLite online backup). |
| Cloudflare cache shared across sites. | High if tags are not prefixed. | Prefix tags (phase 4) before a second site shares a zone. Include host in the cache key (default). |
| Subdomain or domain takeover. | Medium. | Verification before traffic. Unique active index. Slug tombstones. Remove the edge hostname when a domain is removed. |
| An operator or admin escalates through the user routes. | Exists today. | Close in phase 2, with a regression test. |
| Handle and file descriptor limits as sites grow. | Low at tens of sites. | LRU pool with a cap and a metric. Document the design target. |
| The worker polls many files every second. | Low. | Poll only sites with recent writes plus a slow sweep, as the demo loop will need to as well. |
| nginx reloads on every publish. | Low. Reloads are graceful. | The existing 2 second debounce in the watcher, and only changed server blocks need a regenerate. Measure before optimising. |
| Plugin code from one site's author runs for others. | Low. Plugins are declarative templates and CSS (ADR 0020), stay in the site's own database, and are not enabled anywhere until that site turns them on. | Each site's registry is built only from that site's installed plugins. There is no promote-to-library path. |
| Docs and agent-facing text still say "one site per install". | Certain. | The scoping doc lists the files. Regenerate the agent docs in the phase that changes the API (`scripts/agent-docs.ts`). |
| People with two emails get two identities. | Low. | Accept. Email is the identity. Merging is a later admin tool. |

## Open questions for Spencer

Each has my default, so a "yes, go with your defaults" is enough to start phase 0.

Already decided on 2 Dec 2026:

- Plugin uploads, a shared library, and version pins (see [Decision 3](#3-plugins-unique-to-each-site-decided-2-dec-2026)): plugins are unique to each site.
- Custom domain certificates (see [Decision 5](#5-domains)): Cloudflare for SaaS on one Skewstone zone. Cloudflare zone and token are one install setting.
- Built-in address root (see [Decision 5](#5-domains)): `<slug>.skewstone.com`. A wildcard `*.skewstone.com` DNS record is required, and still needs Spencer's explicit OK at the time it is created. Nothing is created by this ADR.
- Operator and content (see [Decision 2](#2-one-login-per-person-a-role-per-site-membership)): operator is "god mode", with full access to the whole install, including all content on every site, and no site role needed. The rationale is the NOC use case. All operator actions across sites are audit-logged (actor, site, action, time). Only an existing operator may grant or clear the flag.

1. **Builder URL shape. Resolved 3 Dec 2026 (Spencer): one builder hostname, with the site in the path (`/s/<slug>`).** The original question: one builder hostname with the site in the path (`/s/<slug>`, my default), or one builder hostname per site? Path means one login cookie and one Cloudflare Access app. Hostname per site is cleaner for a charity that wants "its own" admin address but costs an Access application and DNS per site.
2. **Operators.** Platform operators only, with the existing operator users converted (my default)? Or does a hosting partner also need a per-site operator who is not a platform operator?
3. **Mail.** One install-level mailer for invites and resets (my default, forced by one login). Do sites also need their own "send as" for site notifications, or can that wait?
4. **Deleting a site.** Operator-only, soft delete with the slug held for 30 days and the files kept for a grace period (my default)? Can a site admin archive a site themselves?
5. **Scale target.** I assumed up to a few hundred sites per install, with a pool of about 64 open at once. Right order of magnitude?
6. **Site templates.** A template is an exported site (pages, page types, brand, site parts, settings, with no members, secrets or domains), with Riverside as the first. Also: do we want export and import of a site between installs? Per-site files make it nearly free, but it is scope.
7. **Existing connectors.** How long do the un-prefixed `/agent/mcp` and `/api/v1/...` aliases stay, after the second site exists? (My default: until phase 7, then removed with notice.)
8. **The `site/` layer (ADR 0006).** Custom code stays per install, not per site. Agree?
9. **The `/_test/<uuid>/ (reserved, not served today)` route.** It already has an unbuilt security review attached. Is the review part of phase 4, or separate and earlier?

A possible UI label such as "Platform owner" (instead of "operator" or "platform operator") is an open nicety, not a decision.

## Interaction with the Riverside step-1 work

I could not read the other worker's branch (it is not on the remote at the time of writing), so this is inferred from where Riverside lives in the repository, not from a diff.

Likely overlap, in order of risk:

- `server/services/demo-golden.ts`: builds the Riverside Community Pantry golden snapshot. It calls `createSite(...)` with `primaryDomain: 'demo.skewstone.com'`, creates the `DonationEmbed` with `formId: 'riverside-pantry-form'`, and writes a `golden/{sitebuilder.db, media, site}` tree. Phases 1 and 5 change the `createSite` signature and `primaryDomain` (it becomes a domain row), and phase 6 turns this content into a site template. A textual conflict here is likely if both change the file.
- `server/services/seed-data.ts` (`STARTER_TEMPLATES`) and `scripts/seed.ts`: if step-1 edits the page types or starter content, phase 6's template has to read the same source.
- `tests/helpers.ts` (`setup()` calls `createSite`), `tests/demo-sandbox.test.ts`, `tests/api/demo.test.ts`, `tests/e2e/demo.spec.ts`.
- `deploy/skewstone/nginx.conf` (the demo-site block, which serves `golden` and `sandboxes/<id>` by cookie) and `docs/decisions/README.md`, if step-1 adds a row or edits that block. Phase 6 replaces the demo block's lookup, not its layout.

This ADR is docs only and touches `docs/decisions/README.md`, `docs/decisions/0007-single-site-install.md` (one note) and two new files. A merge conflict is limited to the README table.

What I suggest, so step-1 does not make multisite harder:

1. Land step-1 before phase 6, and before any phase that changes `createSite` or `primary_domain`.
2. Keep the Riverside content in one module that both `buildDemoGolden` and a future template creator import, instead of inline in the golden builder.
3. Rules for any new code written now: filter by `ctx.siteId`; take paths from `mediaDir()` and `siteRoot()` (not from `process.env` directly); do not add module-level state that is really per-site; do not add new reads of `sites.primary_domain` or `PUBLIC_HOST` (go through `siteOrigin()`); do not add role checks outside `can()`.
4. Step-1 fixes to Riverside's published look are unaffected by the multisite work.

## Consequences

- A site is one directory and one file: easy to back up, restore, copy, archive and delete.
- The shared part is small and easy to reason about: people, sites and domains. Plugin code stays in the site file.
- The builder, the worker and the edge all stop assuming one site, which is most of the work.
- The migration is long (about eight phases) but each phase ships alone, and the current site is never moved.
- ADR 0007's "one site per install" no longer holds, and neither does "the operator cannot edit or publish content". The operator is no longer a flag on a site user; it is a platform "god mode" role with full access, including content, on every site. The Compose install and Cloudflare Access decisions stand.
- The public demo keeps working throughout; in phase 6 it becomes a use of the same mechanism instead of a parallel one.
- Docs to update when the phases land (listed in the scoping doc): `02-architecture`, `04-gui`, `08-hosting`, `13-data-model`, `15-security`, `16-operations`, `open-questions`, the agent gateway docs, and the generated agent docs.
