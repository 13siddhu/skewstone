// Multisite stage 6 (ADR 0025, docs/multisite-scoping.md "Provisioning a site"): create a site, add members, and the
// per-site `users` projection ("people", ADR 0021) that keeps the site file's foreign keys working.
//
// There is no transaction across two files, so provisioning runs in a fixed, restartable order and a sweep cleans up a
// site stuck in `provisioning`. Authority for who may do what stays in install.db.
import { existsSync, rmSync } from 'node:fs'
import type Database from 'better-sqlite3'
import { and, eq } from 'drizzle-orm'
import { newId } from '../../../shared/ids'
import type { Role } from '../../../shared/roles'
import { sites, users } from '../../db/schema'
import type { ServiceCtx } from '../context'
import { AppError } from '../errors'
import { STARTER_TEMPLATES } from '../seed-data'
import { createSite } from '../site'
import type { SitePool } from '../site-pool'
import { createTemplate } from '../templates'
import { ensureBuiltinDomain } from './domains'
import { isReservedSiteSlug } from './hosts'
import { siteSlug } from './phase1'
import { v2SitePaths } from './site-paths'

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/

export interface ProvisionInput {
  name: string
  slug?: string
  /** The identity that becomes the first admin (must exist in install.db). */
  adminIdentityId: string
  rootDomain?: string | null
  /** Seed the starter page types (default). A site template that brings its own page types turns this off. */
  starterTemplates?: boolean
}

function iso(now: () => Date): string {
  return now().toISOString()
}

/** Check a slug: shape, reserved names, taken by a live site, or held back after a delete. */
export function assertSlugFree(install: Database.Database, slug: string): void {
  if (!SLUG.test(slug)) throw new AppError('validation_failed', 'Use lowercase letters, numbers and hyphens (up to 48).', [{ path: 'slug', message: 'Not a valid slug.' }])
  if (isReservedSiteSlug(slug)) throw new AppError('validation_failed', `"${slug}" is reserved.`, [{ path: 'slug', message: 'Reserved.' }])
  if (install.prepare('SELECT 1 FROM slug_tombstones WHERE slug = ?').get(slug)) throw new AppError('conflict', 'That address belonged to a deleted site and is held back for now.')
  if (install.prepare('SELECT 1 FROM sites WHERE slug = ?').get(slug)) throw new AppError('conflict', 'That address is taken.')
}

/** Write (or refresh) a person's row in a site file. The role mirrors their membership; it is not the authority. */
export function ensurePerson(ctx: ServiceCtx, person: { id: string; email: string; name: string; role: Role; isOperator: boolean; status: 'invited' | 'active' | 'deactivated' }): void {
  const existing = ctx.db.select().from(users).where(eq(users.id, person.id)).get()
  if (existing) {
    if (existing.role !== person.role || existing.status !== person.status || existing.isOperator !== person.isOperator || existing.name !== person.name) {
      ctx.db.update(users).set({ role: person.role, status: person.status, isOperator: person.isOperator, name: person.name }).where(eq(users.id, person.id)).run()
    }
    return
  }
  const clash = ctx.db.select({ id: users.id }).from(users).where(and(eq(users.siteId, ctx.siteId), eq(users.email, person.email))).get()
  if (clash) throw new AppError('conflict', 'Someone else in this site already uses that email.')
  ctx.db.insert(users).values({ id: person.id, siteId: ctx.siteId, email: person.email, name: person.name, role: person.role, isOperator: person.isOperator, status: person.status, passwordHash: null, createdAt: iso(ctx.now), lastLoginAt: null }).run()
}

function identity(install: Database.Database, id: string) {
  return install.prepare('SELECT id, email, name, status, platform_operator FROM identities WHERE id = ?').get(id) as
    | { id: string; email: string; name: string; status: 'invited' | 'active' | 'deactivated'; platform_operator: number }
    | undefined
}

