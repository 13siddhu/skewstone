// Multisite stage 7 (ADR 0025): import a standalone install (its site file, media and published releases) as a v2 site
// of this install. Always run on a COPY of the source data. Order: refuse a taken slug or an already imported site;
// copy the site file (VACUUM INTO) into <data>/sites/<id>/site.db; in that copy, rewrite the site id if this install
// already has it, and rewrite each person who already has an account here (same email) to that account's id
// everywhere it appears; re-encrypt stored secrets from the source key to this install's key; drop the source's
// sessions and unused sign-in links; register the site, new identities and memberships in install.db; copy media and
// releases; open the site (migrations run) and mark it active.
//
// People: an existing account keeps its password and operator flag. A new person keeps their password; a source
// operator is NOT made a platform operator here and gets the admin role on the imported site instead.
// Agent tokens live in the site file, so they come along and still work (their owner is rewritten with the person).
import { cpSync, existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { newId } from '../../../shared/ids'
import { decryptSecret, encryptSecret } from '../auth'
import { AppError } from '../errors'
import type { SitePool } from '../site-pool'
import { ensureBuiltinDomain } from './domains'
import { isReservedSiteSlug } from './hosts'
import { isSafeSiteId, v2SitePaths } from './site-paths'

export interface ImportSource {
  /** The source install's sitebuilder.db (a copy). */
  db: string
  /** Its media directory (originals and renditions), if any. */
  media?: string
  /** Its published site root (releases/ and the current link), if any. */
  site?: string
  /** Its install.db, when its site file no longer holds roles. Default: install.db next to the site file. */
  install?: string
}

export interface ImportInput {
  from: ImportSource
  slug: string
  name?: string
  /** The source install's SITEBUILDER_SECRET_KEY and this install's. Needed when the source stores secrets or two-factor sign-in. */
  sourceKey?: Buffer | null
  targetKey?: Buffer | null
  rootDomain?: string | null
  now?: () => Date
}

export interface ImportResult {
  siteId: string
  slug: string
  sourceSiteId: string
  siteIdRewritten: boolean
  people: { merged: number; created: number; operatorsNotPromoted: number }
  secrets: number
  agentTokens: number
  /** old id -> new id, for every id that changed (site and people). */
  idMap: Record<string, string>
}

type Row = Record<string, unknown>

/** Replace one id with another in every text value of every ordinary table of a site file. Ids are unique random tokens. */
export function rewriteId(db: Database.Database, from: string, to: string): number {
  let n = 0
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '__migrations' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as { name: string }[]
  for (const { name } of tables) {
    const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]
    for (const c of cols) {
      n += db.prepare(`UPDATE "${name}" SET "${c.name}" = replace("${c.name}", ?, ?) WHERE typeof("${c.name}") = 'text' AND instr("${c.name}", ?) > 0`).run(from, to, from).changes
    }
  }
  return n
}

function assertImportable(install: Database.Database, slug: string, sourceSiteId: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug)) throw new AppError('validation_failed', 'Use lower-case letters, digits and hyphens for the slug.')
  if (isReservedSiteSlug(slug)) throw new AppError('validation_failed', `"${slug}" is reserved.`)
  if (install.prepare('SELECT 1 FROM sites WHERE slug = ?').get(slug)) throw new AppError('conflict', `A site with the slug "${slug}" already exists. Import refused (nothing changed).`)
  const imported = install.prepare("SELECT slug FROM sites WHERE status <> 'deleted' AND (id = ? OR id IN (SELECT site_id FROM audit_events WHERE action = 'site.imported' AND detail LIKE ?))").get(sourceSiteId, `%"sourceSiteId":"${sourceSiteId}"%`) as { slug: string } | undefined
  if (imported) throw new AppError('conflict', `That install was already imported (site "${imported.slug}"). Import refused (nothing changed).`)
}

function copyReleases(fromSite: string, root: string) {
  const releases = join(fromSite, 'releases')
  if (existsSync(releases)) cpSync(releases, join(root, 'releases'), { recursive: true, verbatimSymlinks: true })
  const current = join(fromSite, 'current')
  if (existsSync(current) || (() => { try { return lstatSync(current).isSymbolicLink() } catch { return false } })()) {
    const target = readlinkSync(current)
    // Point at the same release, inside this site's own tree, whatever path the source used.
    symlinkSync(join('releases', basename(target)), join(root, 'current'))
  }
}

/**
 * Each person's role and operator flag in the source install: its site file while that still has the columns
 * (before migration 0013), otherwise the install.db that was next to it (or `from.install`).
 */
