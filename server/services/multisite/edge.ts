// Multisite stage 5 (ADR 0025, ADR 0021 "Edge"): generate the nginx config for the sites in install.db.
//
// One server block per active site with live domains: server_name is the site's primary host, root and media point at
// that site's own directories, and its redirect, cache-tag and CSP maps come from its own release (http-level maps with
// a variable per site, so keys stay path-only and cannot collide). Redirect domains get a 301 to the primary, keeping
// path and query. An unknown or odd Host gets an empty 404 from a default server and never another site's files.
//
// Legacy sites (site #1) are left out by default: they keep the existing PUBLIC_HOST server block in
// deploy/nginx.conf.template until stage 8. Nothing here is wired into the shipped nginx config yet; an install opts in
// by including the generated file. Pure: the caller writes the text (writeEdgeConfig does it atomically).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { isSafeSiteId } from './site-paths'

export interface EdgeOptions {
  /** Where v2 sites live inside the nginx container, read only. */
  sitesRoot: string
  /** Include legacy sites too (their paths are the legacy mounts). Off by default; see the header comment. */
  includeLegacy?: boolean
  legacy?: { siteRoot: string; mediaDir: string }
  /** Listen directive, for tests that run nginx -t off port 80. */
  listen?: string
}

interface SiteRow { id: string; slug: string; storage_ref: 'legacy' | 'v2' }
interface DomainRow { hostname: string; role: 'primary' | 'redirect' }

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

// HSTS (the map is in deploy/nginx.conf.template) and a deny-by-default Permissions-Policy. Locations that set their own
// add_header drop the server-level ones, so these go in every location as well.
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), display-capture=(), idle-detection=(), xr-spatial-tracking=()'
const SECURITY_HEADERS = [
  'add_header Strict-Transport-Security $strict_transport_security always;',
  `add_header Permissions-Policy "${PERMISSIONS_POLICY}" always;`,
]

function varName(siteId: string): string {
  return siteId.toLowerCase().replace(/[^a-z0-9]/g, '_')
}

function siteBlock(site: SiteRow, primary: string, redirects: string[], paths: { root: string; media: string }, listen: string): string {
  const v = varName(site.id)
  const current = `${paths.root}/current`
  const maps = [
    `map $uri $redirect_to_${v} {\n  include ${current}/redirects.map;\n}`,
    `map $uri $redirect_status_${v} {\n  include ${current}/redirect-status.map;\n  default 0;\n}`,
    `map $uri $cache_tags_${v} {\n  include ${current}/cache-tags.map;\n  default "${site.id}:shell";\n}`,
    `map $uri $content_csp_${v} {\n  include ${current}/csp.map;\n  default "default-src 'self'; frame-ancestors 'none';";\n}`,
  ].join('\n\n')
  const headers = [
    `add_header Cache-Tag $cache_tags_${v} always;`,
    `add_header Content-Security-Policy $content_csp_${v} always;`,
    'add_header X-Frame-Options "DENY" always;',
    'add_header Cache-Control $edge_cache_control always;',
    'add_header X-Content-Type-Options "nosniff" always;',
    'add_header Referrer-Policy "strict-origin-when-cross-origin" always;',
    ...SECURITY_HEADERS,
  ]
  const indent = (lines: string[], n: number) => lines.map((l) => ' '.repeat(n) + l).join('\n')
  const server = `server {
  listen ${listen};
  server_name ${primary};
  root ${current};
  gzip on;
  gzip_types text/css application/javascript application/json image/svg+xml;
  charset utf-8;
  absolute_redirect off;

  if ($redirect_status_${v} = 302) {
    return 302 $redirect_to_${v};
  }
  if ($redirect_status_${v} = 301) {
    return 301 $redirect_to_${v};
  }

${indent(headers, 2)}

  location / {
    # A page publishes as /about/index.html and links as /about. Rewrite a slash-less page path to its directory form
    # internally (no 301), so the index module hands the header maps above <dir>/index.html. Never put "$uri/index.html"
    # in try_files: for "/" and "/about/" it builds "//index.html", the maps miss, and the page gets the default CSP.
    rewrite ^(/[^.]*[^/])$ $1/ last;
    try_files $uri $uri/ $uri/index.html =404;
  }

  location ~* ^/media/(.+\\.svg)$ {
    alias ${paths.media}/renditions/$1;
    default_type image/svg+xml;
    types { }
    add_header Cache-Tag $cache_tags_${v} always;
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    add_header X-Content-Type-Options "nosniff" always;
    ${SECURITY_HEADERS.join('\n    ')}
    add_header Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; sandbox" always;
  }

  location ~* ^/media/(.+\\.(?:pdf|docx|xlsx|pptx|odt|csv|txt))$ {
    alias ${paths.media}/renditions/$1;
    default_type application/octet-stream;
    types {
      application/pdf pdf;
      application/vnd.openxmlformats-officedocument.wordprocessingml.document docx;
      application/vnd.openxmlformats-officedocument.spreadsheetml.sheet xlsx;
      application/vnd.openxmlformats-officedocument.presentationml.presentation pptx;
      application/vnd.oasis.opendocument.text odt;
      text/csv csv;
      text/plain txt;
    }
    add_header Cache-Tag $cache_tags_${v} always;
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    add_header X-Content-Type-Options "nosniff" always;
    ${SECURITY_HEADERS.join('\n    ')}
    add_header Content-Disposition "attachment" always;
  }

  location /media/ {
    alias ${paths.media}/renditions/;
    add_header Cache-Tag $cache_tags_${v} always;
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    add_header X-Content-Type-Options "nosniff" always;
    ${SECURITY_HEADERS.join('\n    ')}
  }
}`
  const redirect = redirects.length
    ? `\n\n# Other domains of ${site.slug}: 301 to the primary, keeping path and query.
server {
  listen ${listen};
  server_name ${redirects.join(' ')};
  return 301 https://${primary}$request_uri;
}`
    : ''
  return `# Site ${site.slug} (${site.id})\n${maps}\n\n${server}${redirect}`
}

