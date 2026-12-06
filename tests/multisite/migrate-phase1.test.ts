// Gate test 8 (docs/multisite-scoping.md, ADR 0021): phase 1 of multisite. Today's single-site database is copied into
// a new install.db (identities, memberships, the site, its primary domain, sessions and open invite/reset tokens).
// The site's own file is only read: its tables are unchanged byte for byte, re-running changes nothing, and the old
// single-site code path still opens and uses the database. Until phase 2 the site file stays the authority.
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb } from '../../server/db/client'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { checkLogin, getSessionUser } from '../../server/services/auth'
import { getPage } from '../../server/services/pages'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { normaliseHostname, openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { PASSWORD, singleSiteFixture, tableHashes, type SiteFixture } from './fixture'

const open: SiteFixture[] = []
const installs: Database.Database[] = []
afterEach(() => {
  for (const db of installs.splice(0)) db.close()
  for (const f of open.splice(0)) f.close()
})

function fixture(opts?: Parameters<typeof singleSiteFixture>[0]) {
  const f = singleSiteFixture(opts)
  open.push(f)
  return f
}
/** The fixture's install.db: its people were written there as they were created, as on a real install. */
function install(f: SiteFixture) {
  return f.install
}
const NOW = () => new Date('2026-12-02T10:00:00Z')
const rows = (db: Database.Database, sql: string, ...args: unknown[]) => db.prepare(sql).all(...args) as Record<string, any>[]

describe('phase 1: install.db from a single-site database', () => {
  it('creates install.db with the tables the ADRs list (0021, and backup_runs from 0028)', () => {
    const f = fixture()
    const db = install(f)
    const tables = rows(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '__migrations' ORDER BY name").map((r) => r.name)
    expect(tables).toEqual(['audit_events', 'auth_tokens', 'backup_runs', 'domains', 'identities', 'install_settings', 'memberships', 'schema_versions', 'sessions', 'sites', 'slug_tombstones', 'trusted_keys'])
  })

  it('copies every person into identities with the same id, a lowercase email and the password hash', () => {
    const f = fixture()
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    const ids = rows(db, 'SELECT * FROM identities ORDER BY email')
    expect(ids.map((i) => i.email)).toEqual(['asha@example.org', 'kate@example.org', 'new@example.org', 'noc@host.example', 'old@example.org', 'spencer@example.org'])
    const site = rows(f.handle.sqlite, 'SELECT id, email, password_hash AS hash, status FROM users')
    for (const u of site) {
      const i = ids.find((x) => x.id === u.id)!
      expect(i, u.email).toBeTruthy()
      expect(i.email).toBe(u.email.toLowerCase())
      expect(i.password_hash).toBe(u.hash)
      expect(i.status).toBe(u.status)
      expect(i.platform_operator).toBe(u.email === 'noc@host.example' ? 1 : 0)
    }
  })

  it('gives each person a membership with their role on site #1; an operator-only account is a platform operator with no membership', () => {
    const f = fixture()
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    const m = Object.fromEntries(rows(db, 'SELECT identity_id AS id, site_id AS site, role, status FROM memberships').map((r) => [r.id, r]))
    expect(m[f.people.admin.id]).toMatchObject({ site: f.ctx.siteId, role: 'admin', status: 'active' })
    expect(m[f.people.editor.id]).toMatchObject({ role: 'editor', status: 'active' })
    expect(m[f.people.publisher.id]).toMatchObject({ role: 'publisher', status: 'active' })
    expect(m[f.people.invited.id]).toMatchObject({ role: 'publisher', status: 'invited' })
    expect(m[f.people.gone.id]).toMatchObject({ role: 'editor', status: 'removed' })
    expect(m[f.people.host.id]).toBeUndefined()
    expect(rows(db, 'SELECT platform_operator AS op FROM identities WHERE id = ?', f.people.host.id)[0]!.op).toBe(1)
  })

  it('records the site as site #1 on its legacy storage, with its primary domain as the active primary domain', () => {
    const f = fixture({ primaryDomain: 'Riverside.Example.ORG.' })
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    expect(rows(db, 'SELECT id, slug, name, status, storage_ref, primary_host FROM sites')).toEqual([
      { id: f.ctx.siteId, slug: 'riverside-community-pantry', name: 'Riverside Community Pantry', status: 'active', storage_ref: 'legacy', primary_host: 'riverside.example.org' },
    ])
    expect(rows(db, 'SELECT site_id, hostname, kind, role, status FROM domains')).toEqual([{ site_id: f.ctx.siteId, hostname: 'riverside.example.org', kind: 'custom', role: 'primary', status: 'active' }])
    const v = rows(db, 'SELECT site_id, schema_version FROM schema_versions')
    expect(v).toEqual([{ site_id: f.ctx.siteId, schema_version: loadMigrationsFromDir().map((x) => x.name).sort().at(-1) }])
  })

  it('a site with no primary domain gets no domain row', () => {
    const f = fixture({ primaryDomain: null })
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    expect(rows(db, 'SELECT * FROM domains')).toEqual([])
    expect(rows(db, 'SELECT primary_host FROM sites')[0]!.primary_host).toBeNull()
  })

  it('copies sessions (hashes only, so nobody is signed out) and open invite and reset tokens, naming the site', () => {
    const f = fixture()
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    const s = rows(f.handle.sqlite, 'SELECT id, user_id, expires_at FROM sessions')
    expect(rows(db, 'SELECT id, identity_id AS user_id, expires_at FROM sessions')).toEqual(s)
    const tokens = rows(db, 'SELECT identity_id, site_id, purpose FROM auth_tokens')
    expect(tokens).toContainEqual({ identity_id: f.people.invited.id, site_id: f.ctx.siteId, purpose: 'invite' })
  })

  it('only reads the site database: every site table is unchanged byte for byte', () => {
    const f = fixture()
    const before = tableHashes(f.handle.sqlite)
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    expect(tableHashes(f.handle.sqlite)).toEqual(before)
  })

  it('works from a read-only handle on the site file', () => {
    const f = fixture()
    const ro = new Database(f.path, { readonly: true, fileMustExist: true })
    try {
      const db = install(f)
      expect(syncInstallFromSite(ro, db, { now: NOW }).siteId).toBe(f.ctx.siteId)
    } finally {
      ro.close()
    }
  })

  it('running it again changes nothing', () => {
    const f = fixture()
    const db = install(f)
    const first = syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    expect(first.changed).toMatchObject({ identities: 0, memberships: 0 })
    const after = tableHashes(db)
    const second = syncInstallFromSite(f.handle.sqlite, db, { now: () => new Date('2026-12-03T10:00:00Z') })
    expect(Object.values(second.changed).every((n) => n === 0)).toBe(true)
    expect(tableHashes(db)).toEqual(after)
    // Opening install.db again does not re-run its migrations either.
    const again = openInstallDb(`${f.dir}/install.db`)
    installs.push(again)
    expect(tableHashes(again)).toEqual(after)
  })

  it('on later runs keeps install.db as the authority for access, and picks up sessions and the schema version', () => {
    const f = fixture()
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    // install.db is the authority: a change there stays put when the site is copied again.
    db.prepare("UPDATE memberships SET role = 'admin' WHERE identity_id = ?").run(f.people.editor.id)
    const r = syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    expect(r.changed.memberships).toBe(0)
    expect(rows(db, 'SELECT role FROM memberships WHERE identity_id = ?', f.people.editor.id)[0]!.role).toBe('admin')
    // A logout on the old path ends the copied session too; a newer site schema moves schema_versions on.
    f.handle.sqlite.prepare('DELETE FROM sessions').run()
    f.handle.sqlite.prepare('INSERT INTO __migrations (name, applied_at) VALUES (?, ?)').run('9999_later.sql', '2026-12-03T00:00:00Z')
    const later = syncInstallFromSite(f.handle.sqlite, db, { now: () => new Date('2026-12-03T10:00:00Z') })
    expect(later.changed).toMatchObject({ sessions: 1, schema_versions: 1 })
    expect(rows(db, 'SELECT schema_version, migrated_at FROM schema_versions')).toEqual([{ schema_version: '9999_later.sql', migrated_at: '2026-12-03T10:00:00.000Z' }])
  })

  it('the old single-site code path still opens the migrated database and works', () => {
    const f = fixture()
    const db = install(f)
    syncInstallFromSite(f.handle.sqlite, db, { now: NOW })
    f.handle.sqlite.close()
    const reopened = openDb(f.path, loadMigrationsFromDir())
    f.handle = reopened
    const ctx = { ...f.ctx, db: reopened.db, registry: createDefaultRegistry() }
    expect(getPage(ctx, f.pageId).page.title).toBe('Give food')
    expect(checkLogin(ctx, 'asha@example.org', PASSWORD)?.id).toBe(f.people.editor.id)
    expect(getSessionUser(ctx, f.sessionToken)?.id).toBe(f.people.editor.id)
  })
})

describe('hostname normalisation (used for the primary domain)', () => {
  it('lowercases, drops a trailing dot and a port, and turns unicode into punycode', () => {
    expect(normaliseHostname('Riverside.Example.ORG.')).toBe('riverside.example.org')
    expect(normaliseHostname('riverside.example.org:443')).toBe('riverside.example.org')
    expect(normaliseHostname('bücher.example')).toBe('xn--bcher-kva.example')
  })

  it('refuses IP literals, empty values and anything that is not a hostname', () => {
    for (const bad of ['', ' ', '127.0.0.1', '[::1]', 'http://x.example', 'a b.example', 'localhost']) expect(normaliseHostname(bad), bad).toBeNull()
  })
})
