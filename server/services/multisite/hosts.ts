// Multisite stage 1 (ADR 0025, ADR 0021 "Domains"): which site a request host belongs to, read from install.db.
//
// Fails closed: anything that is not a normal hostname, is not an active domain on an active site, is the built-in
// root itself, or is a reserved name under it resolves to nothing, and the caller answers an empty 404. Read-only and
// not wired to requests yet; the front door (stage 5) and the builder middleware (stage 2) call it later.
import type Database from 'better-sqlite3'
import { normaliseHostname } from './phase1'
import type { StorageRef } from './site-paths'

/** Names that can never be a site slug, so `<name>.<root>` never reaches a site. */
export const RESERVED_SITE_SLUGS: ReadonlySet<string> = new Set([
  'www', 'api', 'app', 'admin', 'builder', 'install', 'operator', 'demo', 'docs', 'help', 'status', 'mail', 'smtp',
  'cdn', 'static', 'assets', 'media', 'preview', 'agent', 'mcp', 'auth', 'login', 'sso', 'test', 's',
])

export function isReservedSiteSlug(slug: string): boolean {
  return RESERVED_SITE_SLUGS.has(slug.toLowerCase())
}

export interface HostMatch {
  siteId: string
  slug: string
  storageRef: StorageRef
  /** The normalised host that matched. */
  hostname: string
  /** `redirect` means the caller should send a 301 to `primaryHost`, keeping path and query. */
  role: 'primary' | 'redirect'
  /** The site's active primary hostname, or null when it has none. */
  primaryHost: string | null
}

interface Row {
  hostname: string
  role: 'primary' | 'redirect'
  site_id: string
  slug: string
  storage_ref: StorageRef
}

/** Resolve a raw `Host` header value to a site, or null. `rootDomain` is the built-in address root (skewstone.com). */
export function resolveHost(install: Database.Database, rawHost: string | null | undefined, opts: { rootDomain?: string | null } = {}): HostMatch | null {
  if (!rawHost) return null
  const host = normaliseHostname(rawHost)
  if (!host) return null
  const root = opts.rootDomain ? normaliseHostname(opts.rootDomain) : null
  if (root) {
    if (host === root) return null
    if (host.endsWith(`.${root}`)) {
      const label = host.slice(0, -(root.length + 1))
      if (label.includes('.') || isReservedSiteSlug(label)) return null
    }
  }
  const row = install
    .prepare(
      `SELECT d.hostname, d.role, s.id AS site_id, s.slug, s.storage_ref
         FROM domains d JOIN sites s ON s.id = d.site_id
        WHERE d.hostname = ? AND d.status = 'active' AND s.status = 'active'`,
    )
    .get(host) as Row | undefined
  if (!row) return null
  const primary = install
    .prepare(`SELECT hostname FROM domains WHERE site_id = ? AND role = 'primary' AND status = 'active' ORDER BY created_at LIMIT 1`)
    .get(row.site_id) as { hostname: string } | undefined
  return {
    siteId: row.site_id,
    slug: row.slug,
    storageRef: row.storage_ref,
    hostname: row.hostname,
    role: row.role,
    primaryHost: primary?.hostname ?? null,
  }
}
