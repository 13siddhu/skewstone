# Multisite go-live checklist (stage 6, ADR 0025)

**Type:** how-to. How to switch several sites on for an install, step by step, with a rollback for each step. What the
flags do is in [16-operations.md](../16-operations.md#multisite).

The internal install went through these steps on 3 Dec 2026, with the owner's approval for each step that
touches DNS or the tunnel. Do the same on any other install: take each step alone, and check before the next. All of it is off by
default. Paths assume the standard compose install (`deploy/docker-compose.yml`), with `install.db` at
`/var/lib/sitebuilder/data/install.db` in the container. New sites then live in `<data>/sites/<id>/`.

## 0. Before anything
1. Back up `sitebuilder.db`, `install.db` (if present), media and `site/` (the normal backup plus a file copy).
2. Deploy main at or after the stage 6b merge with your usual deploy. Do not set any flag yet. Smoke-test the first site.

## 1. Env flags (the builder's `.env`, then restart the builder container)
```
SITEBUILDER_INSTALL_DB=/var/lib/sitebuilder/data/install.db
SITEBUILDER_ROLES_FROM_INSTALL=1
SITEBUILDER_MULTISITE=1
SITEBUILDER_SITES_ROOT_DOMAIN=skewstone.com    # only if step 3 (wildcard DNS) is going ahead; otherwise leave unset
```
Effect: everyone signs in again once (sessions move to `install.db`). The first site is unchanged at its plain paths.
Rollback: remove `SITEBUILDER_MULTISITE` (and the others) and restart. The first site works as before. New sites stay on disk,
unreachable.

## 2. nginx (the compose nginx of the install)
1. In `deploy/nginx.conf.template`, builder server block, replace `location ^~ /s/ { return 404; }` with a proxy to the
   builder, exactly as `location /` does. Builder pages for other sites are at `/s/<slug>/…`. Leave the preview host's
   `/s/` block alone (preview links use that prefix, on the preview host only). The builder host must keep overwriting
   `x-skewstone-surface` (it does today). The shipped template still answers 404 on `/s/`, so an install that turns
   multisite on has to make this change itself. The internal install does it with a small idempotent patch that its deploy script runs after copying the template.
2. Create `<data>/edge` and generate the edge config once. After that the builder keeps it in step with install.db
   (at start, every 10 seconds and straight after a site is created; off with `SITEBUILDER_EDGE_SYNC=0`), and the nginx
   entrypoint reloads after `nginx -t` passes. To run it by hand:
   `docker compose exec builder npx tsx scripts/edge-config.ts --install /var/lib/sitebuilder/data/install.db --out /var/lib/sitebuilder/data/edge --sites-root /var/lib/sitebuilder/sites`
3. Compose nginx volumes: add `${SITEBUILDER_DATA_DIR}/sites:/var/lib/sitebuilder/sites:ro` and
   `${SITEBUILDER_DATA_DIR}/edge:/etc/nginx/sites-edge:ro`.
4. In the `http {}` context: `include /etc/nginx/sites-edge/*.conf;` (the file is `sites.conf`). Its `default_server`
   returns 404 for unknown hosts. If `PUBLIC_HOST` relied on being the default server, give it an explicit `server_name`.
5. Keep `variables_hash_bucket_size 128` and `variables_hash_max_size 4096` (the shipped template has them): without them
   `nginx -t` fails with "could not build variables_hash" once one edge site exists.
6. nginx renders its template only when it starts, so recreate the nginx container rather than reloading it after a
   template change. Run `nginx -t` first. Rollback: remove the include and volumes, restore the `/s/` 404 rule, `nginx -t`, restart nginx.

## 3. DNS and tunnel (Cloudflare, only with explicit approval)
- For `<slug>.skewstone.com` built-in addresses: a proxied wildcard `*.skewstone.com` CNAME to the existing tunnel, and
  a matching `*.skewstone.com` ingress rule in cloudflared pointing at the install's nginx. The internal install uses exactly this.
  Without it, sites are reachable in the builder only, and get published with custom domains later.
- Rollback: delete the wildcard record and the ingress rule.
- `skewstone.com` and `www` stay as they are ([ADR 0024](../decisions/0024-skewstone-com-own-install.md), served from their own install until stage 7).

## 4. The edge and static hosts
- The public edge (skewstone.com marketing copy): no change unless step 3 routes the wildcard through it.
- The showcase host: no change expected (confirm before going live).

## 5. Smoke test after go-live
Sign in once, create a site as a platform operator (Settings, Sites, or `POST /api/v1/sites`), switch to it with the site
switcher, add a page, publish, check `<data>/sites/<id>/current`, and check that a member of the first site only gets a 404 at
`/api/v1/s/<slug>/pages`. Then issue an AI token for yourself on the new site (Your account, AI access) and check its MCP address,
`/agent/s/<slug>/mcp`, answers, and that the same token gets `401` on the first site's `/agent/mcp`.
