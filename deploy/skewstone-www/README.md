# skewstone.com as its own Skewstone install

skewstone.com is built in Skewstone itself, on a second install beside the internal one (ADR 0024, until multisite
lands). The install is private (tailnet only); visitors get a static copy on the public edge.

| File | What it does |
| --- | --- |
| `docker-compose.yml` | Compose project `skewstone-www`: builder + nginx on `127.0.0.1:8090`, own DB, media and published files in `/srv/skewstone-www`. |
| `host-nginx.conf` | Host nginx: `127.0.0.1:9090` admin, `127.0.0.1:9091` site, published with `tailscale serve --https=8447` and `--https=8448`. |
| `setup.sh` | One-off: backs up host config, creates `/srv/skewstone-www` and its `.env` (fresh secret, mode 600). Needs `WWW_ORIGIN`. |
| `deploy.sh [ref]` | Build `skewstone-www:<sha>` from this repo, back up the DB, restart, health check. Requires `PVE` and `CT`. |
| `publish-marketing.sh` | Copy the published site and media renditions to `/srv/skewstone/marketing` on the public edge. Keeps `marketing.prev-<stamp>` and `/root/backup-marketing-<stamp>.tgz`. `--rollback` puts the newest `.prev` back. Requires `PVE`, `SRC_CT` and `DST_CT`. |

## Publishing a change to skewstone.com

1. Edit and publish in the www builder (by hand or over MCP). Check it on the tailnet site port.
2. Run `./publish-marketing.sh`.
3. HTML is cached at the edge for a day (`s-maxage=86400`). Purge the `www` cache tag in Cloudflare, or wait.

Media under `/media/` keep their names for life and are cached for a year. Search indexing follows the www site's
settings (robots.txt and the robots meta tag are part of the published files).
