import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { runMigrations } from '../server/db/migrate'

const FILE = '0012_component_settings.sql'

describe('migration 0012 component settings', () => {
  it('adds the component_settings table keyed by site and type, and runs once', () => {
    const all = loadMigrationsFromDir()
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, all.filter((m) => m.name < FILE))
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([FILE])
    const cols = (sqlite.prepare("PRAGMA table_info('component_settings')").all() as { name: string; pk: number }[])
    expect(cols.map((c) => c.name)).toEqual(['site_id', 'type', 'css', 'defaults', 'updated_at', 'updated_by'])
    expect(cols.filter((c) => c.pk).map((c) => c.name)).toEqual(['site_id', 'type'])
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([])
  })
})
