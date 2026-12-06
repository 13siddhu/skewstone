# Decision records

Short records of decisions that are locked in. Each has a status, the context, the decision and the consequences. To change one, add a new record that supersedes it. Number 0017 was never used.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-nuxt.md) | Nuxt as the framework | Accepted |
| [0002](0002-no-varnish-cloudflare-mandatory.md) | No Varnish, Cloudflare mandatory | Accepted |
| [0003](0003-static-output.md) | Static output served by nginx | Accepted |
| [0004](0004-incremental-publish.md) | Compile once, render only changed pages on publish | Accepted |
| [0005](0005-rollback-and-approval.md) | Rollback follows releases; access is the only rule for publishing (no approvers) | Accepted |
| [0006](0006-site-layer.md) | Custom code lives in a `site/` layer, outside core | Accepted |
| [0007](0007-single-site-install.md) | One site per install, operator role, Cloudflare Access in front of the builder | Superseded in part by 0021 |
| [0008](0008-editor-shape.md) | Editor shape for v1 | Accepted |
| [0009](0009-sqlite-drizzle-and-jobs.md) | SQLite with Drizzle, and a job table instead of a queue service | Accepted |
| [0010](0010-zod-versioned-blocks-structured-rich-text.md) | Zod block schemas with versions, and structured rich text | Accepted |
| [0011](0011-named-tracking-integrations.md) | Tracking through named integrations, not a raw script slot | Accepted |
| [0012](0012-ai-panel-screens-v1.md) | Where the AI panel appears in v1 | Accepted |
| [0013](0013-renditions-at-upload.md) | Image renditions are made at upload time with sharp | Accepted |
| [0014](0014-first-party-vue-editor.md) | Build our own Vue editor, do not depend on Gissen or Page Composer in v1 | Accepted |
| [0015](0015-gmail-workspace-mail.md) | Send mail through Google Workspace and the Gmail API | Accepted |
| [0016](0016-xai-oauth.md) | Optional Sign in with xAI (device code, off by default) | Accepted |
| [0018](0018-agent-gateway.md) | Agent gateway: one REST API and one MCP server, drafts first, a token acts as its owner (rules only narrow) | Accepted |
| [0019](0019-custom-css.md) | Custom CSS: author text, a sanitiser, prefix at render, and CSS is gated at edit time (admin) | Accepted |
| [0020](0020-plugins.md) | Declarative plugins an admin installs, with no public marketplace | Accepted |
| [0020 addendum](0020-addendum-public-demo.md) | Public demo: one sandbox per visitor, reset of the caller only | Accepted |
| [0021](0021-multisite.md) | Multisite is core: a database file per site, one login with a role per site, plugins unique to each site, domains per site | Accepted |
| [0022](0022-preview-links.md) | Preview links: read-only draft links on a separate host, pinned, people only, off by default | Accepted |
| [0023](0023-demo-agent-door.md) | A private agent door on the public demo: tailnet only, sandbox-scoped, capped tokens | Accepted |
| [0024](0024-skewstone-com-own-install.md) | skewstone.com runs as its own install on the same host until multisite can host a second site | Accepted |
| [0025](0025-multisite-delivery-plan.md) | Multisite delivery plan: eight stages, smallest first; skewstone.com moves in at stage 7 | Accepted |
| [0026](0026-liquid-glass-preview.md) | Liquid glass components, vendored, on a design preview page only | Proposed |
| [0027](0027-liquid-glass-per-site.md) | Liquid Glass on published sites: per-site toggle, hooks in the markup, one injected runtime | Accepted (amended 6 Dec 2026) |
| [0028](0028-local-backups.md) | Install-wide local backups with checksums; optional encryption with a dedicated backup key; honest run status | Accepted |
