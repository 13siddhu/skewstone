// Migration 0013 drops users.role and users.is_operator. Before it runs on a site file that still has people, their
// roles are copied into install.db and both files are backed up. Nothing is lost on the way from v0.1.2.
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb } from '../server/db/client'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { ACCESS_DROP_MIGRATION } from '../server/db/migrate'
import { openSiteWithInstall } from '../server/services/install-db'
import { principalOnSite } from '../server/services/multisite/principal'
import { openInstallDb, syncInstallFromSite } from '../server/services/multisite/phase1'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const all = loadMigrationsFromDir()
const before = all.filter((m) => !m.name.endsWith(ACCESS_DROP_MIGRATION))

/** A site file as v0.1.2 left it: every migration but 0013, a site and people with roles in the site file. */
function oldInstall() {
  const dir = mkdtempSync(join(tmpdir(), 'skew-0013-'))
  dirs.push(dir)
  const path = join(dir, 'sitebuilder.db')
  const old = openDb(path, before)
  const at = '2026-12-01T00:00:00Z'
  old.sqlite.prepare("INSERT INTO sites (id, name, primary_domain, settings, created_at) VALUES ('site_one', 'Old charity', 'old.example.org', '{}', ?)").run(at)
  const add = old.sqlite.prepare('INSERT INTO users (id, site_id, email, name, role, is_operator, status, password_hash, created_at) VALUES (?, \'site_one\', ?, ?, ?, ?, ?, \'hash\', ?)')
  add.run('user_admin', 'admin@example.org', 'Admin', 'admin', 1, 'active', at)
  add.run('user_editor', 'editor@example.org', 'Editor', 'editor', 0, 'active', at)
  add.run('user_ops', 'ops@example.org', 'Ops', 'none', 1, 'active', at)
  add.run('user_gone', 'gone@example.org', 'Gone', 'publisher', 0, 'deactivated', at)
  old.sqlite.close()
  return { dir, path }
}

describe('migration 0013: roles move to install.db', () => {
  it('copies every role and the operator flag into install.db, backs both files up, then drops the columns', () => {
    const { dir, path } = oldInstall()
    const h = openSiteWithInstall(path, all)
    const cols = (h.sqlite.prepare("SELECT name FROM pragma_table_info('users')").all() as { name: string }[]).map((c) => c.name)
    expect(cols).not.toContain('role')
    expect(cols).not.toContain('is_operator')
    expect(principalOnSite(h.install, 'user_admin', 'site_one')).toMatchObject({ role: 'admin', isOperator: true })
    expect(principalOnSite(h.install, 'user_editor', 'site_one')).toMatchObject({ role: 'editor', isOperator: false })
    expect(principalOnSite(h.install, 'user_ops', 'site_one')).toMatchObject({ isOperator: true })
    expect(principalOnSite(h.install, 'user_gone', 'site_one')).toBeNull()
    const m = h.install.prepare("SELECT role, status FROM memberships WHERE identity_id = 'user_gone'").get()
    expect(m).toEqual({ role: 'publisher', status: 'removed' })
    expect(h.install.prepare("SELECT 1 FROM memberships WHERE identity_id = 'user_ops'").get()).toBeUndefined()
    const backups = readdirSync(dir).filter((f) => f.includes('.pre-0013-'))
    expect(backups.filter((f) => f.startsWith('sitebuilder.db')).length).toBe(1)
    expect(backups.filter((f) => f.startsWith('install.db')).length).toBe(1)
    // The site backup still has the old columns: a rollback point.
    const bak = new Database(join(dir, backups.find((f) => f.startsWith('sitebuilder.db'))!), { readonly: true })
    expect(bak.prepare("SELECT role FROM users WHERE id = 'user_editor'").get()).toEqual({ role: 'editor' })
    bak.close()
    h.install.close()
    h.sqlite.close()
  })

  it('keeps what install.db already says, and a second start changes nothing and makes no new backup', () => {
    const { dir, path } = oldInstall()
    // install.db was already filled in (as by v0.1.3): the editor was promoted there.
    const pre = openDb(path, before)
    const install = openInstallDb(join(dir, 'install.db'))
    
    syncInstallFromSite(pre.sqlite, install, { skipSessions: true })
    install.prepare("UPDATE memberships SET role = 'admin' WHERE identity_id = 'user_editor'").run()
    pre.sqlite.close()
    install.close()
    const first = openSiteWithInstall(path, all)
    expect(principalOnSite(first.install, 'user_editor', 'site_one')).toMatchObject({ role: 'admin' })
    first.install.close()
    first.sqlite.close()
    const count = () => readdirSync(dir).filter((f) => f.includes('.pre-0013-')).length
    const n = count()
    const second = openSiteWithInstall(path, all)
    expect(principalOnSite(second.install, 'user_editor', 'site_one')).toMatchObject({ role: 'admin' })
    second.install.close()
    second.sqlite.close()
    expect(count()).toBe(n)
  })

  it('refuses to drop the columns when a file with people is opened without an install.db', () => {
    const { path } = oldInstall()
    expect(() => openDb(path, all)).toThrow(/openSiteWithInstall/)
    const cols = new Database(path, { readonly: true })
    expect(cols.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'role'").get()).toBeTruthy()
    cols.close()
    expect(existsSync(path)).toBe(true)
  })

  it('migrates an empty file straight through', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skew-0013-'))
    dirs.push(dir)
    const h = openDb(join(dir, 'sitebuilder.db'), all)
    expect(h.sqlite.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'role'").get()).toBeUndefined()
    h.sqlite.close()
  })
})
