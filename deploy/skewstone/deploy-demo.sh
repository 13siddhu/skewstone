#!/usr/bin/env bash
# Deploy a tagged release to the public demo (demo.skewstone.com, riverside.skewstone.com, demo-admin). Tag-only: the
# demo moves for big releases, not for every merge. Run from a checkout that has the tag; the demo host needs Docker,
# nginx and the demo compose project in /srv/skewstone (see README.md).
#
#   PVE=<proxmox-host> DEMO_CT=<container-id> deploy/skewstone/deploy-demo.sh v0.2.0
#   DEMO_HOST_CMD='ssh <proxmox-host> pct exec <container-id> --' deploy/skewstone/deploy-demo.sh v0.2.0
#   DEMO_HOST_CMD='ssh <proxmox-host> pct exec <container-id> --' deploy/skewstone/deploy-demo.sh --rollback <stamp>
#
# DEMO_HOST_CMD is a command prefix that runs a command on the demo host and passes stdin through.
# If DEMO_HOST_CMD is unset, both PVE and DEMO_CT must be set (there is no default).
# Steps: back up (image tag, golden, nginx files, compose), build the image from the tag on the host, build the golden
# snapshot in that image with the signed plugin repository, check nginx, then swap golden + image, move old sandboxes
# aside, restart the builder and reload nginx. Rollback puts the backed-up image, golden and nginx files back.
set -euo pipefail

if [ -z "${DEMO_HOST_CMD:-}" ]; then
  : "${PVE:?Set PVE to the Proxmox SSH host, or set DEMO_HOST_CMD}"
  : "${DEMO_CT:?Set DEMO_CT to the demo container id, or set DEMO_HOST_CMD}"
  DEMO_HOST_CMD="ssh $PVE pct exec $DEMO_CT --"
fi
DEMO_ROOT=${DEMO_ROOT:-/var/lib/skewstone/demo}
SRV=${DEMO_SRV:-/srv/skewstone}
PLUGIN_REPO=${DEMO_PLUGIN_REPO:-/srv/skewstone/plugins}

on_host() { $DEMO_HOST_CMD bash -s -- "$@"; }

if [ "${1:-}" = "--rollback" ]; then
  STAMP=${2:?Usage: deploy-demo.sh --rollback <stamp>}
  [[ $STAMP =~ ^[0-9]{8}-[0-9]{6}$ ]] || { echo "Not a deploy stamp: $STAMP" >&2; exit 2; }
  on_host "$STAMP" "$DEMO_ROOT" "$SRV" <<'REMOTE'
set -euo pipefail
STAMP=$1; ROOT=$2; SRV=$3; BK=$(ls -d /root/backup-demo-*-"$STAMP")
docker image inspect "sitebuilder:rollback-$STAMP" >/dev/null
docker compose -f "$SRV/docker-compose.yml" --project-directory "$SRV" stop builder
if [ -d "$ROOT/golden.prev-$STAMP" ]; then
  mv "$ROOT/golden" "$ROOT/golden.failed-$STAMP"
  mv "$ROOT/golden.prev-$STAMP" "$ROOT/golden"
fi
cp "$BK/skewstone.conf" /etc/nginx/conf.d/skewstone.conf
for f in skewstone-demo-site.map skewstone-demo-media.map; do
  if [ -f "$BK/$f" ]; then cp "$BK/$f" "/etc/nginx/$f"; else rm -f "/etc/nginx/$f"; fi
done
nginx -t
docker tag "sitebuilder:rollback-$STAMP" sitebuilder:local
docker compose -f "$SRV/docker-compose.yml" --project-directory "$SRV" up -d builder
nginx -s reload
echo "rolled back to the state before $STAMP"
REMOTE
  exit 0
fi

