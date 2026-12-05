// Multisite stage 8: the Domains screen in manual mode (no Cloudflare calls).
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { primaryHostOf, publicOriginOf } from '../../server/services/site-host'
import { loadMigrationsFromDir } from '../../server/db/migrations-fs'
import { changeSiteDomain, listSiteDomains } from '../../server/services/multisite/domain-admin'
import { manualProvider } from '../../server/services/multisite/domain-provider'
import { linkInstall } from '../../server/services/install-db'
import { openInstallDb, syncInstallFromSite } from '../../server/services/multisite/phase1'
import { provisionSite } from '../../server/services/multisite/sites'
import { setMultisite } from '../../server/services/multisite/state'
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
  setMultisite({ install, pool, dataRoot: f.dir, legacySiteId: f.ctx.siteId, rootDomain: 'skewstone.com' })
})
afterEach(() => {
  setMultisite(null)
  pool.closeAll()
  install.close()
  f.close()
})

const admin = { id: 'usr_admin', role: 'admin' as const, isOperator: false }
const operator = { id: 'usr_op', role: 'none' as const, isOperator: true }
const editor = { id: 'usr_ed', role: 'editor' as const, isOperator: false }

function siteB() {
  const { siteId, slug } = provisionSite(install, pool, f.dir, { name: 'Harbour', slug: 'harbour', adminIdentityId: f.people.host.id, rootDomain: 'skewstone.com' })
  return pool.get({ id: siteId, slug, storageRef: 'v2', status: 'active' }).ctx()
}

describe('domains screen (manual mode)', () => {
  it('lists the built-in address, and shows the DNS records for a new one', () => {
    const b = siteB()
    expect(listSiteDomains(b, admin).domains.map((d) => [d.hostname, d.status, d.role])).toEqual([['harbour.skewstone.com', 'active', 'primary']])
    const after = changeSiteDomain(b, admin, 'add', { hostname: 'WWW.Harbour.example' })
    const added = after.domains.find((d) => d.hostname === 'www.harbour.example')!
    expect(added.status).toBe('pending')
    expect(added.records.map((r) => [r.type, r.name, r.type === 'CNAME' ? r.value : 'token'])).toEqual([['CNAME', 'www.harbour.example', 'harbour.skewstone.com'], ['TXT', '_skewstone.www.harbour.example', 'token']])
    expect(after.provider).toBe('manual')
  })

  it('only an operator puts an address live; then an admin can make it primary', () => {
    const b = siteB()
    const id = changeSiteDomain(b, admin, 'add', { hostname: 'www.harbour.example' }).domains.find((d) => d.kind === 'custom')!.id
    expect(() => changeSiteDomain(b, admin, 'confirm', { id })).toThrow(/platform operator/)
    expect(() => listSiteDomains(b, editor)).toThrow()
    const live = changeSiteDomain(b, operator, 'confirm', { id })
    expect(live.domains.find((d) => d.id === id)).toMatchObject({ status: 'active', role: 'primary', records: [] })
    changeSiteDomain(b, admin, 'primary', { id: live.domains.find((d) => d.kind === 'builtin')!.id })
    expect(changeSiteDomain(b, admin, 'remove', { id }).domains.map((d) => d.hostname)).toEqual(['harbour.skewstone.com'])
  })

  it('canonical links follow the install.db primary address: the built-in one at first, then the one chosen here', () => {
    const b = siteB()
    const primary = () => primaryHostOf(b)
    expect(primary()).toBe('harbour.skewstone.com')
    const id = changeSiteDomain(b, admin, 'add', { hostname: 'harbour.example' }).domains.find((d) => d.kind === 'custom')!.id
    expect(primary()).toBe('harbour.skewstone.com')
    changeSiteDomain(b, operator, 'confirm', { id })
    expect(primary()).toBe('harbour.example')
    expect(publicOriginOf(b)).toBe('https://harbour.example')
  })

  it('a site with no address publishes no canonical host on a multisite install (no PUBLIC_HOST fallback)', () => {
    const b = siteB()
    install.prepare('UPDATE sites SET primary_host = NULL WHERE id = ?').run(b.siteId)
    const before = process.env.PUBLIC_HOST
    process.env.PUBLIC_HOST = 'builder.example'
    try {
      expect(publicOriginOf(b)).toBeNull()
    } finally {
      if (before === undefined) delete process.env.PUBLIC_HOST
      else process.env.PUBLIC_HOST = before
    }
  })

  it('site #1 is read-only here, and addresses under the built-in root are refused', () => {
    const b = siteB()
    expect(listSiteDomains(f.ctx, admin).editable).toBe(false)
    expect(() => changeSiteDomain(f.ctx, admin, 'add', { hostname: 'x.example' })).toThrow(/General/)
    expect(() => changeSiteDomain(b, admin, 'add', { hostname: 'other.skewstone.com' })).toThrow(/built-in/)
    expect(() => changeSiteDomain(b, { ...admin, agent: { tokenId: 't', tokenName: 'n' } } as never, 'add', { hostname: 'y.example' })).toThrow(/agent/)
  })

  it('the manual provider has no records for built-in addresses', () => {
    expect(manualProvider.records({ hostname: 'a.skewstone.com', verification: null, kind: 'builtin', status: 'active' }, 'a.skewstone.com')).toEqual([])
  })
})
