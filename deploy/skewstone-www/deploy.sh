#!/usr/bin/env bash
# Deploy unkn0wn1/skewstone (origin/main or a ref) to the skewstone-www install (the skewstone.com rebuild).
# Tailnet only (tailscale serve: admin :8447, site :8448). Never touches the demo or showcase hosts,
# the skewstone-internal project, Cloudflare or DNS. Backs up the DB before every deploy.
#   ./deploy.sh [ref]     default origin/main
#   Env: PVE (ssh host of the Proxmox node) and CT (container id) are required; there is no default.
set -euo pipefail
: "${PVE:?Set PVE to the Proxmox SSH host}"
: "${CT:?Set CT to the destination container id}"
REPO=${REPO:-$(git -C "$(dirname "$0")" rev-parse --show-toplevel)}
REF=${1:-origin/main}
git -C "$REPO" fetch -q origin
SHA=$(git -C "$REPO" rev-parse --short=7 "$REF")
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
git -C "$REPO" archive --format=tar.gz -o "$T/src.tgz" "$SHA"
scp -q "$T/src.tgz" "$PVE":/tmp/skewwww-$SHA.tgz
ssh "$PVE" "pct push $CT /tmp/skewwww-$SHA.tgz /tmp/www-src.tgz && rm /tmp/skewwww-$SHA.tgz"
ssh "$PVE" "pct exec $CT -- bash -s" <<REMOTE
set -euo pipefail
S=/opt/skewstone-www/src-$SHA
rm -rf \$S && mkdir -p \$S && tar -xzf /tmp/www-src.tgz -C \$S && rm /tmp/www-src.tgz
echo $SHA > \$S/REVISION
cd \$S && docker build -q -f deploy/Dockerfile -t skewstone-www:$SHA . >/dev/null
mkdir -p /srv/skewstone-www/deploy
cp deploy/nginx.conf.template deploy/cloudflare-real-ip.conf deploy/nginx-entrypoint.sh /srv/skewstone-www/deploy/
cd /srv/skewstone-www
PREV=\$(cat REVISION 2>/dev/null || echo none); echo "\$PREV" > REVISION.prev; echo $SHA > REVISION
if [ -f data/sitebuilder.db ]; then mkdir -p backups/pre-$SHA-\$(date +%Y%m%d-%H%M%S) && cp -a data/sitebuilder.db* backups/pre-$SHA-*/ 2>/dev/null || true; fi
SKEWSTONE_IMAGE=skewstone-www:$SHA docker compose up -d --remove-orphans
SKEWSTONE_IMAGE=skewstone-www:$SHA docker compose up -d --force-recreate --no-deps nginx
for i in \$(seq 1 40); do docker compose exec -T builder node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null && break; sleep 3; done
docker compose ps --format '{{.Name}} {{.Image}} {{.Status}}'
ls -dt /opt/skewstone-www/src-* | tail -n +3 | xargs -r rm -rf
docker images --format '{{.Repository}}:{{.Tag}}' | grep '^skewstone-www:' | grep -v ":$SHA\$" | grep -v ":\$PREV\$" | xargs -r docker rmi -f >/dev/null 2>&1 || true
REMOTE
echo "deployed $SHA to CT $CT (skewstone-www)"
