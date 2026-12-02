// Cloudflare cache tags are namespaced by site, so purging one site cannot clear another sharing the zone.
import { describe, expect, it } from 'vitest'
import { cacheTag, cacheTags } from '../shared/cache-tags'

describe('cache tags are per site', () => {
  it('the same logical tag differs between two sites and is stable for one', () => {
    expect(cacheTag('site_A', 'shell')).not.toBe(cacheTag('site_B', 'shell'))
    expect(cacheTag('site_A', 'page-pg_1')).not.toBe(cacheTag('site_B', 'page-pg_1'))
    expect(cacheTag('site_A', 'shell')).toBe(cacheTag('site_A', 'shell'))
    expect(cacheTags('site_A', ['shell', 'page-pg_1'])).toEqual(['site_A:shell', 'site_A:page-pg_1'])
  })

  it('is a valid Cloudflare tag: no spaces or commas, so it fits a Cache-Tag header and the purge API', () => {
    expect(cacheTag('site_01KB0000000000000000000000', 'page-pg_01KB0000000000000000000000')).toMatch(/^[A-Za-z0-9_:.-]+$/)
  })

  it('does not double-prefix a tag that already has the site prefix', () => {
    expect(cacheTags('site_A', ['site_A:shell'])).toEqual(['site_A:shell'])
  })
})
