#!/usr/bin/env bash
# Copy the published skewstone.com site from the skewstone-www install to the static marketing root
# on the public marketing host (/srv/skewstone/marketing). No Cloudflare or DNS change.
# The old tree is kept as marketing.prev-<stamp> and as a tarball in /root.
#   ./publish-marketing.sh              copy site/current + media renditions
#   ./publish-marketing.sh --rollback   put the newest marketing.prev-* back
#   ./publish-marketing.sh --compare    pack and copy as usual, but only diff against the live tree (no swap)
# Env: PVE (ssh host of the Proxmox node), SRC_CT and DST_CT (container ids) are required; there is no default.
# Optional: WWW_DIR (/srv/skewstone-www).
# Stage 7 (ADR 0025): skewstone.com is now the `skewstone` site of the internal install. Point the source at it with
#   SRC_SITE=/srv/skewstone-internal/data/sites/<site-id> (its current link, media/renditions and the install REVISION).
# Unset, the old skewstone-www install is the source, as before.
set -euo pipefail
: "${PVE:?Set PVE to the Proxmox SSH host}"
: "${SRC_CT:?Set SRC_CT to the source container id}"
: "${DST_CT:?Set DST_CT to the destination container id}"
WWW_DIR=${WWW_DIR:-/srv/skewstone-www}
if [ -n "${SRC_SITE:-}" ]; then SITE_DIR=$SRC_SITE; MEDIA_DIR=$SRC_SITE/media; REV_FILE=${SRC_REVISION:-/srv/skewstone-internal/REVISION}
else SITE_DIR=$WWW_DIR/site; MEDIA_DIR=$WWW_DIR/media; REV_FILE=$WWW_DIR/REVISION; fi
MODE=${1:-publish}
STAMP=$(date +%Y%m%d-%H%M%S)
if [ "${1:-}" = "--rollback" ]; then
  ssh "$PVE" "pct exec $DST_CT -- bash -s" <<'REMOTE'
set -euo pipefail
cd /srv/skewstone
P=$(ls -dt marketing.prev-* | head -1); [ -n "$P" ] || { echo "no marketing.prev-* to restore"; exit 1; }
mv marketing "marketing.rolled-back-$(date +%Y%m%d-%H%M%S)" && mv "$P" marketing && echo "restored $P"
REMOTE
  exit 0
fi
# 1. Pack the live release (symlink followed) and the media renditions on the source container.
ssh "$PVE" "pct exec $SRC_CT -- bash -s" <<REMOTE
set -euo pipefail
cd $SITE_DIR
REL=\$(readlink current); test -f "\$REL/index.html"
T=\$(mktemp -d); mkdir -p \$T/www/media
cp -a "\$REL/." \$T/www/
cp -a $MEDIA_DIR/renditions/. \$T/www/media/
# builder bookkeeping, not for visitors
rm -f \$T/www/bundle.json \$T/www/deps.json \$T/www/*.map
echo "\$REL \$(cat $REV_FILE 2>/dev/null)" > \$T/www/.release
tar -czf /tmp/marketing-$STAMP.tgz -C \$T/www . && rm -rf \$T
REMOTE
ssh "$PVE" "pct pull $SRC_CT /tmp/marketing-$STAMP.tgz /tmp/marketing-$STAMP.tgz && pct exec $SRC_CT -- rm /tmp/marketing-$STAMP.tgz && pct push $DST_CT /tmp/marketing-$STAMP.tgz /tmp/marketing-$STAMP.tgz && rm /tmp/marketing-$STAMP.tgz"
if [ "$MODE" = "--compare" ]; then
  ssh "$PVE" "pct exec $DST_CT -- bash -s" <<REMOTE
set -euo pipefail
cd /srv/skewstone
rm -rf marketing.cmp && mkdir marketing.cmp && tar -xzf /tmp/marketing-$STAMP.tgz -C marketing.cmp && rm /tmp/marketing-$STAMP.tgz
echo "live: \$(cat marketing/.release 2>/dev/null)  candidate: \$(cat marketing.cmp/.release)"
diff -rq -x .release marketing marketing.cmp && echo "IDENTICAL (apart from .release)" || echo "DIFFERENT (see above)"
rm -rf marketing.cmp
REMOTE
  exit 0
fi
# 2. Swap it in on the destination, keeping the old tree.
ssh "$PVE" "pct exec $DST_CT -- bash -s" <<REMOTE
set -euo pipefail
cd /srv/skewstone
tar -czf /root/backup-marketing-$STAMP.tgz marketing
rm -rf marketing.new && mkdir marketing.new && tar -xzf /tmp/marketing-$STAMP.tgz -C marketing.new && rm /tmp/marketing-$STAMP.tgz
chown -R root:root marketing.new && find marketing.new -type d -exec chmod 755 {} + && find marketing.new -type f -exec chmod 644 {} +
test -f marketing.new/index.html
mv marketing marketing.prev-$STAMP && mv marketing.new marketing
ls -dt marketing.prev-* | tail -n +4 | xargs -r rm -rf
echo "live: \$(cat marketing/.release); previous kept as marketing.prev-$STAMP and /root/backup-marketing-$STAMP.tgz"
REMOTE
