// Multisite phase 1 (ADR 0021, docs/multisite-scoping.md): copy today's single site into install.db.
//
// The site file is only read. Its users become identities (same id) and memberships, its row becomes site #1 on its
// legacy paths, its primary domain becomes the active primary domain, and its sessions and open invite or reset
// tokens are copied by hash so nobody is signed out. Until phase 2 the site file stays the authority: nothing reads
// install.db yet, and each run re-mirrors the site file, so running it again with no change in the site changes
// nothing. Turning the switch off (SITEBUILDER_INSTALL_DB unset) leaves the old single-site path exactly as before.
import { domainToASCII } from 'node:url'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { INSTALL_MIGRATIONS } from '../../db/install-migrations'
import { runMigrations } from '../../db/migrate'

type Row = Record<string, string | number | null>

export interface Phase1Result {
  siteId: string
  /** Rows inserted, updated or removed per install.db table. All zero when nothing in the site file changed. */
  changed: Record<'identities' | 'memberships' | 'sites' | 'domains' | 'sessions' | 'auth_tokens' | 'schema_versions', number>
  /** Things copied with a caveat, for the operator to read (for example a primary domain that is not a hostname). */
  notes: string[]
}

/** Open (creating if needed) install.db and bring its schema up to date. */
export function openInstallDb(path: string): Database.Database {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  runMigrations(db, INSTALL_MIGRATIONS)
  return db
}

/** Lowercase, no trailing dot, no port, punycode for unicode. Null for IP literals, single labels and non-hostnames. */
export function normaliseHostname(value: string): string | null {
  let host = value.trim().toLowerCase()
  if (!host || host.includes('/') || host.includes(' ') || host.startsWith('[')) return null
  host = host.replace(/:\d+$/, '').replace(/\.$/, '')
  if (isIP(host)) return null
  const ascii = domainToASCII(host)
  if (!ascii || !ascii.includes('.')) return null
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(ascii)) return null
  if (ascii.split('.').some((label) => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return null
  return ascii
}

/** A site slug from its name: lowercase words joined by hyphens, never empty. */
export function siteSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '')
  return slug || 'site'
}

const MEMBERSHIP_STATUS: Record<string, string> = { invited: 'invited', active: 'active', deactivated: 'removed' }

/** Insert the row, or update it when any column differs. Returns 1 when something was written. */
function upsert(db: Database.Database, table: string, keys: string[], row: Record<string, unknown>, keepOnUpdate: string[] = []): number {
  const where = keys.map((k) => `"${k}" = @${k}`).join(' AND ')
  const existing = db.prepare(`SELECT * FROM "${table}" WHERE ${where}`).get(row) as Record<string, unknown> | undefined
  const cols = Object.keys(row)
  if (!existing) {
    db.prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(row)
    return 1
  }
  const differ = cols.filter((c) => !keys.includes(c) && !keepOnUpdate.includes(c) && existing[c] !== row[c])
  if (!differ.length) return 0
  db.prepare(`UPDATE "${table}" SET ${differ.map((c) => `"${c}" = @${c}`).join(', ')} WHERE ${where}`).run(row)
  return 1
}

/** Remove rows matching `scope` whose key is not in `keep`. Returns the number removed. */
function prune(db: Database.Database, table: string, key: string, keep: Set<string>, scope = '1 = 1', args: unknown[] = []): number {
  const present = (db.prepare(`SELECT "${key}" AS k FROM "${table}" WHERE ${scope}`).all(...args) as { k: string }[]).map((r) => r.k)
  const gone = present.filter((k) => !keep.has(k))
  const del = db.prepare(`DELETE FROM "${table}" WHERE "${key}" = ?`)
  for (const k of gone) del.run(k)
  return gone.length
}

/**
 * Mirror the single site in `site` (today's sitebuilder.db, read only) into `install`. Idempotent. Throws, writing
 * nothing, when the site file has no site or more than one, or when two people would share an identity email.
 */
