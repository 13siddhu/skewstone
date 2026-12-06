#!/usr/bin/env bash
# Seed and start the built app (.output) the way the Playwright suite expects.
# Usage: npm run build && scripts/e2e-server.sh [datadir]   (then: npm run test:e2e)
set -euo pipefail
DATA=${1:-.data/e2e}; PORT=${PORT:-3010}
mkdir -p "$DATA"; DATA=$(cd "$DATA" && pwd)
[ -f "$DATA/secret" ] || head -c 32 /dev/urandom | base64 > "$DATA/secret"
export NODE_ENV=production PORT HOST=127.0.0.1 \
  SITEBUILDER_DB_PATH="$DATA/sitebuilder.db" SITEBUILDER_MEDIA_DIR="$DATA/media" SITEBUILDER_MAIL_OUTBOX="$DATA/outbox" \
  SITEBUILDER_SITE_ROOT="$DATA/site" SITEBUILDER_ORIGIN="http://127.0.0.1:$PORT" SITEBUILDER_ALLOW_NO_ACCESS=1 \
  SITEBUILDER_INSECURE_COOKIES=1 SITEBUILDER_SECRET_KEY="$(cat "$DATA/secret")" SITEBUILDER_LOGIN_LIMIT=1000 \
  SEED_ADMIN_EMAIL=admin@example.org SEED_ADMIN_PASSWORD=sb-demo-pass-17 SEED_SAMPLE_PAGES=1 SITEBUILDER_AGENT_GATEWAY=1
node --import tsx scripts/seed.ts
exec node .output/server/index.mjs
