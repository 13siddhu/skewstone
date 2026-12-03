// Migration 0010: the role ladder is Operator (flag) > Admin > Editor > Publisher. Every approver, active or still
// invited, becomes an admin. Editors, admins and operator-only accounts keep their role (Spencer, 2 Dec 2026).
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { runMigrations } from '../server/db/migrate'

const FILE = '0010_role_ladder.sql'

function insertUser(sqlite: Database.Database, id: string, role: string, status: string, isOperator = 0) {
  const cols = sqlite.prepare('PRAGMA table_info(users)').all() as { name: string; type: string; notnull: number; dflt_value: unknown }[]
  const over: Record<string, unknown> = { id, role, status, email: `${id}@example.org`, is_operator: isOperator }
  const row: Record<string, unknown> = {}
  for (const c of cols) {
    if (c.name in over) row[c.name] = over[c.name]
    else if (c.notnull && c.dflt_value === null) row[c.name] = /INT|BOOL/i.test(c.type) ? 0 : 'x'
  }
  const names = Object.keys(row)
  sqlite.prepare(`INSERT INTO users (${names.map((n) => `"${n}"`).join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...Object.values(row))
}

describe('migration 0010 role ladder', () => {
  it('makes every approver an admin (active and invited), and leaves the other roles alone', () => {
    const all = loadMigrationsFromDir()
    expect(all.map((m) => m.name)).toContain(FILE)
    const sqlite = new Database(':memory:')
    sqlite.pragma('foreign_keys = OFF')
    runMigrations(sqlite, all.filter((m) => m.name < FILE))
    insertUser(sqlite, 'usr_approver', 'approver', 'active')
    insertUser(sqlite, 'usr_invited_approver', 'approver', 'invited')
    insertUser(sqlite, 'usr_gone_approver', 'approver', 'deactivated')
    insertUser(sqlite, 'usr_editor', 'editor', 'active')
    insertUser(sqlite, 'usr_invited_editor', 'editor', 'invited')
    insertUser(sqlite, 'usr_admin', 'admin', 'active')
    insertUser(sqlite, 'usr_host', 'none', 'active', 1)

    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([FILE])

    const roles = Object.fromEntries((sqlite.prepare('SELECT id, role, is_operator AS op FROM users ORDER BY id').all() as { id: string; role: string; op: number }[]).map((u) => [u.id, `${u.role}${u.op ? '+operator' : ''}`]))
    expect(roles).toEqual({
      usr_admin: 'admin',
      usr_approver: 'admin',
      usr_editor: 'editor',
      usr_gone_approver: 'admin',
      usr_host: 'none+operator',
      usr_invited_approver: 'admin',
      usr_invited_editor: 'editor',
    })
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'approver'").get()).toEqual({ n: 0 })
    expect(runMigrations(sqlite, all.filter((m) => m.name <= FILE))).toEqual([])
  })
})
