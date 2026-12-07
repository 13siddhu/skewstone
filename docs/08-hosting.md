# Hosting

Draft. The public site should be boringly simple to host.

## Reference stack

```
Visitor -> Cloudflare (mandatory) -> nginx -> static files on disk
```

- **nginx** serves the generated HTML, CSS, JS and media from disk, with gzip. Media renditions use a long immutable cache. `/embed.js`, `/header.js`, and `/analytics.js` are not hashed; their cache times are in [Cache headers](#cache-headers-starting-point) below.
- **Cloudflare** sits in front of every site. It caches at the edge close to visitors, handles TLS at the edge, and absorbs attacks. It is not optional.
- **No Varnish.** See below.

The builder (Nuxt app, Nitro API and job worker) runs on the same server as nginx, in its own container, behind its own hostname and login, with **Cloudflare Access required** in front ([ADR 0007](decisions/0007-single-site-install.md)). Install is by Docker Compose ([16-operations.md](16-operations.md#install)).

The public site and the builder both listen on port 80. The shipped nginx config has no client certificate check and no IP allow list. The builder server uses Cloudflare's `set_real_ip_from` ranges and `CF-Connecting-IP` (`deploy/cloudflare-real-ip.conf`), then the proxy overwrites `X-Forwarded-For` with `$remote_addr` and clears `CF-Connecting-IP` before the request reaches the app. Sign-in limits and agent IP allow-lists use the last `X-Forwarded-For` entry. Anyone who runs without that nginx must overwrite `X-Forwarded-For` the same way. Appending, or trusting `CF-Connecting-IP` in the app, is not what this build does.

HTML is `public, max-age=0, s-maxage=86400`, except 404 and 410, which are `no-store`.

**Operator checklist:** firewall the host's ports 80 and 443 so only Cloudflare's published ranges can connect. Authenticated Origin Pulls need TLS on the origin. This config does not terminate TLS and does not check a client certificate. See [15-security.md](15-security.md#the-origin-server).

## Why Cloudflare is mandatory

- Visitors are often spread across countries. One origin server alone means slow pages for distant visitors.
- Edge caching makes a small, cheap origin server plenty.
- Free TLS, DDoS protection and bot filtering for organisations that cannot afford an incident.
- A good API for targeted cache purge.

Making it mandatory also keeps the project simple: one supported setup to document and test, not a matrix of CDNs. Other CDNs could be added later as purge adapters if people ask.

## Why no Varnish

Varnish is great for caching dynamic pages in front of an app server. Here the origin is already static files on nginx, which are served from the OS page cache at very high speed, and Cloudflare caches at the edge on top. Varnish would add another service to run, configure, secure and purge, and its own TLS story, for very little gain. See [ADR 0002](decisions/0002-no-varnish-cloudflare-mandatory.md).

## Publishing

From [ADR 0004](decisions/0004-incremental-publish.md) and [ADR 0005](decisions/0005-rollback-and-approval.md):

1. Approver clicks **Approve and publish**. A `publish` job is queued (one at a time).
2. The renderer works out which pages are affected (the approved page, plus any page whose dependencies changed; every page for header, footer, menu or theme changes) and renders them with the compiled render bundle.
3. A new release folder is made as a hard-link copy of the previous one, the changed pages are written into it, and sitemap.xml, `redirects.map` and the search index (if enabled) are regenerated. The release manifest records every version it contains.
4. The `current` symlink is switched to the new release in one step, and the database "published" pointers are updated to match.
5. Cloudflare is purged **by cache tag**: tags are per site, `<site id>:<tag>`, so one site's purge never clears another's on the same zone. Each HTML page is served with `Cache-Tag: <site id>:page-<id>`, and every page also carries `<site id>:shell`. A page publish purges its own tag (plus the tags of pages that list it); a header, footer, menu or theme change purges `shell`.
6. The last 10 releases are kept on disk for instant rollback. Media lives in a shared folder outside the releases.

```
/srv/sitebuilder/
  releases/
    2026-11-16T10-00-00Z/
    2026-11-16T11-30-00Z/
  current -> releases/2026-11-16T11-30-00Z
  media/      (shared, append-only, served at /media/)
  data/       (SQLite database)
```

### Cloudflare purge: plans and limits

Verified on 17 Nov 2026 against Cloudflare's docs: since **April 2025, every purge method (by URL, tag, prefix, hostname, and purge everything) is available on all plans, including Free** ([changelog](https://developers.cloudflare.com/changelog/post/2025-04-01-purge-for-all/), [purge docs](https://developers.cloudflare.com/cache/how-to/purge-cache/)). Earlier docs here assumed tags and prefixes needed certain plans; that is no longer true.

Rate limits still differ by plan. For tag, prefix, hostname and purge everything, the Free plan allows 5 requests a minute (bucket of 25) with up to 100 tags or prefixes per request; Pro allows 5 a second. A normal publish uses one or two requests, so Free is enough for a typical charity. The purge job batches tags and retries on a rate-limit reply.

### Site rollback

An admin can switch `current` back to any kept release. The database pointers are reset to that release's manifest in the same step, Cloudflare is purged with `shell`, and the action is logged and emailed ([ADR 0005](decisions/0005-rollback-and-approval.md)).

## Cache headers (starting point)

- HTML: short browser cache, long edge cache, purge on publish (for example `Cache-Control: public, max-age=0, s-maxage=86400`), plus the `Cache-Tag` header. Cloudflare holds it and the purge keeps it fresh.
- HTML error responses (404 and 410) are `Cache-Control: no-store`. They are not cached at the edge, so a missing address that is published later is not stuck behind an old 404.
- The builder writes `cache-tags.map` and `csp.map` into each release so nginx can send those headers (see `deploy/nginx.conf.template`, which Compose mounts). `csp.map` includes `frame-ancestors 'none'` even though the page's CSP `<meta>` does not (browsers ignore that directive in a meta tag). The shipped public nginx also sends `X-Frame-Options: DENY` on published pages, and `Strict-Transport-Security: max-age=31536000` (only for requests that arrived over TLS, judged by `X-Forwarded-Proto`) and a restrictive `Permissions-Policy` on every published response (see [15-security](15-security.md)). Theme CSS is inlined in the HTML, following the sample-page spike.
- Media renditions are `public, max-age=31536000, immutable`. The builder's hashed `/_nuxt/` files use that same cache. `/embed.js`, `/header.js`, and `/analytics.js` are not hashed. `/embed.js` and `/header.js` are `public, max-age=300, s-maxage=3600` with the site's `shell` tag. `/analytics.js` is `public, max-age=0, s-maxage=3600` with the site's `shell` tag. The builder writes the prefixed tags into `cache-tags.map` (a catch-all `~^/` entry gives everything else the shell tag, and `~^/media/` the media tag), and nginx sends `$cache_tags` from that map everywhere. The first deploy of per-site tags needs one full Cloudflare purge, because pages cached under the old bare `shell` and `page-<id>` tags are no longer named by any purge (they age out otherwise).

## Server

One small VPS (for example OVH or Hetzner) is enough for most organisations: nginx, the builder, SQLite and media on local disk, automatic security updates, monitoring and off-site backups (database plus media originals). 2 vCPU and 4 GB of RAM is comfortable, because the speed checks run headless Chromium. Anyone running it can hand this to a hosting partner as a simple ops contract, using the Operator role ([ADR 0007](decisions/0007-single-site-install.md), [16-operations.md](16-operations.md)).

## Several sites on one install

With multisite on ([16-operations.md](16-operations.md#multisite)), the same builder, worker and nginx serve more than one site. The builder host proxies `/s/<slug>/` to the builder as well as `/`. Each site publishes into its own `<data>/sites/<id>/current`, and a generated `sites.conf` (kept in step by the builder once `<data>/edge` exists, or from `npm run edge-config`; off with `SITEBUILDER_EDGE_SYNC=0`) gives each live hostname its own nginx server block and an empty 404 for unknown hosts. Cache tags are per site (`<site id>:<tag>`), so one site's purge never clears another's. A built-in address `<slug>.<root>` needs a proxied wildcard DNS record (for example `*.skewstone.com`) and, behind a Cloudflare Tunnel, a matching wildcard ingress rule. nginx also needs `variables_hash_bucket_size 128` and `variables_hash_max_size 4096` once edge sites exist (the shipped template has them). The step-by-step list is [how-to/multisite-go-live.md](how-to/multisite-go-live.md).

## Decided

- Purge by cache tag (available on all plans since April 2025).
- Docker Compose with an install script ([ADR 0007](decisions/0007-single-site-install.md)).
- Builder on the same server, separate container.
- Cloudflare Access in front of the builder is required in production.

## Open questions

- Redirects: nginx map only in v1. Mirror them as Cloudflare rules later if needed.
