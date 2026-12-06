# Multisite: scoping

**Status:** Scoping, written 2 Dec 2026, before any code. It is the planning list, not the current state: stages 1 to 6 of [ADR 0025](decisions/0025-multisite-delivery-plan.md#progress-updated-3-dec-2026) are now built, and what is switched on and how is in [16-operations.md](16-operations.md#multisite). Companion to [ADR 0021](decisions/0021-multisite.md).

This is the working list: every module that has to change, the phases with rough sizes, the gate tests, and the docs that go stale. Paths are relative to the repository root and were checked against `test/kate-publisher-usecase` at `125b793`.

Sizes are rough working days for one engineer who knows the code: **S** about 2, **M** 3 to 5, **L** 5 to 10. They include tests, not review time or the decisions in the ADR's open questions.

## New modules

| Path (proposed) | What it is |
| --- | --- |
| `server/db/install-schema.ts`, `server/db/install-migrations/` | Drizzle schema and SQL migrations for `install.db`. Separate migration folder and `schema_versions`. |
| `server/services/install-db.ts` | Opens `install.db`, runs its migrations, exposes it. |
| `server/services/site-runtime.ts` | `SiteRuntime`: path resolver (legacy or v2 layout), pooled database handle, block registry, plugin runtimes, `ctx()`. The only place allowed to open a site database or read site paths. |
| `server/services/site-pool.ts` | LRU pool of open site handles with a cap, eviction, and "has pending jobs" pinning. Generalises `demo-sandbox.ts`. |
| `server/services/sites.ts` | Create, archive and delete a site. Provisioning order and clean-up. Slug rules, reserved slugs, tombstones. |
| `server/services/identities.ts`, `server/services/memberships.ts` | People and per-site roles, invites, the `people` projection into each site file. |
| `server/services/domains.ts` | Hostname normalisation, add, verify, set primary, remove, redirects. Uniqueness. |
| `server/services/edge.ts` | Generates `edge/sites.conf` and `edge/hosts.map` from `install.db`. |
| `server/services/edge-cloudflare.ts` | Interface plus manual and Cloudflare for SaaS implementations for custom hostnames and certificate status. |
| `server/services/site-template.ts` | Export a site to a template, create a site from one. Riverside is the first. |
| `server/middleware/01.site.ts` | Resolves `/api/v1/s/<slug>/...` and `/agent/s/<slug>/...`, loads the membership, puts the runtime on `event.context`. |
| `app/composables/useSite.ts`, `app/pages/sites/` | Site list, switcher, and the "no site chosen" picker. |
| `app/pages/settings/domains.vue` | Site settings > Domains. |
| `app/pages/install/` | Install area for platform operators (sites, operators, install settings). |
| `scripts/site.ts` | CLI: create, list, migrate-all, archive, export, import. |

## Modules that must change

### Foundation (phase 0)

| Path | Change |
| --- | --- |
| `server/utils/state.ts` | Remove the process-wide handle, `siteId`, `registry`, `path`. Keep `useServiceCtx(event?)`, but source it from `event.context.site` or an explicit runtime. `dbPath()`, `mediaDir()`, `siteRoot()` become methods on `SiteRuntime`. Delete `getOnlySite` use. |
| `server/services/site.ts` | `getOnlySite` stays until phase 7 as the "legacy default site" resolver. `createSite` takes the install handle and site template. |
| `server/services/context.ts` | `ServiceCtx` gains optional `paths` (media dir, site root) so services stop calling `mediaDir()`. |
| `server/utils/api.ts` | `defineApi` passes the event's runtime into the context. `requireCan(event, action)` passes the site. |
| `server/plugins/01.database.ts` | Open `install.db`, migrate it, then open the pool. Keep the legacy single-file path for site #1. |
| `server/plugins/02.worker.ts` | Build job handlers per site runtime (they currently capture `siteRoot()` and `mediaDir()` once). Loop over active sites. The demo branch becomes the same loop. |
| `server/plugins/04.plugins.ts`, `server/services/plugins/load.ts`, `server/services/plugins/runtime.ts`, `server/services/render.ts:519-522` | Registry and plugin runtimes keyed by site, built from that site's enabled plugins. `getPluginRuntime(storedType)` takes the site context or is read from `SiteRenderContext`. |
| `server/routes/agent/mcp.ts`, `server/routes/agent/v1/[...slug].ts`, `server/api/v1/ai/sessions/[id]/messages.post.ts`, `server/api/v1/demo/reset.post.ts`, `server/middleware/api-auth.ts` | The five callers of `useServiceCtx()` that do not go through `defineApi`: take the runtime from the event. |
| `server/services/release.ts` | `createFileReleaseWriter(root, { mediaDir })` already takes paths. Callers pass the site's. |
| `server/api/v1/media/*`, `server/api/v1/preview/media/[name].get.ts` | Use `runtime.paths.media` instead of `mediaDir()`. |
| `tests/helpers.ts` | `setup()` builds a `SiteRuntime` over `:memory:`, plus an install-level fixture for tests that need two sites. |

### Identity and roles (phases 1 and 2)

| Path | Change |
| --- | --- |
| `server/db/schema.ts` | Remove `sessions` and `auth_tokens` from the site schema (after copy). `plugin_files` stays. `users` becomes `people`. |
| `server/services/auth.ts` | `createUser`, `checkLogin`, `createSession`, `getSessionUser`, `createAuthToken`, invite and reset move to `identities.ts` on `install.db`. Secrets stay per site (`setSecret`, `getSecret`) and keep the install key. |
| `server/middleware/api-auth.ts` | Session to identity, then membership for the URL's site, then `event.context.actor = { identityId, siteRole, platformOperator }`. CSRF check unchanged (builder origin). |
| `shared/roles.ts` | `can(principal, site, action)`. New actions: `members.manage`, `domains.manage`, `site.create`, `site.delete`. `users.manage` is replaced by `members.manage`. `isOperator` leaves `Actor`. A platform operator is allowed every action on every site, with no membership required. |
| `server/services/context.ts` (`ActingAs`), `server/services/agent/tokens.ts` (`authenticateAgent`), `server/services/agent/media.ts:132`, `server/services/gmail.ts:163,203`, `server/services/demo-golden.ts:61`, `scripts/agent-token.ts`, `scripts/seed.ts` | Build the new actor from identity plus membership. A token's actor is its owner's role on that site. |
| `server/api/v1/auth/*` (login, logout, me, password reset, invite accept) | Install-level. `me` returns the identity and a list of `{ site, role }`. Login rate limits stay keyed by email and address. |
| `server/api/v1/users/*` | Becomes `members` for the current site: add (invite or attach an existing identity), change role, remove. **Remove `isOperator` from these routes.** |
| `server/api/v1/jobs/[id].get.ts` | Uses operator and admin checks. Adjust to platform operator. |
| `server/services/backup.ts:301` (`operatorsToNotify`) | Platform operators, from `install.db`. |
| `server/services/audit.ts` | Every operator action across sites is audit-logged (actor, site, action, time). Site-scoped events go in that site's audit table; install-level events stay in `install.db`. Record the platform operator flag when an operator acts on a site. |
| `app/composables/useSession.ts`, `app/utils/page-actions.ts`, `app/utils/plugin-actions.ts`, `app/components/builder/AppShell.vue`, `app/pages/settings/users.vue`, `app/pages/settings/plugins/index.vue` | The client `can()` takes the current site's role, and grants a platform operator full access on every site. Add site switcher. Members screen. |

### Plugins (phase 3)

Decided 2 Dec 2026: plugins are unique to each site. There is no install-level shared plugin library, no per-site version pins against a shared library, and no cross-site upload permissions. Each site's admin installs its own, as today. A later "copy plugin to another site" helper is out of scope.

| Path | Change |
| --- | --- |
| `server/plugins/04.plugins.ts`, `server/services/plugins/load.ts`, `server/services/plugins/runtime.ts`, `server/utils/state.ts` (`setBlockRegistry`) | Finish the per-site registry and runtimes started in phase 0. Each `SiteRuntime` holds its own registry, built only from that site's installed plugins. Loading, enabling or uninstalling a plugin on A rebuilds A's registry only. Site A's plugins and blocks never appear on or clash with site B's. |
| `server/services/render.ts:519-522` | `getPluginRuntime(storedType)` reads from the site's runtime or `SiteRenderContext`, never from a process-wide map. |
| `server/services/plugins/install.ts`, `lifecycle.ts`, `catalog.ts`, `propose.ts`, `render-check.ts`, `repository.ts` | Stay per site, as today: install writes into that site's `plugin_files` and `plugins` rows. Compile cache keyed by `(site id, plugin id, version, content hash)` so two versions of the same plugin coexist in one process. No library package, no `package_id`, no pinned version against a shared store. |
| `server/services/plugins/official-keys.ts` | Unchanged, or move the keys into `install.db` with other install settings in phase 1. Signing keys stay install-level so every site verifies official packages the same way. They are not a plugin library. |
| `server/api/v1/plugins/**`, `app/pages/settings/plugins/**` | Stay the existing per-site screens. No install-level library view. |
| `scripts/plugin-*.ts` | Unchanged (author tooling). |

### Domains and the edge (phase 4)

| Path | Change |
| --- | --- |
| `server/services/settings.ts`, `shared/settings.ts` | `primaryDomain` leaves the settings patch. Read-only mirror until phase 7. Domain changes go through `domains.ts`. |
| `server/services/render.ts` (`siteOrigin`, `loadSiteRenderContext`) | Origin from the site's primary domain row, with the built-in address as fallback. `PUBLIC_HOST` is no longer read here. |
| `server/services/{publish,address}.ts`, `server/services/agent/{gateway,changes}.ts` | Replace the five `from(sites).primaryDomain` reads with one helper. `testLink` builds the address on the built-in host. |
| `server/services/publish.ts` and `server/services/cloudflare.ts` | Cache tags carry the site prefix. Purge uses the install's zone and token (Cloudflare for SaaS on one Skewstone zone, decided 2 Dec 2026). Dual-purge old and new tags during the switch. |
| `server/services/release.ts`, `render.ts` (`writeSiteFiles`) | Map files stay path-keyed. Add the tag prefix to `cache-tags.map`. |
| `deploy/nginx.conf.template`, `deploy/nginx-entrypoint.sh`, `deploy/docker-compose.yml`, `deploy/install.sh`, `deploy/env.example` | Include `edge/sites.conf`. Watch generated files. Mount the sites tree read-only. New env: built-in root domain (`skewstone.com`). `PUBLIC_HOST` stays as the site #1 compatibility server name until phase 7. |
| `deploy/skewstone/nginx.conf`, `README.md`, `cloudflared-ingress.example.yml` | Not changed by this work. The Skewstone edge adds the built-in wildcard host (`*.skewstone.com`) in phase 4. Creating the wildcard DNS record still needs Spencer's explicit OK at the time and is not done by this work. Out of scope for the ADR to edit. |
| `server/services/system.ts` | Show per-site health and the install's sites. |
| `app/pages/settings/general.vue`, `app/components/builder/AppShell.vue`, `app/pages/settings/seo.vue`, `app/pages/settings/agents/changes/[id].vue` | Primary domain field replaced by a link to Domains. |

### Sites, backup, jobs, scripts (phase 5)

| Path | Change |
| --- | --- |
| `server/services/backup.ts` | Per-site backup: `sqliteOnlineBackup` of `site.db`, that site's media, destination path includes the site id. `ensureBackupScheduled` per site. Restore replaces one site. `install.db` gets its own small backup. |
| `server/services/jobs.ts`, `02.worker.ts` | Per-site lanes. Poll sites with recent writes, plus a slow sweep. A failing site does not block others. |
| `server/services/email.ts`, `gmail.ts`, `server/api/v1/settings/*` (mail, Google OAuth) | Install-level mailer. Site `mail.from` becomes reply-to or is dropped per open question 3. Google OAuth callback stays on the builder origin. |
| `server/services/install.ts`, `scripts/install.ts`, `scripts/seed.ts`, `scripts/backup.ts`, `scripts/republish.ts` | Take a site (default: the only one). `seed` creates the install and site #1. `backup` is install-wide (ADR 0028). New `scripts/site.ts`. |
| `server/services/agent/gateway.ts`, `docs/agent-gateway*.md`, `scripts/agent-docs.ts` and generated docs | Site in the path, token routing, alias for the legacy path. Regenerate agent docs and run `tests/agent-docs.test.ts`. |
| `server/utils/rate-limit.ts` | Keys that mean a person (login, reset) stay install-wide. Keys that mean a site (agent auth) include the site. |
| `app/**` | `/s/<slug>` mounting, site picker, install area. Spike first. |

### Showcase and demo (phase 6)

| Path | Change |
| --- | --- |
| `server/services/demo-golden.ts`, `scripts/demo-golden.ts`, `scripts/regen-golden.ts` | Build the golden snapshot from the Riverside site template through `createSiteFromTemplate`. |
| `server/services/demo-sandbox.ts`, `server/plugins/04.demo-request.ts`, `server/middleware/00.demo-locks.ts`, `server/services/demo-locks.ts` | A sandbox is an ephemeral site directory. The handler replacement goes away once context is explicit. Keep the layout the nginx demo block reads (`sandboxes/<id>/{site,media}`). |
| `deploy/skewstone/nginx.conf` | Unchanged if the layout is kept. Document the dependency. |
| `tests/demo-sandbox.test.ts`, `tests/api/demo.test.ts`, `tests/e2e/demo.spec.ts` | Keep green throughout. |

### Contract (phase 7)

Drop `users.role`, `users.is_operator`, `getOnlySite`, the un-prefixed URL aliases, the `PUBLIC_HOST` fallback, and the `sites.primary_domain` mirror. Remove the legacy storage mode only if site #1 has been moved.

## Phases in detail

Each phase ships alone and leaves a working install. A phase is "done" when its gate tests pass and the existing suites (`npm test`, the API tests, the e2e specs) are unchanged.

| # | Phase | Size | Ships | Rollback |
| --- | --- | --- | --- | --- |
| 0 | Gate tests and the seam refactor (no behaviour change) | M to L | `SiteRuntime`, explicit context, per-site registry and runtimes, worker handlers per site | Revert the commit. Nothing is stored differently. |
| 1 | `install.db` and the identity copy | L | Identities, memberships, sites, domains, sessions copied. Both code paths work | Feature flag off. Site database untouched, so the old code runs as before. |
| 2 | Roles by membership, close the operator-grant hole, operator god mode | M | `can(principal, site, action)`, platform operator with full content access and no membership required, members screen, operator-action audit log | Flag. The old role columns are still written until phase 7. |
| 3 | Per-site block registry and plugin runtimes | M | Registry and runtimes isolated per site; install stays in the site file; two versions of the same plugin coexist | Revert the commit. Plugin rows and files are unchanged. |
| 4 | Domains and the front door | L | Domains screen, verification, generated nginx, tag prefix, built-in address, manual and Cloudflare modes | Site #1 keeps the old `PUBLIC_HOST` server block. Remove the include. |
| 5 | The second site | L | Provisioning, template copy, switcher, `/s/<slug>`, per-site backups, pool, worker | Archive the new site. Site #1 unaffected. |
| 6 | Showcase and demo as sites | M | Riverside template, golden from template, retire demo-only context code | Golden snapshot rebuild is scripted, and a backup of the demo golden exists. |
| 7 | Contract | S | Old columns, fallbacks and aliases removed | Not reversible in place. Taken after a release of soak time. |

Total, roughly: **5 to 11 weeks of one engineer** if done in sequence (the sizes above summed), plus review time. Phase 3 shrank from L to M once the shared plugin library was dropped. Phases 3 and 4 can run in parallel once phase 2 lands. Open question 1 (builder URL shape) can still change phases 4 and 5 by a week or two either way.

A proposed order for the first month: phase 0 (gate tests first), then phase 1, with the site-switcher spike in parallel.

Delivery order: [ADR 0025](decisions/0025-multisite-delivery-plan.md) turns these phases into eight stages, smallest first. Progress (3 Dec 2026): stages 1 to 6 are built and merged (the seam, `SiteRuntime`, roles by membership, per-site plugins, the front door in manual mode, and a second site with the switcher), and the internal install runs on them. Stages 7 and 8 are planned. Gate tests that need later stages are `it.todo` in `tests/multisite/gates-later.test.ts`.

### Provisioning a site (phase 5)

Ordered, restartable, and cleaned up on failure. There is no transaction across two files, so the order matters:

1. Reserve the slug: insert into `install.db.sites` with status `provisioning`.
2. Create `sites/<id>/` and the empty `site.db`; run migrations; stamp `schema_versions`.
3. Copy the template into it (pages, page types, brand, parts, settings). No members, secrets or domains.
4. Insert the built-in `domains` row and the first admin's membership (and the `people` row in `site.db`).
5. Generate the edge config and publish an empty release.
6. Flip `sites.status` to `active`.

A site stuck in `provisioning` for more than a few minutes is cleaned by a sweep: remove the directory, mark `deleted`, keep the slug tombstone.

### Domain lifecycle (phase 4)

`pending` (record created, DNS shown) -> `verifying` (checks running) -> `active` (traffic served) or `failed` (reason shown, retry allowed). `removed` is terminal. Only `active` domains are in the generated edge config. Only one site can hold a given hostname as `active`. Removing a domain removes its edge hostname before the row is marked removed. The primary domain drives canonical URLs, the sitemap and `robots.txt`. Other active domains get a 301 to the primary, keeping path and query.

## Gate tests (to write before the code they cover)

Names are proposals. Each fails today for the reason in the last column.

| # | Test file (proposed) | What it asserts | Why it fails today |
| --- | --- | --- | --- |
| 1 | `tests/multisite/isolation.test.ts` | Two sites in one install: same page slug, template key, plugin and redirect on both. A page id from A is not found through B's runtime. Publishing A does not change B's release. | There is no second site. `getOnlySite` takes the first row. |
| 2 | `tests/multisite/can.test.ts` | Kate publisher on A, admin on B. No membership denies, unless the person is a platform operator. A platform operator without a membership can edit content on any site and can read system. A site admin cannot grant or revoke the platform operator flag. Every operator action across sites is audit-logged (actor, site, action, time). | `can()` has no site. Admins can set `isOperator`. |
| 3 | `tests/multisite/hosts.test.ts` | Normalisation (case, port, trailing dot, punycode, IP literal rejected). Second active claim on a hostname fails at the database. Pending claims get no traffic. Built-in root cannot be claimed. Reserved slugs refused. Unknown host resolves to nothing. | No domain model. `primary_domain` is free text. |
| 4 | `tests/multisite/identity.test.ts` | One email, one identity, one password. A session works on every site the person belongs to, with that site's role. Removing a membership affects only that site. Deactivating an identity ends all sessions. Invite to a second site attaches to the existing identity. | `users` is unique per site. Sessions are per site. |
| 5 | `tests/multisite/plugins.test.ts` | The same plugin is installed separately on A, or only on A. B's registry lacks the block type if it is not installed there. A's CSS is absent from B's release. Settings differ per site. Two sites can hold different versions of the same plugin in the same process without clashing. Installing or updating on A never changes B's registry. | Registry and runtimes are process-global. Plugin code is already per site. |
| 6 | `tests/multisite/release-and-edge.test.ts` | A and B publish into separate trees and flip `current` independently. Media resolves only inside its own site directory (path traversal refused). Cache tags carry the site prefix. The generated nginx config for two sites exposes no site's files on the other's host, sends redirects for non-primary domains, and answers an empty 404 for an unknown host, including odd `Host` headers. (Extend the approach in `tests/nginx-config.test.ts`.) | One release root, one set of path-only maps, shared tags. |
| 7 | `tests/multisite/tokens.test.ts` | A token for A is rejected on B's gateway path. A token's role is its owner's role on that site and follows role changes there only. Pausing agents on A leaves B running. | Single-site lookup. |
| 8 | `tests/multisite/migrate-phase1.test.ts` | Take a fixture of today's single-site database (generated from the current schema). Run the phase 1 migration. Identities, memberships, site, primary domain and sessions are present. Site content tables hash identically before and after. Running it twice changes nothing. The pre-migration code path still opens the migrated database. | Does not exist yet. |
| 9 | `tests/multisite/worker.test.ts` | Jobs for A and B both drain. A throwing handler in A does not delay B. A site evicted from the pool is reopened when it has pending jobs. The pool never exceeds its cap. | One loop, one set of paths. |
| 10 | `tests/multisite/backup.test.ts` | Back up A, change B, restore A: B is untouched. Backup names and destinations include the site id. | Backup assumes one database path. |
| 11 | `tests/multisite/csrf-and-sites.test.ts` | Writes to `/api/v1/s/<slug>/...` still need the builder `Origin`. A request for a site the person is not a member of is 404, the same as a site that does not exist. | New routes. |
| 12 | `tests/e2e/multisite.spec.ts` (Playwright, own server, to stay clear of the sign-in rate limit) | One login, two sites, a switcher, role-limited UI per site, two tabs on two sites do not cross. Domains screen shows records and states. | New UI. |

Also add a static guard (a test that greps, run in CI): no `getOnlySite` outside `server/services/site-runtime.ts` and the legacy resolver; no `process.env.SITEBUILDER_(DB_PATH|MEDIA_DIR|SITE_ROOT)` outside the path resolver.

## Spikes to run before committing to the shape

- **Site in the path for the UI.** Mount the existing `app/pages/**` under `/s/:site` with the Nuxt `pages:extend` hook, with no file moves. Two hours to find out if it works with the current layouts and middleware. If not, move the pages under `app/pages/s/[site]/`, which is mechanical but touches every link.
- **Cloudflare for SaaS.** The product decision is made (one Skewstone zone). The spike is still to create one custom hostname in a throwaway zone, with the HTTP token check, and see how long the certificate takes and what the status fields look like. Not to be done from the box, and not until Spencer gives an explicit OK to create that hostname.
- **Pool and handle limits.** Open 200 empty site files with the existing migrations under the container's file limit. Measure open handles, memory and the time to migrate all.
- **nginx with 200 server blocks and per-publish reloads.** Measure a reload under load.

## Docs that will go stale

`docs/02-architecture.md` (lines about one site per install), `docs/04-gui.md` (roles and the operator), `docs/08-hosting.md`, `docs/13-data-model.md` ("every table has `site_id`", one site per install), `docs/15-security.md`, `docs/16-operations.md`, `docs/open-questions.md`, `docs/09-roadmap.md` (multi-site listed as later), `docs/agent-gateway.md`, `docs/agent-gateway-plan.md`, `docs/README.md`, the generated agent docs, and `deploy/skewstone/README.md`. Update each in the phase that makes it untrue.
