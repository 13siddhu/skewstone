# Changelog

Releases follow semantic versioning ([docs/16-operations.md](docs/16-operations.md)). The npm packages under
`packages/` are versioned and published separately.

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
