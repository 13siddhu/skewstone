// Multisite stage 5 (ADR 0025, ADR 0021 "Domain lifecycle"): a site's hostnames in install.db, manual mode.
//
// pending -> active (an operator confirms the DNS by hand; Cloudflare for SaaS verification is stage 8) or failed.
// `removed` is terminal. Only active domains get traffic and appear in the generated edge config. The database holds
// the rule that one hostname is active on at most one site (domains_active_hostname). The built-in address is
// <slug>.<root>; reserved names and the root itself can never be claimed.
import { randomBytes } from 'node:crypto'
import type Database from 'better-sqlite3'
import { newId } from '../../../shared/ids'
import { AppError } from '../errors'
import { isReservedSiteSlug } from './hosts'
import { normaliseHostname } from './phase1'

export type DomainStatus = 'pending' | 'verifying' | 'active' | 'failed' | 'removed'

export interface DomainRow {
  id: string
  site_id: string
  hostname: string
  kind: 'builtin' | 'custom'
  role: 'primary' | 'redirect'
  status: DomainStatus
  verification: string | null
  created_at: string
  verified_at: string | null
}

interface Opts { rootDomain?: string | null; now?: () => Date }

function iso(opts: Opts): string {
  return (opts.now ?? (() => new Date()))().toISOString()
}

function requireSite(install: Database.Database, siteId: string): { slug: string; status: string } {
  const site = install.prepare('SELECT slug, status FROM sites WHERE id = ?').get(siteId) as { slug: string; status: string } | undefined
  if (!site || site.status === 'deleted') throw new AppError('not_found', 'That site was not found.')
  return site
}

function requireDomain(install: Database.Database, siteId: string, domainId: string): DomainRow {
  const row = install.prepare('SELECT * FROM domains WHERE id = ? AND site_id = ?').get(domainId, siteId) as DomainRow | undefined
  if (!row) throw new AppError('not_found', 'That domain was not found.')
  return row
}

function activeElsewhere(install: Database.Database, hostname: string, exceptId?: string): boolean {
  return !!install.prepare("SELECT 1 FROM domains WHERE hostname = ? AND status = 'active' AND id <> ?").get(hostname, exceptId ?? '')
}

export function listDomains(install: Database.Database, siteId: string): DomainRow[] {
  return install.prepare("SELECT * FROM domains WHERE site_id = ? AND status <> 'removed' ORDER BY created_at, id").all(siteId) as DomainRow[]
}

/** Add a custom hostname as `pending`, with a token the operator can check in DNS. */
export function addCustomDomain(install: Database.Database, siteId: string, rawHost: string, opts: Opts = {}): DomainRow {
  requireSite(install, siteId)
  const hostname = normaliseHostname(rawHost)
  if (!hostname) throw new AppError('validation_failed', 'That is not a hostname.', [{ path: 'hostname', message: 'Use a name like www.example.org.' }])
  const root = opts.rootDomain ? normaliseHostname(opts.rootDomain) : null
  if (root && (hostname === root || hostname.endsWith(`.${root}`))) {
    throw new AppError('validation_failed', 'Addresses under the built-in domain are given out by the install, not added by hand.', [{ path: 'hostname', message: 'Reserved.' }])
  }
  if (activeElsewhere(install, hostname)) throw new AppError('conflict', 'That hostname is already in use.')
  const existing = install.prepare("SELECT id FROM domains WHERE site_id = ? AND hostname = ? AND status <> 'removed'").get(siteId, hostname)
  if (existing) throw new AppError('conflict', 'This site already has that hostname.')
  const hasPrimary = !!install.prepare("SELECT 1 FROM domains WHERE site_id = ? AND role = 'primary' AND status = 'active' AND kind = 'custom'").get(siteId)
  const id = newId('domain')
  const token = randomBytes(16).toString('hex')
  install
    .prepare(`INSERT INTO domains (id, site_id, hostname, kind, role, status, verification, created_at) VALUES (?, ?, ?, 'custom', ?, 'pending', ?, ?)`)
    .run(id, siteId, hostname, hasPrimary ? 'redirect' : 'primary', JSON.stringify({ method: 'manual', token }), iso(opts))
  return requireDomain(install, siteId, id)
}

/**
 * Manual mode: an operator confirms the DNS points at the edge, and the domain goes live. Fails if another site holds
 * the hostname (the database refuses a second active claim as well). A new custom primary demotes the built-in one.
 */
