// A fixture of today's single-site database, built with the current schema and the real services, in a temp file.
// Used by the multisite gate tests (ADR 0021, docs/multisite-scoping.md).
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { openDb, type DbHandle } from '../../server/db/client'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb } from '../../server/services/multisite/phase1'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { users } from '../../server/db/schema'
import { writeAccess, syncPeople } from '../../server/services/people-access'
import { createAuthToken, createSession, createUser } from '../../server/services/auth'
import type { ActingAs, ServiceCtx } from '../../server/services/context'
import { applyPageOps, createPage } from '../../server/services/pages'
import { STARTER_TEMPLATES } from '../../server/services/seed-data'
import { updateSettings } from '../../server/services/settings'
import { createSite } from '../../server/services/site'
import { createTemplate } from '../../server/services/templates'
import { inviteUser } from '../../server/services/users'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { richTextFromParagraphs } from '../../shared/richtext'

export const PASSWORD = 'a-long-test-password'

export interface SiteFixture {
  dir: string
  path: string
  handle: DbHandle
  install: Database.Database
  ctx: ServiceCtx
  people: Record<'admin' | 'editor' | 'publisher' | 'host' | 'invited' | 'gone', { id: string; email: string }>
  pageId: string
  sessionToken: string
  close(): void
}

/** Today's install: one site, one database file, a person of every kind, a live session, an open invite and a page. */
export function singleSiteFixture(opts: { primaryDomain?: string | null } = {}): SiteFixture {
  const dir = mkdtempSync(join(tmpdir(), 'sb-multisite-'))
  const path = join(dir, 'sitebuilder.db')
  const handle = openDb(path, loadMigrationsFromDir())
  // People's access is written to the install.db next to the site file, as on a real install.
  const install = openInstallDb(join(dir, 'install.db'))
  linkInstall(handle.db, install)
  let t = Date.parse('2026-12-02T09:00:00Z')
  const now = () => new Date((t += 1000))
  const registry = createDefaultRegistry()
  const siteId = createSite({ db: handle.db, registry, now }, { name: 'Riverside Community Pantry' })
  const ctx: ServiceCtx = { db: handle.db, siteId, registry, now }
  const mk = (email: string, name: string, role: 'admin' | 'editor' | 'publisher' | 'none', isOperator = false) => {
    const { user } = createUser(ctx, { email, name, role, isOperator, password: PASSWORD })
    return { id: user.id, email: user.email }
  }
  const admin = mk('Spencer@Example.org', 'Spencer', 'admin')
  const editor = mk('asha@example.org', 'Asha', 'editor')
  const publisher = mk('kate@example.org', 'Kate', 'publisher')
  const host = mk('noc@host.example', 'NOC', 'none', true)
  const gone = mk('old@example.org', 'Old', 'editor')
  handle.db.update(users).set({ status: 'deactivated' }).where(eq(users.id, gone.id)).run()
  syncPeople(ctx)
  writeAccess(ctx, gone.id, { status: 'deactivated' })
  const adminActor: ActingAs = { id: admin.id, role: 'admin', isOperator: false }
  const invited = inviteUser(ctx, { ...adminActor, isOperator: true }, { email: 'new@example.org', name: 'New', role: 'publisher' }).user
  createAuthToken(ctx, invited.id, 'invite', 7 * 24 * 3600_000)
  for (const [key, rules] of Object.entries(STARTER_TEMPLATES)) createTemplate(ctx, key, rules, admin.id)
  if (opts.primaryDomain !== null) updateSettings(ctx, adminActor, { primaryDomain: opts.primaryDomain ?? 'riverside.example.org' })
  const { page } = createPage(ctx, adminActor, { title: 'Give food', template: 'standard' })
  applyPageOps(ctx, adminActor, page.id, 0, [{ op: 'add_block', block: { type: 'RichText', props: { content: richTextFromParagraphs(['Every tin helps.']) } } }])
  const session = createSession(ctx, editor.id)
  return {
    dir,
    path,
    handle,
    install,
    ctx,
    people: { admin, editor, publisher, host, invited: { id: invited.id, email: invited.email }, gone },
    pageId: page.id,
    sessionToken: session.token,
    close() {
      install.close()
      handle.sqlite.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** A stable hash of every row of every table (the "byte for byte" check, independent of page layout in the file). */
export function tableHashes(sqlite: Database.Database): Record<string, string> {
  const tables = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name)
  const out: Record<string, string> = {}
  for (const name of tables) {
    const rows = sqlite.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).raw().all()
    out[name] = createHash('sha256').update(JSON.stringify(rows, (_k, v) => (Buffer.isBuffer(v) ? v.toString('base64') : v))).digest('hex')
  }
  return out
}
