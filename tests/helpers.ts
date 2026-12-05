import { openDb } from '../server/db/client'
import { linkInstall } from '../server/services/install-db'
import { openInstallDb } from '../server/services/multisite/phase1'
import { loadMigrationsFromDir } from '../server/db/migrations-fs'
import { createDefaultRegistry } from '../shared/blocks/registry'
import { createUser } from '../server/services/auth'
import type { ActingAs, ServiceCtx } from '../server/services/context'
import { STARTER_TEMPLATES } from '../server/services/seed-data'
import { createSite } from '../server/services/site'
import { SiteRuntime } from '../server/services/site-runtime'
import { createTemplate } from '../server/services/templates'
import { media, sites } from '../server/db/schema'
import { eq } from 'drizzle-orm'

export class Clock {
  constructor(public t = Date.parse('2026-11-17T00:00:00Z')) {}
  now = () => new Date(this.t)
  advance(ms: number) {
    this.t += ms
  }
}

const migrations = loadMigrationsFromDir()

export function setup(_opts: { selfApproval?: boolean } = {}) {
  const clock = new Clock()
  const { db, sqlite } = openDb(':memory:', migrations)
  // Every install has an install.db; people's access lives there.
  const install = openInstallDb(':memory:')
  linkInstall(db, install)
  const registry = createDefaultRegistry()
  const siteId = createSite({ db, registry, now: clock.now }, { name: 'Test charity' })
  const runtime = new SiteRuntime(siteId, { db: ':memory:', media: '.data/media', root: '.data' }, { db, sqlite }, registry)
  const ctx: ServiceCtx = runtime.ctx(clock.now)
  const mk = (role: 'publisher' | 'editor' | 'admin', name: string): ActingAs => {
    const { user } = createUser(ctx, { email: `${name}@example.org`, name, role, password: 'a-long-test-password' })
    return { id: user.id, role: user.role, isOperator: false }
  }
  const publisher = mk('publisher', 'pat')
  const editor = mk('editor', 'asha')
  const editor2 = mk('editor', 'sam')
  // Priya was the approver; approvers became admins (migration 0010). A second admin, for "someone else" checks.
  const admin2 = mk('admin', 'priya')
  const admin = mk('admin', 'spencer')
  for (const [key, rules] of Object.entries(STARTER_TEMPLATES)) createTemplate(ctx, key, rules, admin.id)
  // The fixed sample ids used across the tests stand for photos and a video already in the library.
  for (const [id, kind, mime] of [['med_00000000000000000000000001', 'image', 'image/jpeg'], ['med_00000000000000000000000002', 'video', 'video/mp4']] as const) {
    db.insert(media).values({ id, siteId, kind, filename: `${id}.${kind === 'video' ? 'mp4' : 'jpg'}`, mime, bytes: 1000, width: 1920, height: 1080, sha256: id, alt: 'A dog', status: 'ready', uploadedBy: admin.id, createdAt: clock.now().toISOString() }).run()
  }
  return { ctx, runtime, clock, sqlite, install, publisher, editor, editor2, admin2, admin }
}

export const IMG = { media: 'med_00000000000000000000000001', alt: 'A dog' }
export const EMB = 'emb_00000000000000000000000001'
