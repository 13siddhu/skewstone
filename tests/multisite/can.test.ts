// Multisite stage 3 (ADR 0025): gate test 2, plus the parts of 4 and 7 that one site can show. Roles come from
// install.db memberships; a platform operator has full access on every site with no membership; only an operator
// grants the flag; operator actions are marked in the audit; people changes are mirrored into install.db at once.
import type Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { auditEvents } from '../../server/db/schema'
import { authenticateAgent, createAgentToken } from '../../server/services/agent/tokens'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { enableRolesFromInstall, principalOnSite, resolveActor, rolesFromInstallEnabled, setPrincipalSource, setUsersChangedListener } from '../../server/services/multisite/principal'
import { inviteUser, updateUser } from '../../server/services/users'
import { can, canOnSite, ROLES } from '../../shared/roles'
import { setup } from '../helpers'

const B = 'site_BBBBBBBBBBBBBBBBBBBBBBBBBB'
const installs: Database.Database[] = []
afterEach(() => {
  setPrincipalSource(null)
  setUsersChangedListener(null)
  for (const db of installs.splice(0)) db.close()
})

function world() {
  const w = setup()
  const install = openInstallDb(':memory:')
  installs.push(install)
  syncInstallFromSite(w.sqlite, install)
  install.prepare(`INSERT INTO sites (id, slug, name, status, storage_ref, created_at) VALUES (?, 'bravo', 'Bravo', 'active', 'v2', '2026-12-03T00:00:00Z')`).run(B)
  const member = (identity: string, site: string, role: string, status = 'active') =>
    install.prepare(`INSERT OR REPLACE INTO memberships (identity_id, site_id, role, status, created_at) VALUES (?, ?, ?, ?, '2026-12-03T00:00:00Z')`).run(identity, site, role, status)
  return { ...w, install, member, A: w.ctx.siteId }
}

describe('canOnSite (pure)', () => {
  it('needs a membership unless the person is a platform operator, and then compares the role as can() does', () => {
    const kate = { identityId: 'kate', platformOperator: false }
    expect(canOnSite(kate, null, 'page.read')).toBe(false)
    for (const role of ROLES) {
      for (const action of ['page.edit', 'plugin.install', 'settings.manage', 'backups.manage', 'system.read'] as const) {
        expect(canOnSite(kate, { role }, action)).toBe(can({ role, isOperator: false }, action))
      }
    }
    const op = { identityId: 'op', platformOperator: true }
    for (const action of ['page.edit', 'settings.manage', 'system.read', 'secrets.write'] as const) expect(canOnSite(op, null, action)).toBe(true)
  })
})

describe('gate test 2: roles by membership from install.db', () => {
  it('Kate is a publisher on A and an admin on B; no membership on a site means no actor there', () => {
    const w = world()
    w.member(w.publisher.id, B, 'admin')
    expect(principalOnSite(w.install, w.publisher.id, w.A)).toMatchObject({ role: 'publisher', isOperator: false })
    expect(principalOnSite(w.install, w.publisher.id, B)).toMatchObject({ role: 'admin', isOperator: false })
    expect(principalOnSite(w.install, w.editor.id, B)).toBeNull()
    w.member(w.editor.id, B, 'editor', 'removed')
    expect(principalOnSite(w.install, w.editor.id, B)).toBeNull()
  })

  it('a platform operator with no membership has full access on any site', () => {
    const w = world()
    w.install.prepare('UPDATE identities SET platform_operator = 1 WHERE id = ?').run(w.editor2.id)
    const onB = principalOnSite(w.install, w.editor2.id, B)
    expect(onB).toMatchObject({ isOperator: true, role: 'admin' })
    expect(can(onB!, 'settings.manage')).toBe(true)
    expect(can(onB!, 'system.read')).toBe(true)
  })

  it('a deactivated identity gets no actor on any site', () => {
    const w = world()
    w.member(w.admin.id, B, 'admin')
    w.install.prepare("UPDATE identities SET status = 'deactivated' WHERE id = ?").run(w.admin.id)
    expect(principalOnSite(w.install, w.admin.id, w.A)).toBeNull()
    expect(principalOnSite(w.install, w.admin.id, B)).toBeNull()
  })

  it('a site admin cannot grant or clear the operator flag; an operator can, and both actions are audited as operator', () => {
    const w = world()
    expect(() => inviteUser(w.ctx, w.admin, { email: 'x@example.org', name: 'X', role: 'editor', isOperator: true })).toThrow()
    expect(() => updateUser(w.ctx, w.admin, w.editor.id, { isOperator: true })).toThrow()
    const op = { ...w.admin2, isOperator: true }
    updateUser(w.ctx, op, w.editor.id, { isOperator: true })
    const rows = w.ctx.db.select().from(auditEvents).where(eq(auditEvents.action, 'user.operator_granted')).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.details).toMatchObject({ operator: true })
  })
})

