// Build the immutable Riverside Community Pantry snapshot for the public demo. The content lives in demo-riverside.ts.
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../shared/demo'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { openDb, type DbHandle } from '../db/client'
import { loadMigrationsFromDir } from '../db/migrations-fs'
import { createUser } from './auth'
import type { ActingAs, ServiceCtx } from './context'
import { assertCurrentLink, chmodGoldenReadOnly, writeGoldenChecksum } from './demo-sandbox'
import { RIVERSIDE_NAME, seedRiverside } from './demo-riverside'
import { createSite } from './site'

export async function buildDemoGolden(demoRoot: string, opts: { readOnly?: boolean } = {}): Promise<string> {
  if (process.env.SITEBUILDER_DEMO_MODE === '1') throw new Error('Build the golden snapshot with SITEBUILDER_DEMO_MODE unset.')
  const golden = join(demoRoot, 'golden')
  rmSync(golden, { recursive: true, force: true })
  mkdirSync(golden, { recursive: true })
  const mediaDir = join(golden, 'media')
  const siteRoot = join(golden, 'site')
  mkdirSync(mediaDir, { recursive: true })
  mkdirSync(siteRoot, { recursive: true })

  const handle: DbHandle = openDb(join(golden, 'sitebuilder.db'), loadMigrationsFromDir())
  const { db, sqlite } = handle
  const registry = createDefaultRegistry()
  const now = () => new Date()
  const siteId = createSite(
    { db, registry, now },
    {
      name: RIVERSIDE_NAME,
      primaryDomain: 'demo.skewstone.com',
      settings: { seo: { allowIndexing: false, robotsTxt: 'User-agent: *\nDisallow: /\n' } },
    },
  )
  const ctx: ServiceCtx = { db, siteId, registry, now }
  const { user } = createUser(ctx, { email: DEMO_EMAIL, name: 'Pantry team', role: 'admin', password: DEMO_PASSWORD })
  const actor: ActingAs = { id: user.id, role: user.role, isOperator: false }
  await seedRiverside(ctx, actor, { mediaDir, siteRoot })

  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  sqlite.close()
  rmSync(join(golden, 'sitebuilder.db-wal'), { force: true })
  rmSync(join(golden, 'sitebuilder.db-shm'), { force: true })
  assertCurrentLink(golden)
  writeGoldenChecksum(golden)
  if (opts.readOnly) chmodGoldenReadOnly(golden)
  return golden
}
