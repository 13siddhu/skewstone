// Stage 8 demo: the Lumenvale corporate site template. A polished corporate site with a dated news section, made as
// an ordinary v2 site; news dates count back from the build date so every demo release looks freshly updated.
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { artworkSvg, NEWS } from '../../server/services/demo-corporate'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { provisionFromTemplate } from '../../server/services/multisite/site-templates'
import { v2SitePaths } from '../../server/services/multisite/site-paths'
import { SitePool } from '../../server/services/site-pool'
import { SiteRuntime } from '../../server/services/site-runtime'
import { createDefaultRegistry } from '../../shared/blocks/registry'
import { singleSiteFixture, type SiteFixture } from './fixture'

let target: SiteFixture
let install: ReturnType<typeof openInstallDb>
let pool: SitePool

beforeEach(() => {
  target = singleSiteFixture()
  install = openInstallDb(join(target.dir, 'install.db'))
  linkInstall(target.handle.db, install)
  syncInstallFromSite(target.handle.sqlite, install)
  const legacy = new SiteRuntime(target.ctx.siteId, { root: target.dir, db: target.path, media: join(target.dir, 'media') }, target.handle, createDefaultRegistry())
  pool = new SitePool({ cap: 8, dataRoot: target.dir, migrations: loadMigrationsFromDir, install, legacy: () => legacy })
})

afterEach(() => {
  pool.closeAll()
  install.close()
  target.close()
})

function files(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name))
      else out.push(relative(dir, join(d, e.name)))
    }
  }
  walk(dir)
  return out
}

describe('lumenvale corporate template', () => {
  it('publishes home, about, services, a news listing with dated posts, and contact', async () => {
    const { siteId } = await provisionFromTemplate(install, pool, target.dir, { template: 'lumenvale', slug: 'lumenvale', adminIdentityId: target.people.admin.id, rootDomain: 'skewstone.example' })
    pool.close(siteId)
    const paths = v2SitePaths(target.dir, siteId)
    const db = new Database(paths.db, { readonly: true })
    const pagePaths = (db.prepare('SELECT path FROM pages ORDER BY path').all() as { path: string }[]).map((r) => r.path)
    db.close()
    expect(pagePaths).toEqual(['/', '/about', '/contact', '/news', ...NEWS.map((n) => `/news/${n.slug}`).sort(), '/services'].sort())
    const release = join(paths.root, readlinkSync(join(paths.root, 'current')))
    const published = files(release)
    for (const p of ['index.html', 'about/index.html', 'services/index.html', 'news/index.html', 'contact/index.html', ...NEWS.map((n) => `news/${n.slug}/index.html`)]) expect(published).toContain(p)
    const news = readFileSync(join(release, 'news/index.html'), 'utf8')
    for (const post of NEWS) expect(news).toContain(`/news/${post.slug}`)
    const home = readFileSync(join(release, 'index.html'), 'utf8')
    expect(home).toContain('Infrastructure that keeps cities moving')
    expect(home).toContain('Lumenvale')
    expect(home).toContain('noindex')
    expect(home).toContain(NEWS[0]!.title)
  }, 120_000)

  it('draws its artwork deterministically, with no image files in the repository', () => {
    expect(artworkSvg(['#000000', '#111111', '#222222'], 7)).toBe(artworkSvg(['#000000', '#111111', '#222222'], 7))
    expect(artworkSvg(['#000000', '#111111', '#222222'], 7)).not.toBe(artworkSvg(['#000000', '#111111', '#222222'], 8))
  })
})
