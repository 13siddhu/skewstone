import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { runMigrations } from '../server/db/migrate'
import { openInstallDb } from '../server/services/multisite/phase1'

const FILE = '0015_user_totp.sql'

describe('migration 0015 user totp', () => {
  it('adds a nullable totp column on users, and runs once', () => {
    const all = loadMigrationsFromDir()
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, all.filter((m) => m.name < FILE))
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([FILE])
    const col = (sqlite.prepare("PRAGMA table_info('users')").all() as { name: string; notnull: number }[]).find((c) => c.name === 'totp')
    expect(col).toBeTruthy()
    expect(col!.notnull).toBe(0)
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([])
    sqlite.close()
  })

  it('adds the same nullable column on install.db identities', () => {
    const install = openInstallDb(':memory:')
    const col = (install.prepare("PRAGMA table_info('identities')").all() as { name: string; notnull: number }[]).find((c) => c.name === 'totp')
    expect(col).toBeTruthy()
    expect(col!.notnull).toBe(0)
    install.close()
  })
})
