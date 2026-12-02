// Migration 0008: agent changes no longer wait for a person, and the always-allow switch is gone.
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { runMigrations } from '../server/db/migrate'

const FILE = '0008_agent_changes_no_review.sql'

/** Insert a row with a plausible value for every NOT NULL column that has no default, then apply overrides. */
function insert(sqlite: Database.Database, table: string, overrides: Record<string, unknown>) {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number; dflt_value: unknown }[]
  const row: Record<string, unknown> = {}
  for (const c of cols) {
    if (c.name in overrides) row[c.name] = overrides[c.name]
    else if (c.notnull && c.dflt_value === null) row[c.name] = /INT|BOOL/i.test(c.type) ? 0 : /JSON/i.test(c.type) ? '[]' : 'x'
  }
  const names = Object.keys(row)
  sqlite.prepare(`INSERT INTO ${table} (${names.map((n) => `"${n}"`).join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...Object.values(row))
}

describe('migration 0008 agent changes without review', () => {
  it('moves changes waiting in "review" back to "open", and clears every always-allow switch', () => {
    const all = loadMigrationsFromDir()
    expect(all.map((m) => m.name)).toContain(FILE)
    const sqlite = new Database(':memory:')
    sqlite.pragma('foreign_keys = OFF')
    runMigrations(sqlite, all.filter((m) => m.name < FILE))
    insert(sqlite, 'agent_tokens', { id: 'tok_a', secret_hash: 'h1', always_allow_until: '2099-01-01T00:00:00.000Z', always_allow_permanent: 0 })
    insert(sqlite, 'agent_tokens', { id: 'tok_b', secret_hash: 'h2', always_allow_permanent: 1 })
    insert(sqlite, 'agent_changes', { id: 'chg_review', token_id: 'tok_a', status: 'review' })
    insert(sqlite, 'agent_changes', { id: 'chg_published', token_id: 'tok_a', status: 'published' })
    insert(sqlite, 'agent_changes', { id: 'chg_open', token_id: 'tok_b', status: 'open' })

    expect(runMigrations(sqlite, all)).toEqual([FILE])

    const status = (id: string) => (sqlite.prepare('SELECT status FROM agent_changes WHERE id = ?').get(id) as { status: string }).status
    expect(status('chg_review')).toBe('open')
    expect(status('chg_published')).toBe('published')
    expect(status('chg_open')).toBe('open')
    const tokens = sqlite.prepare('SELECT always_allow_until AS until, always_allow_permanent AS permanent FROM agent_tokens').all()
    expect(tokens).toEqual([{ until: null, permanent: 0 }, { until: null, permanent: 0 }])
    // Running again is a no-op.
    expect(runMigrations(sqlite, all)).toEqual([])
  })
})
