// Build the immutable public-demo snapshot: a whole multisite install. Site #1 is the Riverside Community Pantry (in
// the classic sandbox layout: sitebuilder.db, media, site), install.db holds the demo person and the site list, and
// the second site, Lumenvale Group (a corporate site with a news section), lives under sites/<id>/ with
// demo.skewstone.com as its confirmed primary address. Each visitor's sandbox is a copy of all of it, and the demo
// person is the install's operator there, so both sites appear in the switcher. Content: demo-riverside.ts and
// demo-corporate.ts.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../shared/demo'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { openDb, type DbHandle } from '../db/client'
import { loadMigrationsFromDir } from '../db/migrations-fs'
import { createUser } from './auth'
import type { ActingAs, ServiceCtx } from './context'
import { CORPORATE_NAME, CORPORATE_SLUG, seedCorporate } from './demo-corporate'
import { assertCurrentLink, chmodGoldenReadOnly, writeGoldenChecksum } from './demo-sandbox'
import { RIVERSIDE_NAME, seedRiverside } from './demo-riverside'
import { addCustomDomain, confirmDomain } from './multisite/domains'
import { linkInstall } from './install-db'
import { openInstallDb, syncInstallFromSite } from './multisite/phase1'
import { v2SitePaths } from './multisite/site-paths'
import { provisionSite } from './multisite/sites'
import { setMultisite, useMultisite } from './multisite/state'
import { createSite } from './site'
import { SitePool } from './site-pool'

export const DEMO_ROOT_DOMAIN = 'skewstone.com'
export const DEMO_RIVERSIDE_HOST = 'riverside.skewstone.com'
export const DEMO_CORPORATE_HOST = 'demo.skewstone.com'
export const DEMO_ADMIN_ORIGIN = 'https://demo-admin.skewstone.com'

export interface DemoGoldenHost {
  host: string
  /** Directory (relative to a sandbox or the golden) whose `current` link holds the published site. */
  siteDir: string
  /** Directory (relative to a sandbox or the golden) holding the site's media. */
  mediaDir: string
}

/** The nginx `map` bodies for the demo edge: which sandbox directory serves each public host. */
export function demoHostMaps(hosts: DemoGoldenHost[]): { site: string; media: string } {
  const line = (host: string, value: string) => `${host} ${value};\n`
  return {
    site: hosts.map((h) => line(h.host, h.siteDir)).join(''),
    media: hosts.map((h) => line(h.host, h.mediaDir)).join(''),
  }
}

function dropWal(path: string) {
  rmSync(`${path}-wal`, { force: true })
  rmSync(`${path}-shm`, { force: true })
}

export async function buildDemoGolden(demoRoot: string, opts: { readOnly?: boolean; now?: () => Date } = {}): Promise<string> {
  if (process.env.SITEBUILDER_DEMO_MODE === '1') throw new Error('Build the golden snapshot with SITEBUILDER_DEMO_MODE unset.')
  if (useMultisite()) throw new Error('Build the golden snapshot in its own process, not inside a running install.')
  const now = opts.now ?? (() => new Date())
  const golden = join(demoRoot, 'golden')
  rmSync(golden, { recursive: true, force: true })
  mkdirSync(golden, { recursive: true })
  const mediaDir = join(golden, 'media')
  const siteRoot = join(golden, 'site')
  mkdirSync(mediaDir, { recursive: true })
  mkdirSync(siteRoot, { recursive: true })

  // Site #1: Riverside, with the demo person as its admin and the install's operator.
  const dbPath = join(golden, 'sitebuilder.db')
  const handle: DbHandle = openDb(dbPath, loadMigrationsFromDir())
  // install.db: identities, memberships and site #1, copied from the site file; people's access is written there.
  const installPath = join(golden, 'install.db')
  const install = openInstallDb(installPath)
  linkInstall(handle.db, install)
  const registry = createDefaultRegistry()
  const siteId = createSite(
    { db: handle.db, registry, now },
    {
      name: RIVERSIDE_NAME,
      primaryDomain: DEMO_RIVERSIDE_HOST,
      settings: { seo: { allowIndexing: false, robotsTxt: 'User-agent: *\nDisallow: /\n' } },
    },
  )
  const ctx: ServiceCtx = { db: handle.db, siteId, registry, now }
  const { user } = createUser(ctx, { email: DEMO_EMAIL, name: 'Demo team', role: 'admin', isOperator: true, password: DEMO_PASSWORD })

  syncInstallFromSite(handle.sqlite, install, { now, skipSessions: true })
  const pool = new SitePool({ cap: 4, dataRoot: golden, migrations: loadMigrationsFromDir, install, legacy: () => null })
  // Publishing reads each site's address from install.db.
  setMultisite({ install, pool, dataRoot: golden, legacySiteId: siteId, rootDomain: DEMO_ROOT_DOMAIN })
  let corporateId: string
  try {
    const actor: ActingAs = { id: user.id, role: 'admin', isOperator: false }
    await seedRiverside(ctx, actor, { mediaDir, siteRoot, adminUrl: `${DEMO_ADMIN_ORIGIN}/pages` })

    // Site #2: Lumenvale Group, at demo.skewstone.com (a custom address: "demo" is a reserved slug).
    const created = provisionSite(install, pool, golden, { name: CORPORATE_NAME, slug: CORPORATE_SLUG, adminIdentityId: user.id, rootDomain: DEMO_ROOT_DOMAIN, starterTemplates: false }, { now })
    corporateId = created.siteId
    const domain = addCustomDomain(install, corporateId, DEMO_CORPORATE_HOST, { now })
    confirmDomain(install, corporateId, domain.id, { now })
    const rt = pool.get({ id: corporateId, slug: created.slug, storageRef: 'v2', status: 'active' })
    const paths = v2SitePaths(golden, corporateId)
    await seedCorporate(rt.ctx(now), actor, { mediaDir: paths.media, siteRoot: paths.root, adminUrl: `${DEMO_ADMIN_ORIGIN}/s/${CORPORATE_SLUG}/pages`, buildDate: now() })
  } finally {
    setMultisite(null)
  }

  install.pragma('wal_checkpoint(TRUNCATE)')
  install.close()
  dropWal(installPath)
  dropWal(join(v2SitePaths(golden, corporateId).root, 'site.db'))
  handle.sqlite.pragma('wal_checkpoint(TRUNCATE)')
  handle.sqlite.close()
  dropWal(dbPath)
  assertCurrentLink(golden)

  const corporateDir = `sites/${corporateId}`
  const maps = demoHostMaps([
    { host: DEMO_RIVERSIDE_HOST, siteDir: 'site', mediaDir: 'media' },
    { host: DEMO_CORPORATE_HOST, siteDir: corporateDir, mediaDir: `${corporateDir}/media` },
    { host: `${CORPORATE_SLUG}.${DEMO_ROOT_DOMAIN}`, siteDir: corporateDir, mediaDir: `${corporateDir}/media` },
  ])
  writeFileSync(join(golden, 'nginx-site.map'), maps.site)
  writeFileSync(join(golden, 'nginx-media.map'), maps.media)
  writeGoldenChecksum(golden)
  if (opts.readOnly) chmodGoldenReadOnly(golden)
  return golden
}
