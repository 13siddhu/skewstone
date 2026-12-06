---
title: Hosting and install
---

# Hosting and install

An install runs one site unless you switch multisite on (below). Production is a builder process (the API, the editor, and the job worker) and nginx for the published files. Docker Compose is the supported install. See `deploy/` in the repository.

Cloudflare in front is recommended (fast cache, purge on publish, and Cloudflare Access on the builder hostname), but not required. To run on any server with automatic HTTPS instead, follow [Deploy on a $6 VPS in 10 minutes](/guide/vps). Without Access, people can turn on [two-factor sign-in](/guide/two-factor). The public demo does not ask for a code.

The Skewstone public hosts, when you use the bundle in `deploy/skewstone/`, are:

| Host | What it serves |
| --- | --- |
| `skewstone.com` | Marketing page |
| `docs.skewstone.com` | These docs |
| `plugins.skewstone.com` | Plugin package files |
| `demo.skewstone.com` | The published demo site |
| `demo-admin.skewstone.com` | The demo builder |

`www.skewstone.com` redirects to `https://skewstone.com`. The same files also answer on the preview ports in that bundle, so a private host header still works.

The public demo is the builder with demo mode on. Each visitor gets a separate copy of the database, media, and published files. Marketing, docs, and the plugin files are ordinary static sites and do not run that process.

Backups, restores, and the Access setup for a normal install are in `docs/16-operations.md` in the repository.

## Several sites on one install

Multisite is off by default. When it is on, one install holds many sites: each site has its own database, media and
published files, and one sign-in works on all of them with a role on each. See [Several sites](/guide/multisite) for
what that looks like in the builder. For the person running the server, the install needs:

- the flags `SITEBUILDER_INSTALL_DB`, `SITEBUILDER_ROLES_FROM_INSTALL=1` and `SITEBUILDER_MULTISITE=1`, and optionally `SITEBUILDER_SITES_ROOT_DOMAIN` for built-in addresses such as `<slug>.example.org`;
- nginx on the builder host passing `/s/<slug>/` to the builder, and a generated edge file (`sites.conf`) that gives each live hostname its own server block. Create the `<data>/edge` folder and generate the file once (`npm run edge-config`); after that the builder keeps it in step with the list of sites (a couple of seconds after start, every 10 seconds, and straight after a site is created). Set `SITEBUILDER_EDGE_SYNC=0` to stop that. nginx reloads the file only after `nginx -t` passes;
- `variables_hash_bucket_size 128;` and `variables_hash_max_size 4096;` in nginx's `http` block (the shipped template has them), or `nginx -t` fails once the first extra site exists;
- for built-in addresses behind a Cloudflare Tunnel, a proxied wildcard DNS record and a matching wildcard ingress rule.

The checklist, with a rollback for every step, is `docs/how-to/multisite-go-live.md` in the repository.
