---
title: Deploy on a $6 VPS in 10 minutes
---

# Deploy on a $6 VPS in 10 minutes

This puts Skewstone on one small server with automatic HTTPS. You need no Cloudflare account and no Node on the server: Docker runs the builder, nginx (the published site) and [Caddy](https://caddyserver.com) (certificates).

## What you need

- A VPS with 1 vCPU, 1–2 GB RAM and Debian 12/13 or Ubuntu 24.04 (Hetzner, DigitalOcean, Vultr and others all have one for about $6 a month).
- A domain, with two names pointing at the server's IP address (A records, and AAAA if it has IPv6):
  - the public site, for example `example.org`
  - the builder, for example `builder.example.org`
- Ports 80 and 443 open.

## 1. Install Docker and get the code (3 minutes)

```bash
ssh root@your-server
curl -fsSL https://get.docker.com | sh
git clone https://github.com/unkn0wn1/skewstone.git /opt/skewstone-src
cd /opt/skewstone-src
git checkout "$(git describe --tags --abbrev=0)"   # the latest release
```

## 2. Run the quickstart (5 minutes, mostly the first build)

```bash
sudo ./deploy/quickstart.sh --site example.org --builder builder.example.org --email you@example.org
```

It creates `/srv/skewstone` (database, media, published files, backups and `.env`), builds the image, starts the three containers and creates the first admin. **Copy the password it prints**; it is shown once. Caddy fetches the certificates the first time each name is visited.

Back up `SITEBUILDER_SECRET_KEY` from `/srv/skewstone/.env` somewhere other than this server. Without it, stored secrets (AI key, mail tokens) have to be entered again.

## 3. Sign in and secure your account (2 minutes)

1. Open `https://builder.example.org` and sign in with your email and the printed password.
2. Change the password, then turn on **two-factor sign-in** on Your account (the menu under your name) with any authenticator app. Save the recovery codes.
3. Build a page and press Publish. It appears at `https://example.org`.

## Good to know

- **Cloudflare is optional.** You can still put Cloudflare in front later (cache, purge on publish, Access on the builder). Set the Access values in `.env` and restart; see the hosting page.
- **Backups** go to `/srv/skewstone/backups` (Settings › Backups). Copying them off the server is up to you.
- **Upgrades:** take a backup, then `git fetch --tags && git checkout <new tag>` and run the quickstart again. It keeps your `.env` and data and rebuilds the image.
- **Logs:** `docker compose --env-file /srv/skewstone/.env -f deploy/docker-compose.yml --profile https logs -f builder`.
- **Locked out of two-factor?** `docker compose ... exec builder npm run reset-2fa -- you@example.org`.
- **Email** (invites, password resets) needs Google Workspace connected in Settings, or invite links can be copied by hand.