/** The generated sites.conf text. Deterministic: same install.db rows, same text. */
export function renderSitesConf(install: Database.Database, opts: EdgeOptions): string {
  const listen = opts.listen ?? '80'
  const sites = install
    .prepare(`SELECT id, slug, storage_ref FROM sites WHERE status = 'active' ORDER BY id`)
    .all() as SiteRow[]
  const blocks: string[] = []
  for (const site of sites) {
    if (site.storage_ref === 'legacy' && !opts.includeLegacy) continue
    if (site.storage_ref === 'v2' && !isSafeSiteId(site.id)) continue
    const domains = install
      .prepare(`SELECT hostname, role FROM domains WHERE site_id = ? AND status = 'active' ORDER BY role, hostname`)
      .all(site.id) as DomainRow[]
    const valid = domains.filter((d) => HOST.test(d.hostname))
    const primary = valid.find((d) => d.role === 'primary')?.hostname
    if (!primary) continue
    const redirects = valid.filter((d) => d.role === 'redirect').map((d) => d.hostname)
    const paths = site.storage_ref === 'legacy'
      ? { root: opts.legacy?.siteRoot ?? '/var/lib/sitebuilder/site', media: opts.legacy?.mediaDir ?? '/var/lib/sitebuilder/media' }
      : { root: join(opts.sitesRoot, site.id), media: join(opts.sitesRoot, site.id, 'media') }
    blocks.push(siteBlock(site, primary, redirects, paths, listen))
  }
  const fallback = `# Unknown or unverified host: an empty 404, never another site's files.
server {
  listen ${listen === '80' ? '80 default_server' : `${listen} default_server`};
  server_name _;
  return 404;
}`
  return `# Generated from install.db by server/services/multisite/edge.ts. Do not edit; it is rewritten.\n\n${[...blocks, fallback].join('\n\n')}\n`
}

/** Write sites.conf into `dir` if it changed (temp file then rename). Returns true when it wrote. */
export function writeEdgeConfig(install: Database.Database, dir: string, opts: EdgeOptions): boolean {
  const path = join(dir, 'sites.conf')
  const text = renderSitesConf(install, opts)
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return false
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
  return true
}
