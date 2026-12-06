#!/usr/bin/env bash
# Self-host Skewstone on one server with Docker: builder, nginx and Caddy (automatic HTTPS). No Node on the host and
# no Cloudflare needed. Guide: docs-site/guide/vps.md
# Usage, from the repo: sudo ./deploy/quickstart.sh --site example.org --builder builder.example.org --email you@example.org
#   [--dir /srv/skewstone]  install folder (data, media, site, backups, .env)
#   [--no-up]               prepare the folder and .env only
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR=/srv/skewstone SITE="" BUILDER="" EMAIL="" UP=1
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --site) SITE="$2"; shift 2 ;;
    --builder) BUILDER="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --no-up) UP=0; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
if [ -z "$SITE" ] || [ -z "$BUILDER" ] || [ -z "$EMAIL" ]; then
  echo "Usage: sudo $0 --site example.org --builder builder.example.org --email you@example.org [--dir /srv/skewstone]" >&2
  exit 2
fi
command -v docker >/dev/null || { echo "Install Docker first: https://docs.docker.com/engine/install/" >&2; exit 1; }

mkdir -p "$DIR"/data "$DIR"/media/originals "$DIR"/media/renditions "$DIR"/site/releases/.bootstrap "$DIR"/backups
# nginx mounts the site folder read-only, so the empty first release must exist before it starts.
for f in redirects.map redirect-status.map cache-tags.map csp.map; do touch "$DIR/site/releases/.bootstrap/$f"; done
[ -e "$DIR/site/current" ] || ln -s releases/.bootstrap "$DIR/site/current"
# The builder runs as uid 1000 (node).
chown -R 1000:1000 "$DIR"/data "$DIR"/media "$DIR"/site "$DIR"/backups
chmod 700 "$DIR"/backups

ENV="$DIR/.env"
if [ ! -f "$ENV" ]; then
  umask 077
  cat > "$ENV" <<CONF
# Written by deploy/quickstart.sh. Back up SITEBUILDER_SECRET_KEY somewhere other than this server.
SITEBUILDER_SECRET_KEY=$(head -c 32 /dev/urandom | base64)
SITEBUILDER_ORIGIN=https://$BUILDER
PUBLIC_HOST=$SITE
BUILDER_HOST=$BUILDER
SITEBUILDER_DATA_DIR=$DIR/data
SITEBUILDER_MEDIA_HOST_DIR=$DIR/media
SITEBUILDER_SITE_DIR=$DIR/site
SITEBUILDER_BACKUP_HOST_DIR=$DIR/backups
SITEBUILDER_ENV_FILE=$ENV
# Caddy owns ports 80 and 443; nginx listens on loopback only.
SITEBUILDER_HTTP_PORT=127.0.0.1:8080
SITEBUILDER_REAL_IP_CONF=./proxy-real-ip.conf
SEED_ADMIN_EMAIL=$EMAIL
# Optional: Cloudflare Access in front of the builder (recommended if you use Cloudflare).
# SITEBUILDER_ACCESS_TEAM_DOMAIN=
# SITEBUILDER_ACCESS_AUD=
CONF
  echo "Wrote $ENV"
else
  echo "Keeping the existing $ENV"
fi
[ "$UP" = 1 ] || exit 0

COMPOSE=(docker compose --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" --profile https)
"${COMPOSE[@]}" up -d --build
echo "Waiting for the builder..."
for _ in $(seq 1 90); do
  "${COMPOSE[@]}" exec -T builder node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && break
  sleep 2
done
# First admin. Prints a one-off password the first time; does nothing once someone exists.
"${COMPOSE[@]}" exec -T builder node --import tsx scripts/seed.ts
echo
echo "Done. Sign in at https://$BUILDER and turn on two-factor sign-in under Settings › Security."
echo "Your public site will be at https://$SITE after the first publish."
