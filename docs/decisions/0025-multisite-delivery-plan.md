# 0025: Multisite delivery plan: eight stages, smallest shippable first, skewstone.com is the first real second site

- **Status:** Accepted (3 Dec 2026, Spencer: "yeah, that all sounds good. lets do it")
- **Date:** 2026-12-03
- **Builds on:** [ADR 0021](0021-multisite.md) (multisite is core: what and why), [multisite-scoping.md](../multisite-scoping.md) (module list, gate tests), [ADR 0024](0024-skewstone-com-own-install.md) (skewstone.com as a second install on the internal host)
- **Changes nothing decided in 0021.** It turns 0021's phases 0 to 7 into stages that each ship alone, puts the smallest first, and adds the one stage 0021 does not have: moving skewstone.com off its own install.

## Context

ADR 0021 is accepted and phase 1 (`install.db` and the identity copy, behind `SITEBUILDER_INSTALL_DB`) is on `main`. Nothing reads `install.db` yet. The scoping estimate for "a second site in one install" is phases 0 to 5, 5 to 11 engineer-weeks, which is why ADR 0024 runs skewstone.com as a second install. Spencer has asked to start proper multisite now. This record fixes the order of work so each step is small, reviewable and reversible, and so skewstone.com becomes site #2 as soon as the install can host it.

## The key data-model decision (restated, not reopened)

- **Storage:** one SQLite file per site (`sites/<site-id>/site.db`) plus one small `install.db` (0021 option A). Site content tables keep their `site_id` column, but isolation comes from the file, not from a `WHERE` clause.
- **Tenant key:** the opaque site id (`site_...`, from `newId`), never the slug. Paths, backups, cache-tag prefixes and job routing use the id; a rename changes no path.
- **Routing key:** a normalised hostname in `install.db.domains`. At most one `active` row per hostname, enforced by the partial unique index `domains_active_hostname`. Only `active` domains on `active` sites get traffic.
- **Where a site lives on disk:** `sites.storage_ref`. `legacy` means the three configured paths of today's install (`SITEBUILDER_DB_PATH`, `SITEBUILDER_MEDIA_DIR`, `SITEBUILDER_SITE_ROOT`), so site #1 never moves. `v2` means `<data>/sites/<id>/{site.db,media,…}`.
- **Two settings levels, no inheritance:** site settings stay in the site file (`sites.settings`, brand, plugins and their settings, tokens). `install_settings` holds only install-wide things (built-in root domain, Cloudflare zone, trusted signing *public* keys).

## Stages

Each stage is done when its acceptance tests pass and `npm test`, `npm run typecheck`, the API tests and the e2e specs are otherwise unchanged. Estimates are rough days for one engineer who knows the code, including tests.