/** Add an existing identity to a site with a role (or change their role there). */
export function addMember(install: Database.Database, pool: SitePool, siteId: string, identityId: string, role: Exclude<Role, 'none'>, opts: { invitedBy?: string; now?: () => Date } = {}): void {
  const now = opts.now ?? (() => new Date())
  const person = identity(install, identityId)
  if (!person) throw new AppError('not_found', 'That person was not found.')
  const site = install.prepare('SELECT id, slug, storage_ref AS storageRef, status FROM sites WHERE id = ?').get(siteId) as
    | { id: string; slug: string; storageRef: 'legacy' | 'v2'; status: string }
    | undefined
  if (!site || site.status === 'deleted' || site.status === 'archived') throw new AppError('not_found', 'That site was not found.')
  install
    .prepare(`INSERT INTO memberships (identity_id, site_id, role, status, invited_by, created_at) VALUES (?, ?, ?, 'active', ?, ?)
              ON CONFLICT (identity_id, site_id) DO UPDATE SET role = excluded.role, status = 'active'`)
    .run(identityId, siteId, role, opts.invitedBy ?? null, iso(now))
  const rt = pool.get(site)
  ensurePerson(rt.ctx(now), { id: person.id, email: person.email, name: person.name, role, isOperator: person.platform_operator === 1, status: person.status })
}

/**
 * A role change or (de)activation made on a site's Users screen, written where access is decided: the person's
 * membership on that site in install.db. Deactivating here removes access to this site only; the account and other
 * sites are untouched. An operator without a membership gets one when given a role.
 */
export function updateMembership(install: Database.Database, siteId: string, identityId: string, patch: { role?: Exclude<Role, 'none'>; status?: 'active' | 'deactivated' }, now = new Date()): void {
  const row = install.prepare('SELECT role, status FROM memberships WHERE identity_id = ? AND site_id = ?').get(identityId, siteId) as { role: string; status: string } | undefined
  const status = patch.status === 'deactivated' ? 'removed' : patch.status === 'active' ? 'active' : undefined
  if (!row) {
    if (!patch.role) throw new AppError('invalid_state', 'This person has no role on this site yet. Give them one first.')
    install.prepare("INSERT INTO memberships (identity_id, site_id, role, status, invited_by, created_at) VALUES (?, ?, ?, ?, NULL, ?)").run(identityId, siteId, patch.role, status ?? 'active', iso(() => now))
    return
  }
  install.prepare('UPDATE memberships SET role = ?, status = ? WHERE identity_id = ? AND site_id = ?').run(patch.role ?? row.role, status ?? row.status, identityId, siteId)
}

/** Remove a membership on one site only. Other sites and the identity are untouched. */
export function removeMember(install: Database.Database, siteId: string, identityId: string): void {
  install.prepare("UPDATE memberships SET status = 'removed' WHERE identity_id = ? AND site_id = ?").run(identityId, siteId)
}

/**
 * Create a site in the v2 layout. Order: reserve the slug (provisioning), create the file and migrate, seed the site
 * row with the same id and the starter page types, add the first admin, give it its built-in address, then flip it to
 * active. A failure after the slug is reserved marks the row deleted, removes the directory, and keeps a tombstone.
 */
