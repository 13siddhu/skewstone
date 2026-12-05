// Every install has an install.db: start-up opens it (at SITEBUILDER_INSTALL_DB, or next to the site database) and
// copies the site into it. People's roles are read from it, so sign-in works through it.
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

describe('install.db at start-up', () => {
  it('copies the seeded admin into install.db and the builder signs in through it', async () => {
    const dir = (await import('node:fs')).mkdtempSync(join((await import('node:os')).tmpdir(), 'sb-install-'))
    const installPath = join(dir, 'install.db')
    server = await startServer({ SITEBUILDER_INSTALL_DB: installPath })
    expect(server.logs()).toContain('install.db synced')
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

  it('with no setting, creates install.db next to the site database', async () => {
    server = await startServer()
    const db = new Database(join(server.dir, 'install.db'), { readonly: true })
    try {
      expect(db.prepare('SELECT email FROM identities').all()).toEqual([{ email: ADMIN_EMAIL }])
      expect(db.prepare('SELECT role, status FROM memberships').all()).toEqual([{ role: 'admin', status: 'active' }])
    } finally {
      db.close()
    }
    const c = new Client(server.baseUrl)
    await c.login(ADMIN_EMAIL, PASSWORD)
    expect((await c.get('/auth/me')).body.user).toMatchObject({ email: ADMIN_EMAIL, role: 'admin', isOperator: true })
  })
})
