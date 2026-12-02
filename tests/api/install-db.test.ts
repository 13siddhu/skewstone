// Multisite phase 1 over the built server: with SITEBUILDER_INSTALL_DB set, start-up copies the site into install.db,
// and the builder still runs on the single-site path (sign-in, sessions). A bad path is logged, never fatal.
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from './client'
import { ADMIN_EMAIL, PASSWORD, startServer, type TestServer } from './server'

let server: TestServer | undefined
afterEach(async () => {
  await server?.stop()
  server = undefined
})

describe('install.db at start-up (multisite phase 1)', () => {
  it('copies the seeded admin into install.db and the builder still signs in on the old path', async () => {
    const dir = (await import('node:fs')).mkdtempSync(join((await import('node:os')).tmpdir(), 'sb-install-'))
    const installPath = join(dir, 'install.db')
    server = await startServer({ SITEBUILDER_INSTALL_DB: installPath })
    expect(server.logs()).toContain('install.db synced (multisite phase 1)')
    const db = new Database(installPath, { readonly: true })
    try {
      const ids = db.prepare('SELECT email, platform_operator FROM identities').all()
      expect(ids).toEqual([{ email: ADMIN_EMAIL, platform_operator: 1 }])
      expect(db.prepare('SELECT role, status FROM memberships').all()).toEqual([{ role: 'admin', status: 'active' }])
      expect(db.prepare('SELECT storage_ref FROM sites').all()).toEqual([{ storage_ref: 'legacy' }])
    } finally {
      db.close()
    }
    const c = new Client(server.baseUrl)
    await c.login(ADMIN_EMAIL, PASSWORD)
    expect((await c.get('/auth/me')).body.user.email).toBe(ADMIN_EMAIL)
  })

  it('an install.db it cannot open is logged and the builder starts anyway', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs')
    const dir = mkdtempSync(join((await import('node:os')).tmpdir(), 'sb-install-'))
    writeFileSync(join(dir, 'a-file'), 'not a directory')
    server = await startServer({ SITEBUILDER_INSTALL_DB: join(dir, 'a-file', 'install.db') })
    expect(server.logs()).toContain('install.db sync failed')
    const c = new Client(server.baseUrl)
    await c.login(ADMIN_EMAIL, PASSWORD)
    expect((await c.get('/auth/me')).status).toBe(200)
  })
})