export function confirmDomain(install: Database.Database, siteId: string, domainId: string, opts: Opts = {}): DomainRow {
  const row = requireDomain(install, siteId, domainId)
  if (row.status === 'removed') throw new AppError('invalid_state', 'That domain was removed. Add it again.')
  if (row.status === 'active') return row
  if (activeElsewhere(install, row.hostname, row.id)) throw new AppError('conflict', 'That hostname is already in use by another site.')
  install.transaction(() => {
    install.prepare("UPDATE domains SET status = 'active', verified_at = ? WHERE id = ?").run(iso(opts), row.id)
    if (row.role === 'primary') {
      install.prepare("UPDATE domains SET role = 'redirect' WHERE site_id = ? AND id <> ? AND role = 'primary' AND status = 'active'").run(siteId, row.id)
      install.prepare('UPDATE sites SET primary_host = ? WHERE id = ?').run(row.hostname, siteId)
    }
  })()
  return requireDomain(install, siteId, row.id)
}

export function failDomain(install: Database.Database, siteId: string, domainId: string, reason: string): DomainRow {
  const row = requireDomain(install, siteId, domainId)
  if (row.status === 'removed' || row.status === 'active') throw new AppError('invalid_state', 'Only a domain that is not live yet can fail.')
  const v = { ...(row.verification ? JSON.parse(row.verification) : {}), reason: reason.slice(0, 300) }
  install.prepare("UPDATE domains SET status = 'failed', verification = ? WHERE id = ?").run(JSON.stringify(v), row.id)
  return requireDomain(install, siteId, row.id)
}

/** Make an active domain the primary; the old primary becomes a redirect to it. */
export function setPrimaryDomain(install: Database.Database, siteId: string, domainId: string): DomainRow {
  const row = requireDomain(install, siteId, domainId)
  if (row.status !== 'active') throw new AppError('invalid_state', 'Only a live domain can be the primary.')
  install.transaction(() => {
    install.prepare("UPDATE domains SET role = 'redirect' WHERE site_id = ? AND role = 'primary' AND id <> ?").run(siteId, row.id)
    install.prepare("UPDATE domains SET role = 'primary' WHERE id = ?").run(row.id)
    install.prepare('UPDATE sites SET primary_host = ? WHERE id = ?').run(row.hostname, siteId)
  })()
  return requireDomain(install, siteId, row.id)
}

/** Remove a custom domain. The built-in address cannot be removed, and the primary must be moved first. */
export function removeDomain(install: Database.Database, siteId: string, domainId: string): void {
  const row = requireDomain(install, siteId, domainId)
  if (row.kind === 'builtin') throw new AppError('invalid_state', 'The built-in address cannot be removed.')
  if (row.role === 'primary' && row.status === 'active') throw new AppError('invalid_state', 'Make another domain the primary first.')
  install.prepare("UPDATE domains SET status = 'removed' WHERE id = ?").run(row.id)
}

/** Give a site its built-in address <slug>.<root>, active at once. Primary only if the site has no live primary. */
export function ensureBuiltinDomain(install: Database.Database, siteId: string, opts: Opts & { rootDomain: string }): DomainRow {
  const site = requireSite(install, siteId)
  const root = normaliseHostname(opts.rootDomain)
  if (!root) throw new AppError('validation_failed', 'The built-in root domain is not a hostname.')
  if (isReservedSiteSlug(site.slug)) throw new AppError('validation_failed', `"${site.slug}" is a reserved name and cannot be a built-in address.`)
  const hostname = normaliseHostname(`${site.slug}.${root}`)
  if (!hostname) throw new AppError('validation_failed', 'This site slug cannot make a hostname.')
  const existing = install.prepare("SELECT * FROM domains WHERE site_id = ? AND kind = 'builtin' AND status = 'active'").get(siteId) as DomainRow | undefined
  if (existing) return existing
  if (activeElsewhere(install, hostname)) throw new AppError('conflict', 'That built-in address is already in use.')
  const hasPrimary = !!install.prepare("SELECT 1 FROM domains WHERE site_id = ? AND role = 'primary' AND status = 'active'").get(siteId)
  const id = newId('domain')
  install
    .prepare(`INSERT INTO domains (id, site_id, hostname, kind, role, status, verification, created_at, verified_at) VALUES (?, ?, ?, 'builtin', ?, 'active', '{"method":"builtin"}', ?, ?)`)
    .run(id, siteId, hostname, hasPrimary ? 'redirect' : 'primary', iso(opts), iso(opts))
  if (!hasPrimary) install.prepare('UPDATE sites SET primary_host = ? WHERE id = ?').run(hostname, siteId)
  return requireDomain(install, siteId, id)
}
