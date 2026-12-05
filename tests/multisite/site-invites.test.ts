// Multisite: inviting brand-new people (and existing ones) onto a site other than #1, from that site's Users screen.
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { checkInstallLogin } from '../../server/services/multisite/install-sessions'
import { acceptSiteInvite } from '../../server/services/multisite/invites'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { enableRolesFromInstall, notifyUsersChanged, principalOnSite, setPrincipalSource } from '../../server/services/multisite/principal'
import { provisionSite } from '../../server/services/multisite/sites'
import { setMultisite } from '../../server/services/multisite/state'
import { inviteAndNotify } from '../../server/services/site-admin'
import { updateUser } from '../../server/services/users'
import { createInstallSession, installSessionIdentity } from '../../server/services/multisite/install-sessions'
import { SitePool } from '../../server/services/site-pool'
import { SiteRuntime } from '../../server/services/site-runtime'
import { setDbHandle } from '../../server/utils/state'
import { users } from '../../server/db/schema'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { PASSWORD, singleSiteFixture, type SiteFixture } from './fixture'

const ORIGIN = 'https://builder.example'
let f: SiteFixture
let install: ReturnType<typeof openInstallDb>
let pool: SitePool
const env = { ...process.env }

beforeEach(() => {
  f = singleSiteFixture()
  install = openInstallDb(join(f.dir, 'install.db'))
  linkInstall(f.handle.db, install)
  syncInstallFromSite(f.handle.sqlite, install)
  Object.assign(process.env, { SITEBUILDER_INSTALL_DB: join(f.dir, 'install.db'), SITEBUILDER_ROLES_FROM_INSTALL: '1', SITEBUILDER_MULTISITE: '1', SITEBUILDER_ORIGIN: ORIGIN })
  setDbHandle(f.handle, f.path)
  const legacy = new SiteRuntime(f.ctx.siteId, { root: f.dir, db: f.path, media: join(f.dir, 'media') }, f.handle, createDefaultRegistry())
  pool = new SitePool({ cap: 8, dataRoot: f.dir, migrations: loadMigrationsFromDir, install, legacy: () => legacy })
  enableRolesFromInstall(install, f.ctx.siteId)
  setMultisite({ install, pool, dataRoot: f.dir, legacySiteId: f.ctx.siteId, rootDomain: 'skewstone.com' })
})

afterEach(() => {
  setMultisite(null)
  setPrincipalSource(null)
  install.close()
  f.close()
  process.env = { ...env }
})

function siteB() {
  const { siteId, slug } = provisionSite(install, pool, f.dir, { name: 'Harbour', slug: 'harbour', adminIdentityId: f.people.host.id, rootDomain: 'skewstone.com' })
  const ctx = pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' }).ctx()
  const admin = principalOnSite(install, f.people.host.id, siteId)!
  return { siteId, ctx, admin }
}

describe('inviting people onto another site', () => {
  it('a brand-new person gets an account and a role on that site only, then sets a password with the link', () => {
    const b = siteB()
    const r = inviteAndNotify(b.ctx, b.admin, { email: 'Sarah@Example.org', name: 'Sarah', role: 'editor' }) as { user: { id: string; status: string }; existing: boolean; inviteUrl?: string }
    expect(r.existing).toBe(false)
    expect(r.user.status).toBe('invited')
    expect(r.inviteUrl).toMatch(new RegExp(`^${ORIGIN}/invite#token=[\\w-]{20,}$`))
    expect(b.ctx.db.select().from(users).all().find((u) => u.id === r.user.id)?.status).toBe('invited')
    expect(principalOnSite(install, r.user.id, f.ctx.siteId)).toBeNull()
    expect(checkInstallLogin(install, 'sarah@example.org', PASSWORD)).toBeNull()

    const token = r.inviteUrl!.split('#token=')[1]!
    expect(() => acceptSiteInvite(install, token, 'Sarah K', 'short')).toThrow(/12 characters/)
    expect(acceptSiteInvite(install, token, 'Sarah K', PASSWORD)?.name).toBe('Sarah K')
    expect(checkInstallLogin(install, 'sarah@example.org', PASSWORD)?.id).toBe(r.user.id)
    expect(principalOnSite(install, r.user.id, b.siteId)?.role).toBe('editor')
    expect(() => acceptSiteInvite(install, token, 'Again', PASSWORD)).toThrow(/expired or was already used/)
    expect(acceptSiteInvite(install, 'not-a-real-token-at-all', 'X', PASSWORD)).toBeNull()
  })

  it('someone with an account is just given a role there; their password and site #1 role stay', () => {
    const b = siteB()
    const r = inviteAndNotify(b.ctx, b.admin, { email: f.people.editor.email, name: 'ignored', role: 'publisher' }) as { existing: boolean; inviteUrl?: string }
    expect(r.existing).toBe(true)
    expect(r.inviteUrl).toBeUndefined()
    expect(principalOnSite(install, f.people.editor.id, b.siteId)?.role).toBe('publisher')
    expect(principalOnSite(install, f.people.editor.id, f.ctx.siteId)?.role).toBe('editor')
    expect(checkInstallLogin(install, f.people.editor.email, PASSWORD)?.id).toBe(f.people.editor.id)
    expect(() => inviteAndNotify(b.ctx, b.admin, { email: f.people.editor.email, name: 'x', role: 'editor' })).toThrow(/already a user/)
  })

  it('needs users.manage on that site, keeps operators to site #1, and survives a site #1 people change', () => {
    const b = siteB()
    const r = inviteAndNotify(b.ctx, b.admin, { email: 'new@example.org', name: 'New', role: 'editor' }) as { user: { id: string } }
    const editorOnB = { id: r.user.id, role: 'editor' as const, isOperator: false }
    expect(() => inviteAndNotify(b.ctx, editorOnB, { email: 'x@example.org', name: 'X', role: 'editor' })).toThrow()
    expect(() => inviteAndNotify(b.ctx, b.admin, { email: 'op@example.org', name: 'Op', role: 'editor', isOperator: true })).toThrow()
    notifyUsersChanged(f.ctx)
    expect(install.prepare('SELECT role FROM memberships WHERE identity_id = ? AND site_id = ?').get(r.user.id, b.siteId)).toEqual({ role: 'editor' })
  })

  it('role changes and deactivation on that site change real access there only', () => {
    const b = siteB()
    inviteAndNotify(b.ctx, b.admin, { email: f.people.editor.email, name: 'x', role: 'editor' })
    const id = f.people.editor.id
    const session = createInstallSession(install, id).token
    updateUser(b.ctx, b.admin, id, { role: 'publisher' })
    expect(principalOnSite(install, id, b.siteId)?.role).toBe('publisher')
    expect(principalOnSite(install, id, f.ctx.siteId)?.role).toBe('editor')
    updateUser(b.ctx, b.admin, id, { status: 'deactivated' })
    expect(principalOnSite(install, id, b.siteId)).toBeNull()
    expect(principalOnSite(install, id, f.ctx.siteId)?.role).toBe('editor')
    expect(installSessionIdentity(install, session)?.id).toBe(id)
    updateUser(b.ctx, b.admin, id, { status: 'active' })
    expect(principalOnSite(install, id, b.siteId)?.role).toBe('publisher')
    expect(() => updateUser(b.ctx, b.admin, id, { isOperator: true })).toThrow(/site #1/)
  })
})
