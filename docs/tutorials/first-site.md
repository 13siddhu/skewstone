# Tutorial: install Skewstone and publish a first page

**Type:** tutorial. **Time:** about 45 minutes. **You need:** a small Linux server with Docker and Docker Compose,
a domain on Cloudflare, and this repository checked out on the server.

## 1. Prepare the install directory

```bash
deploy/install.sh --dir /srv/sitebuilder
```

This creates the data, media and site folders and writes `/srv/sitebuilder/.env` with a new secret key (keep a
copy of the key somewhere safe; it is not in backups). Fill in the builder origin, the public and builder
hostnames, and the Cloudflare Access audience in `.env`. Details: [16-operations.md, Install](../16-operations.md#install).

## 2. Build and start

Run the `docker compose` command the install script printed. It builds the image from your checkout
(`deploy/Dockerfile`) and starts two containers: `builder` and `nginx`. `GET /api/v1/health` on the builder host
should answer.

## 3. Make the first admin

```bash
docker compose exec -e SEED_ADMIN_EMAIL=you@example.org builder npx tsx scripts/seed.ts
```

It creates the site, the starter page types, header and footer, and a draft Home page. If you do not pass
`SEED_ADMIN_PASSWORD`, a random password is printed once; change it after signing in. `SEED_SAMPLE_PAGES=1` also
adds an example page with a sample donation form (off by default).

## 4. Put Cloudflare in front

Point `example.org` and `builder.example.org` at the server (a tunnel or proxied DNS). Put Cloudflare Access in
front of the builder host ([ADR 0007](../decisions/0007-single-site-install.md)). The public site is static files
from nginx; Cloudflare caches them ([08-hosting.md](../08-hosting.md)).

## 5. Run the setup wizard and publish

Sign in at `https://builder.example.org/login`. The wizard asks for the site name, logo, colours and fonts
([06-setup-wizard.md](../06-setup-wizard.md)). Open the draft Home page, change the words, press **Publish**.

## Next

- Build pages from a chat: [first-page-with-mcp.md](first-page-with-mcp.md).
- Deploys, backups and rollback: [how-to/deploy-and-rollback.md](../how-to/deploy-and-rollback.md).