export function syncInstallFromSite(site: Database.Database, install: Database.Database, opts: { now?: () => Date; skipSessions?: boolean } = {}): Phase1Result {
  const now = (opts.now ?? (() => new Date()))().toISOString()
  const siteRows = site.prepare('SELECT id, name, primary_domain, created_at FROM sites ORDER BY created_at, id').all() as Row[]
  if (siteRows.length !== 1) throw new Error(`Expected exactly one site in the site database, found ${siteRows.length}.`)
  const s = siteRows[0]!
  const siteId = String(s.id)
  const users = site.prepare('SELECT id, email, name, role, is_operator, status, password_hash, created_at, last_login_at FROM users WHERE site_id = ? ORDER BY created_at, id').all(siteId) as Row[]
  const sessions = site.prepare('SELECT s.id, s.user_id, s.created_at, s.last_seen_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.site_id = ? ORDER BY s.id').all(siteId) as Row[]
  const tokens = site.prepare('SELECT id, user_id, purpose, created_at, expires_at, used_at FROM auth_tokens WHERE site_id = ? AND used_at IS NULL ORDER BY id').all(siteId) as Row[]
  const migrations = site.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__migrations'").get()
    ? (site.prepare('SELECT name FROM __migrations ORDER BY name DESC LIMIT 1').get() as { name: string } | undefined)?.name ?? null
    : null

  const emails = new Map<string, string>()
  for (const u of users) {
    const email = String(u.email).trim().toLowerCase()
    const other = emails.get(email)
    if (other && other !== u.id) throw new Error(`Two people share the email ${email}; merge them before copying.`)
    emails.set(email, String(u.id))
  }

  const notes: string[] = []
  const changed: Phase1Result['changed'] = { identities: 0, memberships: 0, sites: 0, domains: 0, sessions: 0, auth_tokens: 0, schema_versions: 0 }
  const host = s.primary_domain == null || s.primary_domain === '' ? null : normaliseHostname(String(s.primary_domain))
  if (s.primary_domain && !host) notes.push(`The primary domain "${s.primary_domain}" is not a hostname, so no domain was recorded.`)

  install.transaction(() => {
    // Slug: from the name the first time, then kept (a rename later must not move links).
    const existingSite = install.prepare('SELECT slug FROM sites WHERE id = ?').get(siteId) as { slug: string } | undefined
    let slug = existingSite?.slug ?? siteSlug(String(s.name))
    if (!existingSite) {
      const base = slug
      for (let n = 2; install.prepare('SELECT 1 FROM sites WHERE slug = ? UNION SELECT 1 FROM slug_tombstones WHERE slug = ?').get(slug, slug); n++) slug = `${base}-${n}`
    }
    changed.sites += upsert(install, 'sites', ['id'], { id: siteId, slug, name: String(s.name), status: 'active', storage_ref: 'legacy', created_at: s.created_at, primary_host: host })

    for (const u of users) {
      changed.identities += upsert(install, 'identities', ['id'], {
        id: u.id,
        email: String(u.email).trim().toLowerCase(),
        name: u.name,
        password_hash: u.password_hash,
        status: u.status,
        platform_operator: u.is_operator ? 1 : 0,
        created_at: u.created_at,
        last_login_at: u.last_login_at,
      })
    }
    const members = users.filter((u) => u.role !== 'none')
    for (const u of members) {
      changed.memberships += upsert(install, 'memberships', ['identity_id', 'site_id'], { identity_id: u.id, site_id: siteId, role: u.role, status: MEMBERSHIP_STATUS[String(u.status)] ?? 'removed', created_at: u.created_at })
    }
    changed.memberships += prune(install, 'memberships', 'identity_id', new Set(members.map((u) => String(u.id))), 'site_id = ?', [siteId])

    // The primary domain. Phase 1 records only the primary; other rows for this site (none exist yet) are left alone.
    const domainId = host ? `dom_${createHash('sha256').update(`${siteId}\n${host}`).digest('hex').slice(0, 26)}` : null
    if (host && domainId) {
      changed.domains += upsert(install, 'domains', ['id'], { id: domainId, site_id: siteId, hostname: host, kind: 'custom', role: 'primary', status: 'active', verification: '{"method":"legacy"}', created_at: s.created_at, verified_at: s.created_at })
    }
    changed.domains += prune(install, 'domains', 'id', new Set(domainId ? [domainId] : []), "site_id = ? AND role = 'primary' AND kind = 'custom'", [siteId])

    const ids = new Set(users.map((u) => String(u.id)))
    // In multisite mode (stage 6) install.db owns sessions, so the site file's are neither copied nor used to prune.
    if (!opts.skipSessions) {
      for (const x of sessions) changed.sessions += upsert(install, 'sessions', ['id'], { id: x.id, identity_id: x.user_id, created_at: x.created_at, last_seen_at: x.last_seen_at, expires_at: x.expires_at })
      changed.sessions += prune(install, 'sessions', 'id', new Set(sessions.map((x) => String(x.id))), `identity_id IN (${[...ids].map(() => '?').join(', ') || "''"})`, [...ids])
    }
    for (const x of tokens) changed.auth_tokens += upsert(install, 'auth_tokens', ['id'], { id: x.id, identity_id: x.user_id, site_id: siteId, purpose: x.purpose, created_at: x.created_at, expires_at: x.expires_at, used_at: x.used_at })
    changed.auth_tokens += prune(install, 'auth_tokens', 'id', new Set(tokens.map((x) => String(x.id))), 'site_id = ?', [siteId])

    if (migrations) {
      // migrated_at moves only when the site's schema version does, so a re-run with no change writes nothing.
      const prev = install.prepare('SELECT schema_version FROM schema_versions WHERE site_id = ?').get(siteId) as { schema_version: string } | undefined
      const keep = prev?.schema_version === migrations ? ['migrated_at'] : []
      changed.schema_versions += upsert(install, 'schema_versions', ['site_id'], { site_id: siteId, schema_version: migrations, migrated_at: now, last_error: null }, keep)
    }
  })()
  return { siteId, changed, notes }
}

/**
 * Start-up hook, called by the database plugin once the site database is open and migrated. Off unless
 * SITEBUILDER_INSTALL_DB is set. Never throws: a failure is logged and the single-site path carries on.
 */
export function syncInstallDbAtBoot(sitePath: string, installPath: string | undefined = process.env.SITEBUILDER_INSTALL_DB): void {
  if (!installPath || sitePath === ':memory:') return
  let site: Database.Database | undefined
  let install: Database.Database | undefined
  try {
    site = new Database(sitePath, { readonly: true, fileMustExist: true })
    site.pragma('busy_timeout = 5000')
    install = openInstallDb(installPath)
    const result = syncInstallFromSite(site, install)
    console.info(JSON.stringify({ level: 'info', msg: 'install.db synced (multisite phase 1)', path: installPath, changed: result.changed, notes: result.notes }))
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'install.db sync failed; continuing on the single-site path', error: err instanceof Error ? err.message : String(err) }))
  } finally {
    install?.close()
    site?.close()
  }
}
