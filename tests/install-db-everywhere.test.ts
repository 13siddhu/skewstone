// Every install has an install.db, and people's access (role, operator flag) is written there.
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { createUser } from '../server/services/auth'
import { installOf, openSiteWithInstall, syncLegacySite } from '../server/services/install-db'
import { accessOf } from '../server/services/people-access'
import { createSite } from '../server/services/site'
import { updateUser } from '../server/services/users'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { operatorsToNotify } from '../server/services/backup'
import { usersWithRoles } from '../server/services/notify'
import { resolveActor } from '../server/services/multisite/principal'
import { listUsers } from '../server/services/site-admin'
import { setup } from './helpers'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('install.db on every install', () => {
  it('records roles and the operator flag in install.db when people are created', () => {
    const { ctx, admin, editor } = setup()
    expect(accessOf(ctx, admin.id)).toEqual({ role: 'admin', isOperator: false })
    expect(accessOf(ctx, editor.id)).toEqual({ role: 'editor', isOperator: false })
    const op = createUser(ctx, { email: 'op@example.org', name: 'Op', role: 'none', isOperator: true, password: 'a-long-test-password' }).user
    expect(accessOf(ctx, op.id)).toEqual({ role: 'none', isOperator: true })
    const site = installOf(ctx).prepare('SELECT storage_ref FROM sites WHERE id = ?').get(ctx.siteId) as { storage_ref: string }
    expect(site.storage_ref).toBe('legacy')
  })

  it('writes role changes and deactivation to install.db', () => {
    const { ctx, admin, editor } = setup()
    updateUser(ctx, admin, editor.id, { role: 'publisher' })
    expect(accessOf(ctx, editor.id)?.role).toBe('publisher')
    updateUser(ctx, admin, editor.id, { status: 'deactivated' })
    expect(accessOf(ctx, editor.id)?.role).toBe('publisher')
    const m = installOf(ctx).prepare('SELECT status FROM memberships WHERE identity_id = ?').get(editor.id) as { status: string }
    expect(m.status).toBe('removed')
  })

  it('creates install.db next to a site file and copies site #1 once it exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skew-install-'))
    dirs.push(dir)
    const h = openSiteWithInstall(join(dir, 'sitebuilder.db'), loadMigrationsFromDir())
    expect(h.installPath).toBe(join(dir, 'install.db'))
    expect(existsSync(h.installPath)).toBe(true)
    // A fresh install has no site yet: nothing to copy.
    expect(syncLegacySite(h.sqlite, h.install)).toBe(false)
    const now = () => new Date('2026-12-05T00:00:00Z')
    const siteId = createSite({ db: h.db, registry: createDefaultRegistry(), now }, { name: 'Fresh charity' })
    const ctx = { db: h.db, siteId, registry: createDefaultRegistry(), now }
    const u = createUser(ctx, { email: 'a@example.org', name: 'A', role: 'admin', isOperator: true, password: 'a-long-test-password' }).user
    expect(accessOf(ctx, u.id)).toEqual({ role: 'admin', isOperator: true })
    h.install.close()
    h.sqlite.close()
  })

  it('re-copying site #1 never undoes a change made in install.db, and copies new people', () => {
    const { ctx, sqlite, editor } = setup()
    const install = installOf(ctx)
    install.prepare('UPDATE memberships SET role = ? WHERE identity_id = ?').run('admin', editor.id)
    // A person added straight to the site file (an older version) is picked up with their role.
    sqlite
      .prepare("INSERT INTO users (id, site_id, email, name, role, is_operator, status, password_hash, created_at) VALUES ('user_legacyonly', ?, 'old@example.org', 'Old', 'publisher', 0, 'active', NULL, '2026-01-01T00:00:00Z')")
      .run(ctx.siteId)
    syncLegacySite(sqlite, install)
    syncLegacySite(sqlite, install)
    expect(accessOf(ctx, editor.id)?.role).toBe('admin')
    expect(accessOf(ctx, 'user_legacyonly')?.role).toBe('publisher')
  })

  it('reads roles from install.db: the people list, notifications, operators and sign-in all follow it', () => {
    const { ctx, admin, editor, install } = setup()
    install.prepare('UPDATE memberships SET role = ? WHERE identity_id = ?').run('publisher', editor.id)
    install.prepare('UPDATE identities SET platform_operator = 1 WHERE id = ?').run(editor.id)
    const row = listUsers(ctx, admin).items.find((u) => u.id === editor.id)
    expect(row).toMatchObject({ role: 'publisher', isOperator: true })
    expect(usersWithRoles(ctx, ['publisher'])).toContain(editor.id)
    expect(usersWithRoles(ctx, ['editor'])).not.toContain(editor.id)
    expect(operatorsToNotify(ctx)).toContain(editor.id)
    expect(resolveActor(ctx, { id: editor.id })).toMatchObject({ isOperator: true })
    install.prepare("UPDATE memberships SET status = 'removed' WHERE identity_id = ?").run(editor.id)
    install.prepare('UPDATE identities SET platform_operator = 0 WHERE id = ?').run(editor.id)
    expect(resolveActor(ctx, { id: editor.id })).toBeNull()
  })
})
