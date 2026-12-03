# Multisite go-live checklist (stage 6, ADR 0025)

CT 119 went live on 3 Dec 2026 (Spencer's go). Each step needs Spencer's go on other installs. All of it is off by default and each step rolls back on
its own. Paths assume the standard compose install (`deploy/docker-compose.yml`), with install.db at
`/var/lib/sitebuilder/data/install.db` in the container. New sites then live in `<data>/sites/<id>/`.

## 0. Before anything (CT 119, internal install)
1. Back up: `sitebuilder.db`, `install.db` (if present), media and `site/` (the normal backup plus a file copy).
2. Deploy main at or after the stage 6b merge with the usual manual script. Do not set any flag yet. Smoke-test site #1.

## 1. Env flags (CT 119 internal install `.env`, then restart the builder container)
```
SITEBUILDER_INSTALL_DB=/var/lib/sitebuilder/data/install.db
SITEBUILDER_ROLES_FROM_INSTALL=1
SITEBUILDER_MULTISITE=1
SITEBUILDER_SITES_ROOT_DOMAIN=skewstone.com    # only if step 3 (wildcard DNS) is approved; otherwise leave unset
```
Effect: everyone signs in again once (sessions move to install.db). Site #1 is unchanged at its plain paths.
Rollback: remove `SITEBUILDER_MULTISITE` (and the others) and restart. Site #1 works as before. New sites stay on disk,
unreachable.

## 2. nginx (the compose nginx for the internal install on CT 119)
1. `deploy/nginx.conf.template`, builder server block: replace `location ^~ /s/ { return 404; }` with a proxy to the
   builder (as `location /`). Builder pages for other sites are at `/s/<slug>/…`. Keep the preview host's
   `/s/` block as it is. The builder host must keep overwriting `x-skewstone-surface` (it does today).
2. Generate the edge config after each site or domain change (no automatic hook yet):
   `docker compose exec builder npx tsx scripts/edge-config.ts --install /var/lib/sitebuilder/data/install.db --out /var/lib/sitebuilder/data/edge --sites-root /var/lib/sitebuilder/sites`
3. Compose nginx volumes: add `${SITEBUILDER_DATA_DIR}/sites:/var/lib/sitebuilder/sites:ro` and
   `${SITEBUILDER_DATA_DIR}/edge:/etc/nginx/sites-edge:ro`.
4. In the `http {}` context: `include /etc/nginx/sites-edge/sites.conf;`. Its `default_server` returns 404 for
   unknown hosts. If PUBLIC_HOST relied on being the default server, give it an explicit `server_name`.
5. The template sets `variables_hash_bucket_size 128` and `variables_hash_max_size 4096` (from 3 Dec 2026): without them
   `nginx -t` fails with "could not build variables_hash" once one edge site exists. Keep them if you use your own config.
6. `nginx -t`, then reload. Rollback: remove the include and volumes, restore the `/s/` 404 rule, `nginx -t`, reload.

## 3. DNS and tunnel (Cloudflare, only with explicit approval)
- For `<slug>.skewstone.com` built-in addresses: a proxied wildcard `*.skewstone.com` CNAME to the existing tunnel, and
  a matching `*.skewstone.com` ingress rule in cloudflared pointing at the internal install's nginx. Without this,
  sites are reachable in the builder only and get published with custom domains later.
- Rollback: delete the wildcard record and the ingress rule.
- `skewstone.com` and `www` stay as they are (ADR 0024, served from CT 117).

## 4. CT 117 / CT 118
- CT 117 (edge, skewstone.com marketing copy): no change unless step 3 routes the wildcard through it.
- CT 118: no change expected (confirm before going live).

## 5. Smoke test after go-live
Sign in once, create a site as a platform operator (`POST /api/v1/sites`; there is no create-site screen yet), switch to it with the site
switcher, add a page, publish, check `<data>/sites/<id>/current`, and check that a member of site #1 only gets a 404 at
`/api/v1/s/<slug>/pages`.
