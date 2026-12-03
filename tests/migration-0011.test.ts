import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { runMigrations } from '../server/db/migrate'

const FILE = '0011_preview_links.sql'

describe('migration 0011 preview links', () => {
  it('adds the preview_links table with a unique secret hash, and runs once', () => {
    const all = loadMigrationsFromDir()
    const sqlite = new Database(':memory:')
    runMigrations(sqlite, all.filter((m) => m.name < FILE))
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([FILE])
    const cols = (sqlite.prepare("PRAGMA table_info('preview_links')").all() as { name: string }[]).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['secret_hash', 'prefix', 'subject_type', 'subject_id', 'pinned', 'expires_at', 'revoked_at', 'view_count']))
    expect(cols).not.toContain('secret')
    const idx = sqlite.prepare("SELECT name, \"unique\" AS u FROM pragma_index_list('preview_links')").all() as { name: string; u: number }[]
    expect(idx.find((i) => i.name === 'preview_links_secret_hash')?.u).toBe(1)
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([])
  })
})
