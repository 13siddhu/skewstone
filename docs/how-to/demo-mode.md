# How to run and maintain the public demo

**Type:** how-to. Decisions: [ADR 0020 addendum](../decisions/0020-addendum-public-demo.md) (sandboxes) and
[ADR 0023](../decisions/0023-demo-agent-door.md) (private agent door). Host layout and the exact nginx/Compose files:
[deploy/skewstone/README.md](../../deploy/skewstone/README.md).

## What demo mode is

`SITEBUILDER_DEMO_MODE=1` turns a builder into a public demo:

- One shared, published sign-in (`demo@skewstone.com` / `skewstone-demo`; public on purpose).
- The demo is a whole multisite install with two sites: Riverside Community Pantry (riverside.skewstone.com) and
  Lumenvale Group, a corporate site with a news section (demo.skewstone.com). The demo person is the install's
  operator, so both sites are in the site switcher.
- Each visitor gets their own sandbox: a file copy of the whole golden install (install.db, both sites' databases,
  media and published sites). Reset, or two
  hours idle, puts that copy back to the start. One visitor cannot see another's edits.
- Locked: plugin installs, domains, new sites, user changes, backups, secrets, mail, AI calls and AI settings, the public hostname,
  indexing. The agent gateway answers only on the private door (below).
- Sign-in is behind Cloudflare Turnstile. The demo refuses to start without `SITEBUILDER_TURNSTILE_SECRET_KEY`
  (`SITEBUILDER_TURNSTILE_DISABLED=1` is for local development only).

## Rebuild the golden snapshot

The golden snapshot is what every new sandbox starts from (pages, brand, plugins, media).

```bash
docker compose -f deploy/skewstone/docker-compose.yml exec -T builder npm run demo:golden
```

For a release, use `deploy/skewstone/deploy-demo.sh <tag>` instead: it rebuilds the golden in the new image, with
backups and a rollback. Do a manual rebuild after a plugin release (so new visitors get the new version) or a change to the demo's starting content.
Back up the current golden directory first. Existing sandboxes keep their copy until they reset.

## The hourly sweep

`skewstone-demo-sweep.timer` runs `npm run demo:sweep` hourly. A live builder closes expired sandboxes itself; if
its heartbeat is stale, the sweep deletes them.

## The private agent door

The demo's MCP/REST gateway is reachable only on the owner's tailnet:

```bash
tailscale serve --bg --https=8446 http://127.0.0.1:8086
```

with `SITEBUILDER_DEMO_AGENT_HOST=demo-agent.internal` and
`SITEBUILDER_DEMO_AGENT_ORIGIN=https://<machine>.<tailnet>.ts.net:8446` in `.env`. A visitor makes a token in
Settings, Agents inside their sandbox; it names that sandbox, dies with it, expires within 24 hours, and is capped
(3 tokens per sandbox; 60 reads/min, 20 writes/min, 10 publishes/hour, 20/day). Turn the door off with
`tailscale serve --https=8446 off`.

## Troubleshooting

- **"Complete the check, then sign in" with no checkbox:** check `GET /api/v1/demo/status` answers 200. A stale
  session cookie from a reset sandbox must be treated as signed out (fixed 3 Dec 2026, PR #41); a 503 there stops
  the Turnstile widget from loading.
- **Plugin sections vanish after a visitor publishes:** each sandbox must load its own plugins (fixed in PR #43).