export function provisionSite(install: Database.Database, pool: SitePool, dataRoot: string, input: ProvisionInput, opts: { now?: () => Date } = {}): { siteId: string; slug: string } {
  const now = opts.now ?? (() => new Date())
  const slug = (input.slug ?? siteSlug(input.name)).toLowerCase()
  assertSlugFree(install, slug)
  const admin = identity(install, input.adminIdentityId)
  if (!admin || admin.status !== 'active') throw new AppError('validation_failed', 'The first admin must be an active person.', [{ path: 'adminIdentityId', message: 'Not active.' }])
  const siteId = newId('site', now().getTime())
  install.prepare(`INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES (?, ?, ?, 'provisioning', 'v2', ?)`).run(siteId, slug, input.name.trim(), iso(now))
  try {
    const rt = pool.get({ id: siteId, slug, storageRef: 'v2', status: 'provisioning' })
    const ctx = rt.ctx(now)
    createSite(ctx, { id: siteId, name: input.name.trim() })
    addMember(install, pool, siteId, admin.id, 'admin', { now })
    if (input.starterTemplates !== false) for (const [key, rules] of Object.entries(STARTER_TEMPLATES)) createTemplate(ctx, key, rules, admin.id)
    const version = (rt.handle.sqlite.prepare('SELECT name FROM __migrations ORDER BY name DESC LIMIT 1').get() as { name: string } | undefined)?.name
    if (version) install.prepare(`INSERT OR REPLACE INTO schema_versions (site_id, schema_version, migrated_at) VALUES (?, ?, ?)`).run(siteId, version, iso(now))
    if (input.rootDomain) {
      // The site file's primary domain feeds canonical links, the sitemap and robots.txt when the site publishes.
      const builtin = ensureBuiltinDomain(install, siteId, { rootDomain: input.rootDomain, now })
      ctx.db.update(sites).set({ primaryDomain: builtin.hostname }).where(eq(sites.id, siteId)).run()
    }
    install.prepare(`UPDATE sites SET status = 'active' WHERE id = ?`).run(siteId)
    install.prepare(`INSERT INTO audit_events (at, actor_identity_id, site_id, action, detail) VALUES (?, ?, ?, 'site.created', ?)`).run(iso(now), admin.id, siteId, JSON.stringify({ slug }))
    return { siteId, slug }
  } catch (error) {
    discardSite(install, pool, dataRoot, siteId, slug, now)
    throw error
  }
}

export function discardSite(install: Database.Database, pool: SitePool, dataRoot: string, siteId: string, slug: string, now: () => Date): void {
  pool.close(siteId)
  const dir = v2SitePaths(dataRoot, siteId).root
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  install.prepare(`UPDATE sites SET status = 'deleted', deleted_at = ? WHERE id = ?`).run(iso(now), siteId)
  install.prepare(`INSERT OR IGNORE INTO slug_tombstones (slug, released_at) VALUES (?, ?)`).run(slug, iso(now))
}

/** Clean up sites stuck in `provisioning` for longer than `olderThanMs`. Returns their ids. */
export function sweepStuckProvisioning(install: Database.Database, pool: SitePool, dataRoot: string, olderThanMs = 10 * 60_000, now: () => Date = () => new Date()): string[] {
  const cutoff = new Date(now().getTime() - olderThanMs).toISOString()
  const stuck = install.prepare(`SELECT id, slug FROM sites WHERE status = 'provisioning' AND created_at < ?`).all(cutoff) as { id: string; slug: string }[]
  for (const s of stuck) discardSite(install, pool, dataRoot, s.id, s.slug, now)
  return stuck.map((s) => s.id)
}

export interface SiteChoice { id: string; slug: string; name: string; role: Role; legacy: boolean }

/** The active sites a person can open, with their role on each. A platform operator sees every active site. */
export function sitesFor(install: Database.Database, identityId: string, isOperator: boolean): SiteChoice[] {
  const rows = install
    .prepare(
      `SELECT s.id, s.slug, s.name, s.storage_ref AS storageRef, m.role FROM sites s
       LEFT JOIN memberships m ON m.site_id = s.id AND m.identity_id = ? AND m.status = 'active'
       WHERE s.status = 'active' ${isOperator ? '' : 'AND m.role IS NOT NULL'}
       ORDER BY CASE s.storage_ref WHEN 'legacy' THEN 0 ELSE 1 END, s.name`,
    )
    .all(identityId) as { id: string; slug: string; name: string; storageRef: string; role: Role | null }[]
  return rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, role: r.role ?? 'none', legacy: r.storageRef === 'legacy' }))
}