TAG=${1:?Usage: deploy-demo.sh <vX.Y.Z> | --rollback <stamp>}
[[ $TAG =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Only release tags (vX.Y.Z) go to the demo, not $TAG." >&2; exit 2; }
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || { echo "No tag $TAG in this checkout." >&2; exit 2; }
[ "$(git cat-file -t "refs/tags/$TAG")" = tag ] || { echo "$TAG is not an annotated release tag." >&2; exit 2; }
git ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null || { echo "$TAG is not on origin; push the tag first." >&2; exit 2; }
SHA=$(git rev-list -n1 "$TAG")
STAMP=$(date -u +%Y%m%d-%H%M%S)
echo "deploying $TAG ($SHA) to the demo, stamp $STAMP"

# Upload the source. No shell redirection here: through ssh it would run on the wrong host.
git archive --format=tar.gz "$TAG" | $DEMO_HOST_CMD tee "/root/src-$TAG.tgz" >/dev/null

on_host "$TAG" "$SHA" "$STAMP" "$DEMO_ROOT" "$SRV" "$PLUGIN_REPO" <<'REMOTE'
set -euo pipefail
TAG=$1; SHA=$2; STAMP=$3; ROOT=$4; SRV=$5; REPO=$6
COMPOSE=(docker compose -f "$SRV/docker-compose.yml" --project-directory "$SRV")
BK=/root/backup-demo-pre-$TAG-$STAMP
mkdir -p "$BK"; chmod 700 "$BK"

# 1. Backups: image, golden, nginx, compose.
docker tag sitebuilder:local "sitebuilder:rollback-$STAMP"
docker image inspect sitebuilder:local --format '{{.Id}}' > "$BK/image-id.txt"
cp /etc/nginx/conf.d/skewstone.conf "$BK/skewstone.conf"
for f in skewstone-demo-site.map skewstone-demo-media.map; do if [ -f "/etc/nginx/$f" ]; then cp "/etc/nginx/$f" "$BK/$f"; fi; done
cp "$SRV/docker-compose.yml" "$BK/docker-compose.yml"
tar -C "$ROOT" -cf "$BK/golden.tar" golden
echo "$TAG $SHA" > "$BK/REVISION"

# 2. Image from the tag.
SRC=/root/src-$TAG
rm -rf "$SRC"; mkdir -p "$SRC"; tar -xzf "/root/src-$TAG.tgz" -C "$SRC"
docker build -f "$SRC/deploy/Dockerfile" -t "sitebuilder:$TAG" "$SRC" > "/root/skewstone-build-$TAG.log" 2>&1

# 3. Golden snapshot, built in the new image with the signed plugin packages.
STAGE=$ROOT/golden.stage-$STAMP
mkdir -p "$STAGE"; chown 1000:1000 "$STAGE"
docker run --rm -u node -e SITEBUILDER_DEMO_ROOT=/stage -e SITEBUILDER_PLUGIN_REPO_DIR=/plugins \
  -v "$STAGE:/stage" -v "$REPO:/plugins:ro" "sitebuilder:$TAG" npm run demo:golden > "/root/golden-build-$TAG.log" 2>&1
for f in checksum.txt sitebuilder.db install.db nginx-site.map nginx-media.map; do
  [ -f "$STAGE/golden/$f" ] || { echo "golden is missing $f; nothing was swapped" >&2; exit 1; }
done

# 4. nginx: new config and host maps, checked before anything is swapped.
cp "$SRC/deploy/skewstone/nginx.conf" /etc/nginx/conf.d/skewstone.conf
cp "$STAGE/golden/nginx-site.map" /etc/nginx/skewstone-demo-site.map
cp "$STAGE/golden/nginx-media.map" /etc/nginx/skewstone-demo-media.map
if ! nginx -t 2>"$BK/nginx-t.log"; then
  cp "$BK/skewstone.conf" /etc/nginx/conf.d/skewstone.conf
  cat "$BK/nginx-t.log" >&2; echo "nginx check failed; config restored, nothing was swapped" >&2; exit 1
fi

# 5. Swap.
"${COMPOSE[@]}" stop builder
mv "$ROOT/golden" "$ROOT/golden.prev-$STAMP"
mv "$STAGE/golden" "$ROOT/golden"; rmdir "$STAGE"
mv "$ROOT/sandboxes" "$ROOT/sandboxes.prev-$STAMP"; mkdir "$ROOT/sandboxes"; chown 1000:1000 "$ROOT/sandboxes"
docker tag "sitebuilder:$TAG" sitebuilder:local
"${COMPOSE[@]}" up -d builder
state=starting
for _ in $(seq 1 45); do
  state=$(docker inspect -f '{{.State.Health.Status}}' "$("${COMPOSE[@]}" ps -q builder)" 2>/dev/null || true)
  [ "$state" = healthy ] && break; sleep 2
done
[ "$state" = healthy ] || { echo "builder is not healthy ($state); roll back with --rollback $STAMP" >&2; exit 1; }
nginx -s reload
echo "$TAG $SHA $STAMP" > "$ROOT/../demo-release.txt"
echo "deployed $TAG; rollback: deploy-demo.sh --rollback $STAMP (backup $BK)"
REMOTE