function readSourceAccess(src: Database.Database, siteId: string, from: ImportSource): Map<string, { role: string; operator: boolean }> {
  const out = new Map<string, { role: string; operator: boolean }>()
  const hasColumns = !!src.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'role'").get()
  if (hasColumns) {
    for (const r of src.prepare('SELECT id, role, is_operator FROM users').all() as { id: string; role: string; is_operator: number }[]) out.set(r.id, { role: r.role, operator: r.is_operator === 1 })
    return out
  }
  const path = from.install ?? join(dirname(from.db), 'install.db')
  if (!existsSync(path)) throw new AppError('validation_failed', `The source has no roles in its site file, so give its install.db (looked for ${path}).`)
  const inst = new Database(path, { readonly: true, fileMustExist: true })
  try {
    for (const r of inst.prepare('SELECT id, platform_operator FROM identities').all() as { id: string; platform_operator: number }[]) out.set(r.id, { role: 'none', operator: r.platform_operator === 1 })
    for (const m of inst.prepare("SELECT identity_id, role FROM memberships WHERE site_id = ?").all(siteId) as { identity_id: string; role: string }[]) {
      const cur = out.get(m.identity_id)
      if (cur) cur.role = m.role
    }
  } finally {
    inst.close()
  }
  return out
}

export function importSite(install: Database.Database, pool: SitePool, dataRoot: string, input: ImportInput): ImportResult {
  const now = input.now ?? (() => new Date())
  const at = now().toISOString()
  const src = new Database(input.from.db, { readonly: true, fileMustExist: true })
  let sourceSiteId: string
  let siteName: string
  let sourceAccess: Map<string, { role: string; operator: boolean }>
  try {
    const sites = src.prepare('SELECT id, name FROM sites').all() as { id: string; name: string }[]
    if (sites.length !== 1) throw new AppError('validation_failed', `Expected one site in the source file, found ${sites.length}.`)
    sourceSiteId = sites[0]!.id
    siteName = input.name?.trim() || sites[0]!.name
    assertImportable(install, input.slug, sourceSiteId)
    sourceAccess = readSourceAccess(src, sourceSiteId, input.from)
  } catch (e) {
    src.close()
    throw e
  }
  const idTaken = !!install.prepare('SELECT 1 FROM sites WHERE id = ?').get(sourceSiteId) || !isSafeSiteId(sourceSiteId)
  const siteId = idTaken ? newId('site', now().getTime()) : sourceSiteId
  const paths = v2SitePaths(dataRoot, siteId)
  if (existsSync(paths.root)) {
    src.close()
    throw new AppError('conflict', `The directory for site ${siteId} already exists. Import refused (nothing changed).`)
  }
  mkdirSync(paths.root, { recursive: true })
  const idMap: Record<string, string> = {}
  const people = { merged: 0, created: 0, operatorsNotPromoted: 0 }
  const createdIds: string[] = []
  let secretCount = 0
  let tokenCount = 0
  let rekey: { source: Buffer; target: Buffer } | null = null
  try {
    src.prepare('VACUUM INTO ?').run(paths.db)
    src.close()
    const db = new Database(paths.db)
    try {
      db.pragma('foreign_keys = OFF')
      const userCols = new Set((db.prepare("SELECT name FROM pragma_table_info('users')").all() as { name: string }[]).map((c) => c.name))
      const users = db.prepare(`SELECT id, email, name, status, password_hash, created_at, last_login_at${userCols.has('totp') ? ', totp' : ''} FROM users`).all() as Row[]
      const plan: { id: string; email: string; existing: boolean; row: Row }[] = []
      db.transaction(() => {
        if (siteId !== sourceSiteId) {
          rewriteId(db, sourceSiteId, siteId)
          idMap[sourceSiteId] = siteId
        }
        for (const u of users) {
          const email = String(u.email).trim().toLowerCase()
          const found = install.prepare('SELECT id FROM identities WHERE email = ?').get(email) as { id: string } | undefined
          let id = String(u.id)
          if (found) {
            if (found.id !== id) {
              rewriteId(db, id, found.id)
              idMap[id] = found.id
              id = found.id
            }
            people.merged++
          } else {
            if (install.prepare('SELECT 1 FROM identities WHERE id = ?').get(id)) {
              const fresh = newId('user', now().getTime())
              rewriteId(db, id, fresh)
              idMap[id] = fresh
              id = fresh
            }
            people.created++
          }
          plan.push({ id, email, existing: !!found, row: u })
        }
        const secrets = db.prepare('SELECT id, ciphertext FROM secrets').all() as { id: string; ciphertext: string }[]
        const hasTotp = users.some((u) => typeof u.totp === 'string' && u.totp)
        if (secrets.length || hasTotp) {
          if (!input.sourceKey || !input.targetKey) {
            throw new AppError('validation_failed', secrets.length
              ? 'The source stores secrets: give its secret key (and this install\'s) so they can be re-encrypted.'
              : 'This site stores two-factor sign-in. Give its secret key and this install\'s so it can be re-encrypted.')
          }
          rekey = { source: input.sourceKey, target: input.targetKey }
          for (const s of secrets) db.prepare('UPDATE secrets SET ciphertext = ? WHERE id = ?').run(encryptSecret(rekey.target, decryptSecret(rekey.source, s.ciphertext)), s.id)
        }
        secretCount = secrets.length
        // install.db owns sign-in for v2 sites: the source's sessions and unused links mean nothing here.
        db.prepare('DELETE FROM sessions').run()
        db.prepare('DELETE FROM auth_tokens').run()
        tokenCount = (db.prepare("SELECT count(*) AS n FROM agent_tokens WHERE status <> 'revoked'").get() as { n: number }).n
      })()
      install.transaction(() => {
        install.prepare("INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES (?, ?, ?, 'provisioning', 'v2', ?)").run(siteId, input.slug, siteName, at)
        for (const p of plan) {
          const u = p.row
          const access = sourceAccess.get(String(u.id)) ?? { role: 'none', operator: false }
          const op = access.operator
          if (!p.existing) {
            const rawTotp = typeof u.totp === 'string' && u.totp ? u.totp : null
            const totp = rawTotp && rekey ? encryptSecret(rekey.target, decryptSecret(rekey.source, rawTotp)) : null
            install
              .prepare('INSERT INTO identities (id, email, name, password_hash, status, platform_operator, created_at, last_login_at, totp) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)')
              .run(p.id, p.email, u.name, u.password_hash, u.status, u.created_at, u.last_login_at, totp)
            createdIds.push(p.id)
            if (op) people.operatorsNotPromoted++
          }
          const role = access.role === 'none' ? (op && !p.existing ? 'admin' : null) : access.role
          if (!role) continue
          const status = u.status === 'deactivated' ? 'removed' : u.status === 'invited' ? 'invited' : 'active'
          install
            .prepare(`INSERT INTO memberships (identity_id, site_id, role, status, invited_by, created_at) VALUES (?, ?, ?, ?, NULL, ?)
                      ON CONFLICT (identity_id, site_id) DO UPDATE SET role = excluded.role, status = excluded.status`)
            .run(p.id, siteId, role, status, at)
        }
      })()
    } finally {
      db.close()
    }
    if (input.from.media && existsSync(input.from.media)) cpSync(input.from.media, paths.media, { recursive: true })
    if (input.from.site) copyReleases(input.from.site, paths.root)
    const rt = pool.get({ id: siteId, slug: input.slug, storageRef: 'v2', status: 'provisioning' })
    const version = (rt.handle.sqlite.prepare('SELECT name FROM __migrations ORDER BY name DESC LIMIT 1').get() as { name: string } | undefined)?.name
    if (version) install.prepare('INSERT OR REPLACE INTO schema_versions (site_id, schema_version, migrated_at) VALUES (?, ?, ?)').run(siteId, version, at)
    if (input.rootDomain) ensureBuiltinDomain(install, siteId, { rootDomain: input.rootDomain, now })
    install.prepare("UPDATE sites SET status = 'active' WHERE id = ?").run(siteId)
    install.prepare("INSERT INTO audit_events (at, actor_identity_id, site_id, action, detail) VALUES (?, NULL, ?, 'site.imported', ?)").run(at, siteId, JSON.stringify({ slug: input.slug, sourceSiteId, people, secrets: secretCount, agentTokens: tokenCount }))
  } catch (error) {
    pool.close(siteId)
    install.prepare('DELETE FROM memberships WHERE site_id = ?').run(siteId)
    for (const id of createdIds) install.prepare('DELETE FROM identities WHERE id = ? AND NOT EXISTS (SELECT 1 FROM memberships WHERE identity_id = ?)').run(id, id)
    install.prepare('DELETE FROM domains WHERE site_id = ?').run(siteId)
    install.prepare('DELETE FROM schema_versions WHERE site_id = ?').run(siteId)
    install.prepare("DELETE FROM sites WHERE id = ? AND status = 'provisioning'").run(siteId)
    rmSync(paths.root, { recursive: true, force: true })
    throw error
  }
  return { siteId, slug: input.slug, sourceSiteId, siteIdRewritten: siteId !== sourceSiteId, people, secrets: secretCount, agentTokens: tokenCount, idMap }
}
