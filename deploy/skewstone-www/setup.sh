#!/usr/bin/env bash
# One-off: create /srv/skewstone-www on CT 119. Backs up host config first. Never prints secrets.
set -euo pipefail
TS=$(date +%Y%m%d-%H%M%S)
B=/root/backup-pre-www-$TS; mkdir -p $B
cp -a /etc/nginx/sites-available $B/ ; cp -a /etc/nginx/sites-enabled $B/
tailscale serve status --json > $B/tailscale-serve.json 2>/dev/null || true
cp -a /srv/skewstone-internal/.env /srv/skewstone-internal/docker-compose.yml $B/
cp -a /srv/skewstone-internal/data/sitebuilder.db* $B/
chmod -R go-rwx $B
mkdir -p /srv/skewstone-www/{data,media,site,backups,deploy}
cd /srv/skewstone-www
cp /tmp/www/docker-compose.yml .
cp /srv/skewstone-internal/deploy/* deploy/
if [ ! -f .env ]; then
  umask 077
  { echo "# skewstone-www on CT 119: skewstone.com rebuild. Tailnet only. No Cloudflare."
    echo "SITEBUILDER_SECRET_KEY=$(openssl rand -base64 32)"
    echo "SITEBUILDER_ORIGIN=${WWW_ORIGIN:?set WWW_ORIGIN, the https address of the admin port on your tailnet}"
    echo "PUBLIC_HOST=site.skewstone-www"
    echo "BUILDER_HOST=builder.skewstone-www"
    echo "SITEBUILDER_ALLOW_NO_ACCESS=1"
    echo "SITEBUILDER_AGENT_GATEWAY=1"
    echo "SITEBUILDER_DEMO_MODE=0"
    echo "SITEBUILDER_DOCS_URL=https://docs.skewstone.com"
  } > .env
fi
chown -R 1000:1000 data media site
cp /tmp/www/host-nginx.conf /etc/nginx/sites-available/skewstone-www
ln -sfn /etc/nginx/sites-available/skewstone-www /etc/nginx/sites-enabled/skewstone-www
nginx -t && systemctl reload nginx
echo "backup at $B"
