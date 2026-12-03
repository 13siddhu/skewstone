#!/usr/bin/env bash
# Copy the published skewstone.com site from the skewstone-www install (CT 119) to the static marketing root on
# CT 117 (/srv/skewstone/marketing), which nginx :8081 serves to the existing Cloudflare tunnel. No Cloudflare or DNS
# change. The old tree is kept as marketing.prev-<stamp> and as a tarball in /root.
#   ./publish-marketing.sh              copy site/current + media renditions
#   ./publish-marketing.sh --rollback   put the newest marketing.prev-* back
# Env: PVE (ssh host of the Proxmox node, default pve-gra), SRC_CT (119), DST_CT (117), WWW_DIR (/srv/skewstone-www).
set -euo pipefail
PVE=${PVE:-pve-gra}; SRC_CT=${SRC_CT:-119}; DST_CT=${DST_CT:-117}; WWW_DIR=${WWW_DIR:-/srv/skewstone-www}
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
cd $WWW_DIR
REL=\$(readlink site/current); test -f "site/\$REL/index.html"
T=\$(mktemp -d); mkdir -p \$T/www/media
cp -a "site/\$REL/." \$T/www/
cp -a media/renditions/. \$T/www/media/
# builder bookkeeping, not for visitors
rm -f \$T/www/bundle.json \$T/www/deps.json \$T/www/*.map
echo "\$REL \$(cat REVISION 2>/dev/null)" > \$T/www/.release
tar -czf /tmp/marketing-$STAMP.tgz -C \$T/www . && rm -rf \$T
REMOTE
ssh "$PVE" "pct pull $SRC_CT /tmp/marketing-$STAMP.tgz /tmp/marketing-$STAMP.tgz && pct exec $SRC_CT -- rm /tmp/marketing-$STAMP.tgz && pct push $DST_CT /tmp/marketing-$STAMP.tgz /tmp/marketing-$STAMP.tgz && rm /tmp/marketing-$STAMP.tgz"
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
