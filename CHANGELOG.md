# Changelog

Releases follow semantic versioning ([docs/16-operations.md](docs/16-operations.md)). The npm packages under
`packages/` are versioned and published separately.

## Unreleased

- **HSTS and Permissions-Policy:** the shipped public nginx, multisite edge and demo public site now send `Strict-Transport-Security: max-age=31536000` (no `includeSubDomains`, no `preload`; only on requests that arrived over TLS) and a `Permissions-Policy` that turns off camera, microphone, geolocation, payment, USB and other powerful features. The security and hosting docs no longer say the origin nginx leaves HSTS to the TLS terminator.
- **Published-page clickjacking headers:** `frame-ancestors 'none'` is no longer in the page CSP `<meta>` (browsers ignore it there). The release `csp.map` and the shipped public nginx, multisite edge and demo public site send it as an HTTP header, with `X-Frame-Options: DENY`.
- **Social previews:** published pages now emit `og:description` (when the page has a description) and `twitter:card` (`summary_large_image` when there is a social image, otherwise `summary`).
- **Organization structured data:** the published home page now carries `Organization` JSON-LD with the site name, plus the site address (`url`) and the brand logo (`logo`) when the site has an origin. Other pages carry none, and the CSP is unchanged.

## v0.2.0 (2026-12-07)

Self-hosting without Cloudflare, install-wide backups, tokens that mint tokens, consent that starts denied, and owner
choices where there used to be hard blocks.

- **Block API:** additive. New core sections `StripeDonation` and `CustomHtml`; existing block schemas and versions are
  unchanged. Plugins must declare a core range that includes 0.2.x, such as `>=0.1.0 <0.3.0`. A plugin whose range
  stops at `<0.2.0` is refused at install and disabled on boot.
- **Official plugins:** gift-tiers and match-thermometer 1.1.1, team-grid and testimonials 1.0.2, with the wider core
  range. An install with the old ones installs the new ones from Settings › Plugins.
