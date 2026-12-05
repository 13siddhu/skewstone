// Multisite stage 2 (ADR 0025): first half of gate test 1. Two SiteRuntimes, each over its own database file, in one
// process, do not see each other's pages. Publishing, plugins and the edge are later stages.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openSiteWithInstall } from '../../server/services/install-db'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { createUser } from '../../server/services/auth'
import type { ActingAs } from '../../server/services/context'
import { createPage, getPage } from '../../server/services/pages'
import { STARTER_TEMPLATES } from '../../server/services/seed-data'
import { createSite } from '../../server/services/site'
import { SiteRuntime } from '../../server/services/site-runtime'
import { createTemplate } from '../../server/services/templates'
import { createDefaultRegistry } from '../../shared/blocks/registry'

const migrations = loadMigrationsFromDir()
const dirs: string[] = []
const runtimes: SiteRuntime[] = []
afterEach(() => {
  for (const rt of runtimes.splice(0)) rt.handle.sqlite.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function runtime(label: string): { runtime: SiteRuntime; actor: ActingAs; template: string } {
  const dir = mkdtempSync(join(tmpdir(), `sb-iso-${label}-`))
  dirs.push(dir)
  const now = () => new Date('2026-12-03T00:00:00Z')
  const handle = openSiteWithInstall(join(dir, 'site.db'), migrations)
  const registry = createDefaultRegistry()
  const siteId = createSite({ db: handle.db, registry, now }, { name: label })
  const rt = new SiteRuntime(siteId, { db: join(dir, 'site.db'), media: join(dir, 'media'), root: dir }, handle, registry)
  runtimes.push(rt)
  const ctx = rt.ctx(now)
  const { user } = createUser(ctx, { email: `${label}@example.org`, name: label, role: 'admin', password: 'a-long-test-password' })
  const actor: ActingAs = { id: user.id, role: user.role, isOperator: false }
  const [key, rules] = Object.entries(STARTER_TEMPLATES)[0]!
  createTemplate(ctx, key, rules, actor.id)
  return { runtime: rt, actor, template: key }
}

describe('multisite isolation (gate test 1, first half)', () => {
  it('a page id from site A is not found through site B, and the same slug can exist on both', () => {
    const a = runtime('alpha')
    const b = runtime('bravo')
    const t = new Date('2026-12-03T00:00:00Z')
    const created = createPage(a.runtime.ctx(() => t), a.actor, { title: 'Home', template: a.template, slug: 'home' })
    expect(created.page.siteId).toBe(a.runtime.siteId)
    expect(() => getPage(b.runtime.ctx(() => t), created.page.id)).toThrow()
    const onB = createPage(b.runtime.ctx(() => new Date('2026-12-03T00:00:01Z')), b.actor, {
      title: 'Home',
      template: b.template,
      slug: 'home',
    })
    expect(onB.page.id).not.toBe(created.page.id)
    expect(onB.page.siteId).toBe(b.runtime.siteId)
    expect(getPage(a.runtime.ctx(() => t), created.page.id).page.id).toBe(created.page.id)
  })
})
