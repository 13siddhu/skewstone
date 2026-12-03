// Multisite stage 1 (ADR 0025): a site's paths come from its storage_ref. `legacy` must give exactly today's paths, so
// site #1 never moves; `v2` gives one directory per site and refuses ids that could leave the data root.
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isSafeSiteId, legacySitePaths, sitePaths, v2SitePaths } from '../../server/services/multisite/site-paths'

const ID = 'site_01M8X7YP9YX3AK3P5P8ZXFHET4'

describe('legacy paths are today’s paths', () => {
  it('defaults media and root to the database folder', () => {
    expect(legacySitePaths('/data/sitebuilder.db', {})).toEqual({ db: '/data/sitebuilder.db', media: '/data/media', root: '/data' })
  })
  it('uses .data for an in-memory database', () => {
    expect(legacySitePaths(':memory:', {})).toEqual({ db: ':memory:', media: join('.data', 'media'), root: '.data' })
  })
  it('honours the media and site-root overrides independently', () => {
    expect(legacySitePaths('/data/s.db', { SITEBUILDER_MEDIA_DIR: '/m' })).toEqual({ db: '/data/s.db', media: '/m', root: '/data' })
    expect(legacySitePaths('/data/s.db', { SITEBUILDER_SITE_ROOT: '/srv/site' })).toEqual({ db: '/data/s.db', media: '/data/media', root: '/srv/site' })
  })
  it('sitePaths for a legacy row ignores the data root and the site id', () => {
    expect(sitePaths({ id: ID, storageRef: 'legacy' }, { dataRoot: '/elsewhere', legacyDbFile: '/data/s.db', env: {} })).toEqual(legacySitePaths('/data/s.db', {}))
  })
})

describe('v2 layout', () => {
  it('puts each site in its own directory under sites/<id>', () => {
    expect(v2SitePaths('/data', ID)).toEqual({ db: `/data/sites/${ID}/site.db`, media: `/data/sites/${ID}/media`, root: `/data/sites/${ID}` })
    expect(sitePaths({ id: ID, storageRef: 'v2' }, { dataRoot: '/data', legacyDbFile: '/x.db' }).root).toBe(`/data/sites/${ID}`)
  })
  it('refuses ids that are not generated site ids', () => {
    for (const bad of ['', '..', '../site_ABCDEF', 'site_../../etc', 'site_abc/def', 'riverside', 'site_ab', `site_${'a'.repeat(65)}`]) {
      expect(isSafeSiteId(bad)).toBe(false)
      expect(() => v2SitePaths('/data', bad)).toThrow()
    }
  })
  it('rejects an unknown storage_ref', () => {
    expect(() => sitePaths({ id: ID, storageRef: 'v3' as never }, { dataRoot: '/data', legacyDbFile: '/x.db' })).toThrow(/storage_ref/)
  })
})