- **Self-host without Cloudflare (#120):** Cloudflare Access is optional (set both Access settings or neither). Optional
  Caddy service for automatic HTTPS (`docker compose --profile https up -d`, with `proxy-real-ip.conf`),
  `deploy/quickstart.sh`, and a VPS guide. Optional TOTP two-factor sign-in on Your account, with recovery codes, an
  admin reset (Settings › Users) and `npm run reset-2fa`; the public demo never asks for a code. `/account` and
  `/sections` render in the browser, so a direct link no longer bounces to sign-in.
- **Consent (#102):** Google Consent Mode starts as denied before any Google tag, and a small built-in banner
  (Accept or Reject, plus a Cookie settings footer link) shows when GA4 or Tag Manager is set and Cookiebot is not. Tags
  wait for Accept. Owners can load them early with consent denied (`tracking.tagsBeforeConsent`) or turn the
  banner off (`tracking.consent: none`). An existing site with GA4 or Tag Manager shows the banner once it is republished, and
  its tags then run only for visitors who accept.
- **Owner choices (#103):** publish checks have levels (block, warn, off) in Settings › Checks and code, and a stopped
  publish can go out with Publish anyway and a reason in the audit log. Optional Custom HTML section and head snippet
  (off by default), extra tracking scripts with a consent category, `@layer`, `@scope`, `@page` and uploaded WOFF2
  fonts in site CSS, visitor scripts in plugins after a trust confirm (admins can confirm external origins at install),
  PDF and office documents as downloads, and video size as a setting (default 50 MB, at most 500 MB).
- **Embeds (#121):** Forms and embeds has its own screen. New presets are Vimeo, Google Maps, Calendly, Mailchimp
  and Eventbrite (iframe only, no third-party script). A generic sandboxed https iframe works on hosts the owner lists
  (`choices.embedHosts`) or any host with `choices.embedAnyHost`. A page's `frame-src` only gains the origins of embeds
  it uses.
- **Stripe donation section (#122):** amount buttons that are plain links to the owner's own Stripe Payment Links on
  `buy.stripe.com` or `donate.stripe.com`. No keys, no Stripe API calls, no script, no CSP change.
- **Tokens mint tokens (ADR 0018 amendment, #101):** an admin or operator token can `create_token` and `rotate_token`
  (REST `/agent/v1/manage/tokens/create` and `/rotate`) and gets the secret once, never above its own rights.
  Minted tokens expire after 90 days by default. `invite_user` takes `active: true` for an account that can own a
  token at once (no password, no invite email). All audited with the acting token. Run such agents on a provider
  that does not train on chats and keeps minimal data. Admins can no longer make or rotate an operator's token.
- **Backups (ADR 0028, #100):** one install-wide backup per night (install.db plus every site's database and media
  originals) into a local folder with a manifest and SHA-256 checksums. Settings › Backups sets the folder, optional
  encryption with a dedicated backup key (shown once), and lists every run as ok, failed or skipped; admins see a banner
  when a run fails. `npm run backup -- run|status|verify|restore`. Restore checks the secret key and needs
  `--backup-key-file` for encrypted backups. Removed: S3 upload, `.sbk` archives and `scripts/restore.ts`.
- **Liquid Glass (ADR 0027):** an admin-only, per-site toggle (off by default) puts real refraction glass on buttons,
  cards, the header, Numbers strip, donation box, Gallery photos, Testimonials, FAQ items, Gift tiers, photos in
  TextAndImage and StoryBeforeAfter, the logos and the phone menu. Per-type on/off and tint live in Sections; a section
  can opt out with `--sk-glass: off`. User CSS always wins. Off pages are byte-identical. No CSP change. Kill switch:
  `SITEBUILDER_GLASS=off`. `scripts/republish.ts` now loads enabled plugins first.
- **Builder:** a public design preview page at `/showcase` (Vue port of Liquid Glass, vendored tarballs under
  `vendor/liquid-glass/`, ADR 0026), served at showcase.skewstone.com with a banner saying the content is fictional.
  The builder page declares `lang="en"` (#118, thanks @francis-r-code).
- **Plugin scaffold:** a new package's description reads "An acme note", not "A acme note" (#117, thanks @Tejaa11).
  `create-skewstone-plugin` is 0.1.1 in the repo and is published separately; the npm 0.1.0 still writes a `<0.2.0`
  range.
- **Repo:** GitHub Actions CI (typecheck and unit, API, e2e), PR and bug templates, and [docs/releasing.md](docs/releasing.md)
  (#104). Corrected stale claims in the README and docs.
- **Faster images (#119):** AVIF renditions use effort 2, about six times faster to encode, with files roughly 5 to 8%
  larger. Uploads on real installs speed up too.
- **Compose (#123):** the optional Caddy service no longer makes `PUBLIC_HOST` and `BUILDER_HOST` required for every
  install.

**Upgrading (breaking for self-hosters):**

- `SITEBUILDER_ALLOW_NO_ACCESS` is gone. Without Cloudflare Access the builder now starts normally; setting only one of
  `SITEBUILDER_ACCESS_TEAM_DOMAIN` and `SITEBUILDER_ACCESS_AUD` still stops the start.
- Migration 0015 adds a nullable `users.totp` column (0014 adds `component_settings.glass`). Both are additive.
  `install.db` also gets a `backup_runs` table on first start. Back up first, as in [operations](docs/16-operations.md#upgrades).
- The builder's nginx upload limit rises from 30 MB to 500 MB (`client_max_body_size`). A video upload is read into memory,
  so a 500 MB upload needs about 500 MB of RAM; lower the video size setting if the host is small.
- Compose mounts `SITEBUILDER_BACKUP_HOST_DIR` (default `./backups`) at `/opt/skewstone/backups`. Create it owned by uid
  1000, mode 0700, or backups fail. The `SITEBUILDER_BACKUP_S3_*` variables no longer do anything.
- Plugin core ranges: see the Block API note above.

## v0.1.3 (2026-12-05)

Roles move into install.db, and every install gets one.

- **Block API:** no changes. Block schemas and versions are the same as 0.1.2. Plugins for core `>=0.1.0 <0.2.0`
  keep working.
- **Access:** every install (including a single-site one) gets an `install.db` on first start. People's roles and the
  operator flag live only there. Migration 0013 drops `users.role` and `users.is_operator` after copying any roles
  `install.db` does not already have, and backs up both files first. An upgrade from 0.1.2 keeps the same people and
  roles.
- **Builder:** the live-site link uses the site's primary address from install.db (a confirmed custom domain, otherwise
  the built-in one).
- **Public demo:** goldens and sandboxes carry install.db; the visitor is still operator of both demo sites. The demo
  host no longer serves the tunnel-only marketing, docs and plugins vhosts (those live on the public marketing host).

## v0.1.2 (2026-12-05)

Multisite reaches its contract step, and the public demo becomes a two-site install.

- **Block API:** no changes. Block schemas and versions are the same as 0.1.1. Plugins for core `>=0.1.0 <0.2.0`
  keep working.
- **Multisite:** import a standalone install as a site; site templates (Riverside, Lumenvale Group); a Domains screen
  (manual mode); canonical links and site addresses come from install.db.
- **Agents (breaking on multisite installs):** the un-prefixed `/agent/mcp` and `/agent/v1` answer 410 on a multisite
  install. Use the site-scoped `/agent/s/<slug>/mcp`; the Agents tab shows it. Single-site installs are unchanged.
- **Public demo:** a whole-install sandbox per visitor with Riverside (riverside.skewstone.com) and Lumenvale Group
  (demo.skewstone.com); the visitor is operator in their sandbox. Domains and new sites are locked. Deployed only from
  release tags with `deploy/skewstone/deploy-demo.sh`.
- Also: Sections screen and per-type site CSS, plugin settings pinned on releases, per-person AI tokens, site invites,
  automatic edge sync.
