# 0024: skewstone.com runs as its own install until multisite can host a second site

- **Status:** Accepted (3 Dec 2026): Spencer asked for the new site to go live; it replaced the old page the same day
- **Date:** 2026-12-03
- **Related:** [ADR 0021](0021-multisite.md) (multisite), [multisite-scoping.md](../multisite-scoping.md), [ADR 0003](0003-static-output.md) (static output)

## Context

Spencer asked (3 Dec 2026) for skewstone.com to be rebuilt in Skewstone itself, "as a multi site test", with the
masthead video as a hero and the content overhauled. Until then skewstone.com was one hand-written static page
(`site/marketing/`), copied to the edge host.

ADR 0021 makes multisite core, but only phase 1 (`install.db`, behind a flag) is built. Hosting a second site in one
install needs phases 0 to 5 (per-site runtime and registry, roles by membership, domains and the front door,
provisioning): 5 to 11 engineer-weeks by the scoping estimate.

## Decision

Run skewstone.com as a **second Skewstone install on the same host** as the internal install: its own
Compose project (`skewstone-www`), directory, `.env` and secret key, database, media, published tree, users, agent
tokens and plugins, on its own loopback port, routed by the host's nginx. It uses the same image as the other
install, built from `main`.

- It is a real site: built and edited through the agent gateway (MCP) and the builder, published as static files.
- It is private until cutover: tailnet only, indexing off.
- Cutover is a separate, explicit step that needs Spencer's OK: either copy the published release to the edge host's
  marketing directory, or route the public hostname to this install.
- When multisite phase 5 lands, this install becomes site #2 of a multisite install by importing its database and
  media; the layout (one directory per site) is already the one ADR 0021 chose.

## Options considered

| Option | Effort | Risk | Why not / why |
| --- | --- | --- | --- |
| Build multisite phases 0 to 5 first | 5 to 11 weeks | High: touches auth, publish, plugins, nginx | Right destination, wrong order for a marketing site |
| **Second install on the same host** | Half a day | Low: no code change, data isolated | **Chosen** |
| Keep hand-writing static HTML | Hours | Lowest | Does not dogfood the product; Spencer asked for it as a site |

## Consequences

- Two builders on one 2-core, 4 GB container. Each idles at about 90 MB, so this is fine for now.
- Users and tokens are not shared between the two installs (one login per install, not one login per person). This
  is the gap multisite closes.
- Each install takes its own plugin installs and updates (as ADR 0021 requires anyway).
- Deploys are per install (`deploy-internal.sh`, `deploy-www.sh` on the operator's box); see
  [how-to/deploy-and-rollback.md](../how-to/deploy-and-rollback.md#several-installs-on-one-host).

## Go-live (3 Dec 2026)

The install runs on the same host as the internal builder (`deploy/skewstone-www/`). `publish-marketing.sh` copies its published release and media
renditions to `/srv/skewstone/marketing` on the public edge, which already serves skewstone.com, so no
Cloudflare or DNS change was needed. The old hand-written page in `site/marketing/` was retired.