describe('the switch: resolveActor and the mirror', () => {
  it('is off by default and reads the site file row', () => {
    const w = world()
    expect(rolesFromInstallEnabled({})).toBe(false)
    expect(rolesFromInstallEnabled({ SITEBUILDER_ROLES_FROM_INSTALL: '1' })).toBe(false)
    expect(rolesFromInstallEnabled({ SITEBUILDER_ROLES_FROM_INSTALL: '1', SITEBUILDER_INSTALL_DB: '/x/install.db' })).toBe(true)
    expect(resolveActor(w.ctx, { id: w.editor.id, role: 'editor', isOperator: false })).toMatchObject({ role: 'editor' })
  })

  it('when on, the role comes from install.db, not the site row', () => {
    const w = world()
    enableRolesFromInstall(w.install, w.A)
    w.install.prepare('UPDATE memberships SET role = ? WHERE identity_id = ? AND site_id = ?').run('admin', w.editor.id, w.A)
    expect(resolveActor(w.ctx, { id: w.editor.id, role: 'editor', isOperator: false })).toMatchObject({ role: 'admin' })
    w.install.prepare("UPDATE memberships SET status = 'removed' WHERE identity_id = ? AND site_id = ?").run(w.editor.id, w.A)
    expect(resolveActor(w.ctx, { id: w.editor.id, role: 'editor', isOperator: false })).toBeNull()
  })

  it('mirrors a role change and a new person into install.db straight away, without touching site B', () => {
    const w = world()
    w.member(w.editor.id, B, 'publisher')
    enableRolesFromInstall(w.install, w.A)
    updateUser(w.ctx, w.admin, w.editor.id, { role: 'admin' })
    expect(principalOnSite(w.install, w.editor.id, w.A)).toMatchObject({ role: 'admin' })
    expect(principalOnSite(w.install, w.editor.id, B)).toMatchObject({ role: 'publisher' })
    const { user } = inviteUser(w.ctx, w.admin, { email: 'new@example.org', name: 'New', role: 'editor' })
    const row = w.install.prepare('SELECT role, status FROM memberships WHERE identity_id = ? AND site_id = ?').get(user.id, w.A)
    expect(row).toMatchObject({ role: 'editor', status: 'invited' })
  })

  it('gate test 7 (one-site part): a token acts with its owner role from install.db and stops when the membership is removed', () => {
    const w = world()
    enableRolesFromInstall(w.install, w.A)
    const made = createAgentToken(w.ctx, w.admin, { name: 'agent', access: 'draft', ownerUserId: w.publisher.id })
    expect(authenticateAgent(w.ctx, made.secret, null).actor.role).toBe('publisher')
    w.install.prepare('UPDATE memberships SET role = ? WHERE identity_id = ? AND site_id = ?').run('editor', w.publisher.id, w.A)
    expect(authenticateAgent(w.ctx, made.secret, null).actor.role).toBe('editor')
    w.install.prepare("UPDATE memberships SET status = 'removed' WHERE identity_id = ? AND site_id = ?").run(w.publisher.id, w.A)
    expect(() => authenticateAgent(w.ctx, made.secret, null)).toThrow()
  })
})