| # | Stage | Scope (one line) | Estimate | 0021 phase |
| --- | --- | --- | --- | --- |
| 1 | Resolution seam | Pure, read-only resolvers: a site's paths from its `storage_ref`, and a request host to a site through `install.db`. No behaviour change. | 2 to 3 days | 0 (start), 4 (resolver) |
| 2 | `SiteRuntime` and explicit context | One runtime per site (paths, handle, registry); `useServiceCtx(event)`; middleware puts site #1's runtime on `event.context`; worker handlers built per runtime | 5 to 8 days | 0 |
| 3 | Roles by membership | `can(principal, site, action)` from `install.db.memberships`; platform operator as god mode with an audit log; close the operator-grant hole | 3 to 5 days | 2 |
| 4 | Per-site plugins | Block registry and plugin runtimes per `SiteRuntime`; two versions of a plugin coexist | 3 to 5 days | 3 |
| 5 | Front door | Generated `edge/sites.conf` and `hosts.map` from `install.db`; site-prefixed cache tags; built-in `<slug>.<root>`; manual domain mode | 5 to 10 days | 4 (minus Cloudflare for SaaS) |
| 6 | Second site and the switcher | Provisioning (v2 layout, template copy), `/s/<slug>` builder and API routes, the admin site switcher, handle pool, worker over all sites, per-site backups | 5 to 10 days | 5 |
| 7 | skewstone.com moves in | `scripts/site.ts import` turns a standalone install (site file, media, releases) into a v2 site; identities merged by email; secrets re-encrypted; the second install on the internal host retired after soak | 2 to 3 days, plus an ops window Spencer approves | new |
| 8 | Domains UI, demo as a site, contract | Site settings > Domains with Cloudflare for SaaS (needs Spencer's OK to create hostnames), demo and showcase from a template, then drop legacy columns and aliases | 8 to 12 days | 4 (rest), 6, 7 |

### Progress (updated 3 Dec 2026)

| Stage | State | Merged as |
| --- | --- | --- |
| 1 Resolution seam | Built | PR #50 |
| 2 `SiteRuntime` and explicit context | Built | PR #51 |
| 3 Roles by membership | Built, behind `SITEBUILDER_ROLES_FROM_INSTALL` | PR #52 |
| 4 Per-site plugins | Built | PR #53 |
| 5 Front door | Built: `scripts/edge-config.ts` writes `sites.conf`; the builder then keeps it in step (PRs #67 and #68; off with `SITEBUILDER_EDGE_SYNC=0`) | PRs #54, #67, #68 |
| 6 Second site and the switcher | Built, behind `SITEBUILDER_MULTISITE`: provisioning, Settings → Sites, one sign-in, `/s/<slug>`, `/api/v1/s/<slug>`, `/agent/s/<slug>`, the switcher, worker and backups per site, and invites (a one-time link on sites other than the first) | PRs #55, #56, #65, #66 |
| 7 skewstone.com moves in | Planned | |
| 8 Domains UI, demo as a site, contract | Planned | |

The internal install is live on stage 6 (3 Dec 2026), with the wildcard `*.skewstone.com` record and tunnel rule in place; see [how-to/multisite-go-live.md](../how-to/multisite-go-live.md). Stage 6 also has the create-site screen (PR #65) and invites onto a site (PR #66). Still missing: a Domains screen (stage 8). The "Context" section below is how things stood when this record was written.

Stages 4 and 5 can run in parallel once stage 3 lands. Total is about the same as the scoping estimate (6 to 11 weeks); what changes is that skewstone.com is in after stage 7 rather than after everything.

### Stage 1: resolution seam (this record's first PR)

- **Scope:** `server/services/multisite/site-paths.ts` resolves a site's database, media and release paths from `storage_ref` (`legacy` returns today's configured paths unchanged; `v2` returns `<data>/sites/<id>/…` and refuses ids that could escape the data root). `server/services/multisite/hosts.ts` resolves a request host to `{ siteId, slug, storageRef, role, primaryHost }` through `install.db`, failing closed. `server/utils/state.ts` takes its legacy paths from the resolver. A static guard test stops new direct reads of the path env vars.
- **Not in scope:** nothing calls the host resolver from a request yet; no new routes, no UI, no change to nginx.
- **Acceptance tests:** `tests/multisite/site-paths.test.ts` (legacy paths equal today's for every env combination; v2 layout; traversal refused). `tests/multisite/hosts.test.ts`, the resolver half of gate test 3: case, port, trailing dot and punycode normalise to the same site; IP literals, single labels and empty hosts resolve to nothing; `pending`, `failed` and `removed` domains get no traffic; archived sites get no traffic; a redirect domain reports its primary host; the built-in root itself and reserved slugs never resolve; a second `active` claim on a hostname fails at the database. `tests/multisite/env-guard.test.ts` (static guard).
- **Rollback:** revert the commit. Nothing is stored differently.

### Stage 2: `SiteRuntime` and explicit context

- **Scope:** `server/services/site-runtime.ts` (runtime = paths + handle + registry + `ctx()`); `server/middleware/01.site.ts` resolves site #1 (legacy) for every builder request and puts the runtime on `event.context.site`; `defineApi` and the five direct `useServiceCtx()` callers take it from the event; the worker builds handlers per runtime; `tests/helpers.ts` builds a runtime over `:memory:`.
- **Acceptance:** all existing suites unchanged; a test that two runtimes over two temp files in one process never see each other's pages (the first half of gate test 1); the static guard extended to `getOnlySite` outside the legacy resolver.

### Stage 3: roles by membership

- **Scope and acceptance:** gate tests 2, 4 and 7 from the scoping doc, behind a flag; old role columns still written.

### Stage 4: per-site plugins

- **Scope and acceptance:** gate test 5. Loading or uninstalling a plugin on A rebuilds only A's registry.

### Stage 5: front door

- **Scope and acceptance:** gate tests 3 (rest) and 6. The generated nginx config for two sites leaks nothing across hosts and answers an empty 404 for an unknown or odd `Host`. Site #1 keeps its `PUBLIC_HOST` server block until stage 8. Creating the `*.skewstone.com` wildcard record is a separate step that needs Spencer's OK and is not part of the code.

### Stage 6: second site and the admin site switcher

- **Scope:** provisioning in the order in the scoping doc (reserve slug, create files, migrate, copy template, built-in domain and first admin, publish empty release, flip to active, sweep stuck ones). Builder URLs move under `/s/<slug>/…` with the old URLs as aliases to site #1. `useSite()` and a header switcher list the sites the person is a member of (all sites for a platform operator); a "choose a site" page when none is chosen; switching keeps the person on the same screen where it exists.
- **Acceptance:** gate tests 1 (rest), 9, 10 and 11, and the Playwright spec (gate 12): one login, two sites, the switcher, role-limited UI per site, two tabs on two sites do not cross.

### Stage 7: migrate skewstone.com off the second install on the internal host

1. `scripts/site.ts import --from <dir>` (site file, media, published releases) on a **copy** of the internal host's data, never the live directory: creates a v2 site with a new slug, copies files, rewrites `site_id` if the id is already taken, merges users into `install.db.identities` by email (an existing identity keeps its password), re-encrypts stored secrets from the source install's key to this install's key (the source key is read from an env var or a file the operator points at, never printed or stored), and keeps agent tokens (they live in the site file).
2. Acceptance: an import test from a fixture standalone install (content tables hash identically except `site_id`; secrets decrypt with the new key; a token from the old install works on the new site's gateway path; re-running is refused or a no-op).
3. Cutover, each step with Spencer's OK: import on the internal install, publish site #2, point `publish-marketing.sh` at site #2's release, compare the published tree with the old one, then stop `skewstone-www` (keep its data for a soak period before removal). No DNS or tunnel change is needed while the edge still serves the copied release.

### Stage 8: domains UI, demo as a site, contract

- As 0021 phases 4 (Cloudflare for SaaS behind the existing interface; manual mode first), 6 and 7. The contract step is taken only after a release of soak time and is not reversible in place.

## Tests across stages

- Gate tests are written before the code they cover; the not-yet-built ones stay as `it.todo` in `tests/multisite/gates-later.test.ts` so the list stays visible.
- Each stage adds its gate tests under `tests/multisite/` and keeps the existing suites green; two-site tests use temp directories, never the shared `.data`.
- The static guard grows with each stage (path env vars in stage 1, `getOnlySite` in stage 2, module-level per-site state in stage 4).

## Risks and things to decide early

- **Builder URL shape (0021 open question 1): resolved 3 Dec 2026.** Spencer chose one builder hostname with the site in the path (`/s/<slug>`), which unblocks stage 6. Note: `/s/` is also the preview-link prefix, served only on the preview host; the builder host's nginx refuses `/s/` today, so going live needs that rule changed (see the go-live list in the stage 6 PR).
- **Secrets are encrypted with one install key** (`SITEBUILDER_SECRET_KEY`). Two installs means two keys, so stage 7 must re-encrypt. Per-site keys are not proposed; one install key stays simpler.
- **The process-wide demo path** (AsyncLocalStorage sandboxes) overlaps the runtime work in stage 2. Stage 2 keeps it working as is; stage 8 retires it.
- **Two builders on the internal host until stage 7** (ADR 0024) remain fine at about 90 MB each.

## Consequences

- The first PR is small and changes no behaviour, so it can merge at any time.
- skewstone.com becomes the proof that multisite works, after stage 7, instead of waiting for the domains UI and the demo rework.
- ADR 0024's second install has an end date: the soak after stage 7.
