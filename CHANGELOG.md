# Changelog

Releases follow semantic versioning ([docs/16-operations.md](docs/16-operations.md)). The npm packages under
`packages/` are versioned and published separately.

## Unreleased

- **Tokens mint tokens (ADR 0018 amendment):** an admin or operator token can `create_token` and `rotate_token`
  (REST `/agent/v1/manage/tokens/create` and `/rotate`) and gets the secret once, never above its own rights.
  Minted tokens expire after 90 days by default. `invite_user` takes `active: true` for an account that can own a
  token at once (no password, no invite email). All audited with the acting token. Run such agents on a provider
  that does not train on chats and keeps minimal data. Admins can no longer make or rotate an operator's token.
- **Backups (ADR 0028):** one install-wide backup per night (install.db plus every site's database and media originals)
  into a local folder with a manifest and SHA-256 checksums. Settings › Backups sets the folder, optional encryption
  with a dedicated backup key (shown once), and lists every run as ok, failed or skipped; admins see a banner when a
  run fails. `npm run backup -- run|status|verify|restore`. Restore checks the secret key and needs
  `--backup-key-file` for encrypted backups. Removed: S3 upload, `.sbk` archives and `scripts/restore.ts`.

- **Liquid Glass (ADR 0027):** an admin-only, per-site toggle (off by default) puts real refraction glass on Hero,
  VideoHero and CallToAction buttons and CardGrid cards. Per-type on/off and tint live in Sections; a section can opt
  out with `--sk-glass: off`. User CSS always wins. Off pages are byte-identical. No CSP change. Migration 0014 adds
  `component_settings.glass`. Kill switch: `SITEBUILDER_GLASS=off`.
- **Liquid Glass across a site (ADR 0027 addendum):** with glass on, the header button, Numbers strip, donation box,
  Gallery photos and Testimonials quotes get glass too. Cards are frosted and keep their borders and shadows.
  Off pages are still byte-identical. `scripts/republish.ts` now loads enabled plugins first, so plugin sections
  no longer render as missing.
- **Liquid Glass on every component (ADR 0027 second addendum):** photos in TextAndImage and StoryBeforeAfter, FAQ
  items, Gift tiers, the header logo, phone menu button and drawer, and the footer logo. Tinted glass keeps a
  user-painted colour as its tint instead of yielding.
- **Builder:** a public design preview page at `/showcase` with Liquid Glass components (Vue port, vendored tarballs under
  `vendor/liquid-glass/`, ADR 0026; full component library from the fork at 437ae92). It is the public showcase at
  showcase.skewstone.com, with a banner saying the content is fictional. Published sites are unchanged.
- **Block API:** no changes.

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
