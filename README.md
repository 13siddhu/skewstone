# Skewstone

**The AI-first CMS.** Connect it to ChatGPT, Claude or Grok over MCP and ask for the page you need. It builds the
page from your own page types, blocks and brand, as a draft you check and publish. The admin screens are there to
check and adjust; the chat does the building.

For organisations that want a beautiful, very fast website they own, without a developer for every new page. Each
person's AI token acts as that person, with exactly their role (publisher, editor, site admin, admin), and every
edit is a draft until someone with the right to publish says so. The public site is static HTML served by nginx,
behind Cloudflare or Caddy (automatic HTTPS) on any VPS: see [Deploy on a $6 VPS](docs-site/guide/vps.md).

(The npm package, the plugin format and the plugin signature comment still say `sitebuilder`.)

## Status

Skewstone includes the Nuxt builder UI, AI chat assistant with model calls (OpenAI-compatible providers and optional Sign in with xAI), static publish renderer, Cloudflare cache-tag purging, Google Workspace mail, full local backups (optionally encrypted), optional two-factor sign-in, forms and embeds (presets plus a generic iframe), signed declarative plugin catalogue, public sandbox demo mode, VitePress documentation (`docs-site/`), and Docker Compose install. Start with the [docs map](docs/README.md) (tutorials, how-to guides, reference, explanation), decisions in [`docs/decisions/`](docs/decisions/README.md), and the [roadmap](docs/09-roadmap.md).

