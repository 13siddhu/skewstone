# 0007: One site per install, operator role, Cloudflare Access in front of the builder

- **Status:** Accepted
- **Date:** 2026-11-17
- **Superseded in part (2 Dec 2026, accepted):** "One site per install", the operator flag on a user row, and "the operator cannot edit or publish content" are replaced by [ADR 0021](0021-multisite.md) (operator is install-level god mode). The Compose install and Cloudflare Access decisions stand.

## Context

Multi-site, how the software is installed, who runs it, and how the builder login is protected were all open. A hosting partner (for example Castlegate) may run the server for an organisation without doing its content.

## Decision

- **One site per install in v1.** Every table still has a `site_id` column from day one, so multi-site later is a feature, not a rewrite. In v1 there is exactly one row in `sites`.
- **Install with Docker Compose:** a builder container (Nuxt and Nitro, which also runs the job worker) and an nginx container, sharing volumes for releases, media and the database. A plain systemd install is documented too, but Compose is the supported path.
- **Roles:** Editor, Approver, Admin, plus **Operator**. The operator manages System (health, upgrades, backups, logs, integrations). An admin can do everything except operator-only server tasks. One person can hold both. (Amended 2 December 2026: the operator also has full content access, see below.)
- **Cloudflare Access is required in front of the builder** hostname in production. It is free for small teams and adds a second factor (email code or Google or Microsoft sign-in) before anyone reaches the builder login. The builder refuses to start in production mode unless an Access audience tag is configured or an explicit `SITEBUILDER_ALLOW_NO_ACCESS=1` override is set (for development and unusual installs).
- The builder still has its **own login** (email and password, scrypt hashed) as a second layer. TOTP inside the app is later.

## Consequences

- Simple to install and back up: one server, two containers, three volumes.
- The schema is ready for multi-site.
- A hosting partner can be given exactly the access they need.
- Cloudflare Access becomes part of setup, alongside the Cloudflare zone already required by ADR 0002.

## Amendment, 2026-11-20 ([ADR 0018](0018-agent-gateway.md))

Cloudflare Access cannot sign in an AI connector. When the agent gateway is switched on (`SITEBUILDER_AGENT_GATEWAY=1`) its paths are under `/agent/`. They can be exempted from Access in two matching places:

- In Cloudflare: a second Access application for `<builder host>/agent` with a Bypass policy for Everyone (the more specific application wins), or serve the gateway on its own hostname.
- In the app: `SITEBUILDER_AGENT_ACCESS=bypass` makes `server/middleware/00.access.ts` skip the Access token check for `/agent/` only. It has no effect unless the gateway is on.

The rest of the builder stays behind Access. Everything under `/agent/` needs a bearer token; it never reads the session cookie. Bypass turns off Cloudflare's Access logging for that path, so the audit log in the builder is the record.

## Amendment, 2026-11-24

The public demo at demo-admin.skewstone.com runs with `SITEBUILDER_DEMO_MODE=1`. That install does not use Cloudflare Access. Visitors sign in with the published account `demo@skewstone.com` / `skewstone-demo`. That password is published on purpose and is not a secret. A plain visit does not mint a sandbox. The demo login is behind Cloudflare Turnstile, and a sandbox is created only after that check passes. Each visitor gets their own database, media, and published files. The demo refuses plugin installs, user changes, backups, secrets, mail, AI calls, the agent gateway, hostname changes, and indexing changes. Marketing, docs, and the plugins host stay public and indexable. Every other production builder still requires Cloudflare Access.


## Amendment, 2 December 2026: the operator is god mode

The operator flag grants **full access to everything, content included**, with any site role or none. The reason is practical: a support person at the hosting partner must be able to sign in and remove offending content on any site without being given a site role first. The earlier wording ("cannot edit or publish content") was never enforced in code and is withdrawn.

- `can()` allows every action for an operator. Role comparisons use `effectiveRole()`, which counts an operator as an admin. A user can hold the role `none` (an operator with no site role); `none` without the operator flag can do nothing.
- Because the flag is so strong, **only an operator can set or clear it**, and only an operator can create or assign the role `none`. A site admin who is not an operator gets 403 on `POST /users` and `PATCH /users/:id` for those fields, on themselves included. An AI session or an agent token acting for an operator cannot grant it either.
- There is no two-person review step. An operator can publish, unpublish, and delete directly, and that is written to the audit log with `operator: true`.
- Everything an operator does is written to the audit log with `operator: true` in the details, and granting or clearing the flag are their own events (`user.operator_granted`, `user.operator_cleared`).

## Amendment, 2 December 2026 (second): roles are an access ladder

See [ADR 0005](0005-rollback-and-approval.md), "access is the only rule". Roles decide what a person can **edit**, and whatever they can edit they can publish. There is no approver and no separate publish right. The operator stays god mode.

| Role | Can edit (and so publish) | Stored as |
| --- | --- | --- |
| Operator | Everything, on every site, plus System | the operator flag (with `none` or any site role) |
| Admin | Settings (users, domain, integrations, tokens, rollback) and everything below | `admin` |
| Editor | Menus, brand, site parts, plugins (including install), page types, forms and embeds, deleting media, publish history, and everything below | `editor` |
| Publisher | Content and pages | `publisher` |

Built on 2 December 2026 with the Kate-branch merge: migration `0010_role_ladder.sql` made every approver an admin (users and invites). See ADR 0005, fourth amendment.

## Amendment, 7 Dec 2026: Cloudflare Access is recommended, not required

- The builder starts in production without Cloudflare Access. If both `SITEBUILDER_ACCESS_TEAM_DOMAIN` and `SITEBUILDER_ACCESS_AUD` are set, every request is still checked against Access; setting only one of them stops the start (a typo, not a choice). `SITEBUILDER_ALLOW_NO_ACCESS` is gone.
- Without Access, the builder's own sign-in is the front door, with optional per-person TOTP two-factor sign-in in the app (Settings). This replaces "TOTP inside the app is later" above.
- Compose gains an optional `caddy` service (`--profile https`) for automatic HTTPS on any VPS, and `deploy/quickstart.sh` sets up builder, nginx and Caddy without Node on the host. Cloudflare stays recommended for the public site (cache and purge by tag when the zone is configured).
- Why: "Must use Cloudflare Access" ruled out most people trying Skewstone on their own server. Owners can make that call themselves.

