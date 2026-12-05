// Multisite gate test 1, the rest (docs/multisite-scoping.md): two sites in one install with the same redirect path
// keep their own targets, in their own release trees, and the edge config wires each host to its own maps only.
// Pages through runtimes: isolation.test.ts. Separate publish trees: stage6.test.ts. Plugins: gate 5 (plugins.test.ts).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { renderSitesConf } from '../../server/services/multisite/edge'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { principalOnSite } from '../../server/services/multisite/principal'
import { provisionSite } from '../../server/services/multisite/sites'
import { rebuildPublishedSite } from '../../server/services/publish'
import { createRedirect } from '../../server/services/redirects'
import { createFileReleaseWriter, readCurrentReleaseId } from '../../server/services/release'
import { SitePool } from '../../server/services/site-pool'
import { SiteRuntime } from '../../server/services/site-runtime'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { singleSiteFixture, type SiteFixture } from './fixture'

let f: SiteFixture
let install: ReturnType<typeof openInstallDb>
let pool: SitePool

beforeEach(() => {
  f = singleSiteFixture()
  install = openInstallDb(join(f.dir, 'install.db'))
  linkInstall(f.handle.db, install)
  syncInstallFromSite(f.handle.sqlite, install)
  const legacy = new SiteRuntime(f.ctx.siteId, { root: f.dir, db: f.path, media: join(f.dir, 'media') }, f.handle, createDefaultRegistry())
  pool = new SitePool({ cap: 8, dataRoot: f.dir, migrations: loadMigrationsFromDir, install, legacy: () => legacy })
})

afterEach(() => {
  install.close()
  f.close()
})

function site(slug: string) {
  const { siteId } = provisionSite(install, pool, f.dir, { name: `Site ${slug}`, slug, adminIdentityId: f.people.host.id, rootDomain: 'skewstone.com' })
  const rt = pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' })
  const admin = { id: f.people.host.id, role: 'admin' as const, isOperator: true }
  return { siteId, rt, admin, writer: createFileReleaseWriter(rt.paths.root, { mediaDir: rt.paths.media }) }
}

const map = (root: string) => readFileSync(join(root, 'current', 'redirects.map'), 'utf8')

describe('gate 1: redirects stay with their site', () => {
  it('the same path redirects to each site\'s own target, in its own release', async () => {
    const a = site('alpha')
    const b = site('beta')
    expect(principalOnSite(install, f.people.host.id, a.siteId)?.role).toBe('admin')
    createRedirect(a.rt.ctx(), a.admin, { fromPath: '/old', toPath: '/alpha-new' })
    createRedirect(a.rt.ctx(), a.admin, { fromPath: '/only-alpha', toPath: '/x' })
    createRedirect(b.rt.ctx(), b.admin, { fromPath: '/old', toPath: '/beta-new' })
    await rebuildPublishedSite(a.rt.ctx(), a.writer)
    await rebuildPublishedSite(b.rt.ctx(), b.writer)
    expect(map(a.rt.paths.root)).toContain('/alpha-new')
    expect(map(a.rt.paths.root)).toContain('/only-alpha')
    expect(map(a.rt.paths.root)).not.toContain('/beta-new')
    expect(map(b.rt.paths.root)).toContain('/beta-new')
    expect(map(b.rt.paths.root)).not.toMatch(/alpha/)

    // A new redirect on A, published, leaves B's release and map exactly as they were.
    const bRelease = readCurrentReleaseId(b.rt.paths.root)
    const bMap = map(b.rt.paths.root)
    createRedirect(a.rt.ctx(), a.admin, { fromPath: '/later', toPath: '/alpha-later' })
    await rebuildPublishedSite(a.rt.ctx(), a.writer)
    expect(map(a.rt.paths.root)).toContain('/alpha-later')
    expect(readCurrentReleaseId(b.rt.paths.root)).toBe(bRelease)
    expect(map(b.rt.paths.root)).toBe(bMap)
  })

  it('each host in the edge config reads only its own site\'s maps', () => {
    const a = site('alpha')
    const b = site('beta')
    const conf = renderSitesConf(install, { sitesRoot: '/var/lib/sitebuilder/sites' })
    const block = (host: string) => {
      const start = conf.indexOf(`server_name ${host};`)
      expect(start).toBeGreaterThan(-1)
      const end = conf.indexOf('\n# Site ', start)
      return conf.slice(start, end === -1 ? undefined : end)
    }
    const varA = a.siteId.toLowerCase()
    const varB = b.siteId.toLowerCase()
    expect(block('alpha.skewstone.com')).toContain(`$redirect_to_${varA}`)
    expect(block('alpha.skewstone.com')).not.toContain(varB)
    expect(block('beta.skewstone.com')).toContain(`$redirect_to_${varB}`)
    expect(block('beta.skewstone.com')).not.toContain(varA)
    expect(conf).toContain(`/var/lib/sitebuilder/sites/${a.siteId}/current/redirects.map`)
    expect(conf).toContain(`/var/lib/sitebuilder/sites/${b.siteId}/current/redirects.map`)
  })
})