Open source under the [MIT licence](LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), the live site at [skewstone.com](https://skewstone.com), the docs at [docs.skewstone.com](https://docs.skewstone.com), and the public demo at [demo-admin.skewstone.com](https://demo-admin.skewstone.com).

## One thing, done well

Skewstone does one job: build and update fast, beautiful websites. General-purpose CMS platforms try to do everything (third-party plugin marketplaces, shops, forums, memberships) and pay for it in speed, security and complexity. We deliberately do not.

Not in core: a payments engine, ecommerce, memberships or visitor accounts, forums or comments, a built-in CRM or email marketing. Core stays small and fast; plugins, embeds and Stripe Payment Links cover the rest. Official plugins are signed by the Skewstone maintainers, anyone can build Self-installed ones, and nothing is installed unless an admin (or an agent acting for one) chooses it. See [docs/00-vision.md](docs/00-vision.md#not-in-core).

## Core ideas

- **Simple as possible.** Fewest moving parts that do the job well.
- **Speed first.** Static output, tiny pages, images resized automatically, a built-in speed advisor.
- **Guardrails by design.** The AI does not write its own HTML or JavaScript: it places a Custom HTML section only with code the person gave it, and only when an admin has turned custom HTML on. It may set section CSS through the same sanitiser and scope as a person, and that CSS goes live when the page is published. It does not write site-wide CSS. It can only assemble approved blocks inside a locked brand, and nothing goes live until a person (or their own token, acting as them) publishes it. Its token has its owner's rights, so an admin's agent can install a plugin (`install_plugin`) just as that admin could; a Self-installed plugin that ships scripts still needs an explicit trust confirm.
- **Own your site.** Self-hostable on one small server, with no platform lock-in.
- **No payments engine in core.** Donations go through embeds (for example Virtuous forms) or a Stripe donation section that links to your own Stripe Payment Links ([guide](docs-site/guide/stripe-donations.md)). Skewstone holds no Stripe keys.

## Stack (locked in so far)

- [Nuxt](https://nuxt.com) 4 (Vue 3, Vite, TypeScript strict), Nitro for the API
- Tailwind CSS v4 for the builder UI
- SQLite via Drizzle ORM, with a jobs table for background work ([ADR 0009](docs/decisions/0009-sqlite-drizzle-and-jobs.md))
- Zod schemas for blocks, page documents and API input, with versioned blocks ([ADR 0010](docs/decisions/0010-zod-versioned-blocks-structured-rich-text.md))
- Static HTML output, served by nginx
- Cloudflare in front (recommended, not required), purged by cache tag on publish when configured; or Caddy for automatic HTTPS ([ADR 0004](docs/decisions/0004-incremental-publish.md))

## Repo layout

```
app/              Builder UI (Nuxt app): pages, editor, preview, chat panel, approvals, settings
server/api/v1/    HTTP API, thin routes over the services (docs/14-api.md)
server/services/  Business logic: auth, pages and ops, reviews, publish, jobs, AI tools, plugins
server/db/        Drizzle schema, SQL migrations, migration runner
server/plugins/   Start-up: Access guard, database, job worker
shared/           Code shared by app and server: block registry, page model, ops, checks, roles
plugins/          Official declarative plugin manifests and assets
site/             Marketing site for skewstone.com
docs-site/        VitePress documentation site for docs.skewstone.com
scripts/          Seed, install, plugin signing, demo golden/sweep, and restore scripts
deploy/           Docker Compose install, nginx origin config
spikes/           Phase 1 prototypes (sample render, editor base). Not the production app
tests/            Unit, HTTP API, and Playwright end-to-end tests
docs/             Architecture and design docs, plus decision records
```

See [docs/02-architecture.md](docs/02-architecture.md).

## Getting started

Needs Node 22 or newer.

Production installs use Docker Compose: [`deploy/quickstart.sh`](deploy/quickstart.sh) sets up a VPS with Caddy for HTTPS ([guide](docs-site/guide/vps.md)); [`deploy/install.sh`](deploy/install.sh) is the longer route with Node on the host ([operations](docs/16-operations.md#install)).

```bash
npm install
npm run seed       # creates .data/sitebuilder.db with an admin, page types and a sample page
npm run dev        # http://localhost:3000, API at /api/v1
npm test           # unit tests
npm run test:api   # builds, then runs HTTP tests against the built server
npm run check      # typecheck, unit tests and API tests
npm run typecheck
npm run build      # production server in .output
```

`npm run seed` prints a one-off admin password unless you set `SEED_ADMIN_PASSWORD` (and optionally `SEED_ADMIN_EMAIL`). Change it after signing in.

Server settings (environment variables, none are committed):

| Variable | What it does |
| --- | --- |
| `SITEBUILDER_DB_PATH` | Database file. Default `.data/sitebuilder.db`. |
| `SITEBUILDER_SECRET_KEY` | 32 random bytes, base64. Encrypts stored secrets such as the AI key. Needed before secrets can be saved. |
| `SITEBUILDER_ACCESS_TEAM_DOMAIN` | Optional. Cloudflare Access team domain, like `https://<team>.cloudflareaccess.com`. Set it with the AUD to check Access on every request. |
| `SITEBUILDER_ACCESS_AUD` | Optional. Cloudflare Access application audience (AUD) tag. Set both or neither. |
| `SITEBUILDER_MEDIA_DIR` | Where uploads and renditions are stored. Default: `media` next to the database. |
| `SITEBUILDER_SITE_ROOT` | Where `releases/` and the `current` symlink live. Default: next to the database. |
| `SITEBUILDER_CLOUDFLARE_ZONE_ID` | Cloudflare zone id, used to purge the public site by cache tag. |
| `SITEBUILDER_CLOUDFLARE_TOKEN` | Optional. Cloudflare API token, if not stored as the `cloudflare_token` secret. |
| `SITEBUILDER_MAIL_OUTBOX` | Folder where emails are written instead of sent. Always used when set (tests and local debugging). The default in development, if Google Workspace is not connected, is `.data/outbox`. |
| `SITEBUILDER_GOOGLE_OAUTH_CLIENT_ID` | Optional. Google OAuth client id, if not stored in Settings. |
| `SITEBUILDER_GOOGLE_OAUTH_CLIENT_SECRET` | Optional. Google OAuth client secret, if not stored in Settings. |
| `SITEBUILDER_LOGIN_LIMIT` | Sign-ins allowed per email per 15 minutes (default 10; one address gets twice that). Raise it for test runs. |
| `SITEBUILDER_ORIGIN` | The builder's public origin, for the CSRF check, if the proxy headers are not reliable. |
| `SITEBUILDER_WORKER` | Set to `0` to stop the in-process job worker. |
| `SITEBUILDER_INSECURE_COOKIES` | Set to `1` to allow session cookies over plain HTTP in production (local testing only). |
| `SITEBUILDER_BACKUP_DIR` | Backup folder inside the builder when none is set in Settings › Backups (default `/opt/skewstone/backups`). See [docs/how-to/backup-and-restore.md](docs/how-to/backup-and-restore.md). |
| `SITEBUILDER_BACKUP_HOST_DIR` | Docker Compose: the host folder mounted at `/opt/skewstone/backups`. |
| `SITEBUILDER_ENABLE_XAI_OAUTH` | Set to `1` to offer Sign in with xAI in Settings > AI. Off by default. See [ADR 0016](docs/decisions/0016-xai-oauth.md). |
| `SITEBUILDER_XAI_OAUTH_CLIENT_ID` | Optional. OAuth client id for Sign in with xAI. If unset, the public Grok CLI / Hermes client is used (not a Skewstone-registered app). |

## Sign in with xAI (optional)

Off unless `SITEBUILDER_ENABLE_XAI_OAUTH=1`. When the flag is on, Settings > AI offers **Sign in with xAI** next to the API key field. The builder starts a device-code login, shows a short code and a verification link, and polls until you approve it in the browser (or cancel). Refresh tokens are stored encrypted with `SITEBUILDER_SECRET_KEY` and are refreshed automatically. Cost caps still apply. If xAI refuses your subscription tier, paste an API key instead.

xAI does not currently offer a public way to register our own OAuth client. The default client id is the public one used by Grok CLI and Hermes Agent; set `SITEBUILDER_XAI_OAUTH_CLIENT_ID` if you have your own. Details: [ADR 0016](docs/decisions/0016-xai-oauth.md).

## Docs

Start at [docs/README.md](docs/README.md).
