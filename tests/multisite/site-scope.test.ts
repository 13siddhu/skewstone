// Multisite stage 6: the builder's /s/<slug> paths map to /api/v1/s/<slug>; sign-in stays global.
import { describe, expect, it } from 'vitest'
import { apiBase, currentSiteSlug, stripSite } from '../../app/utils/site-scope'

describe('site scope in the builder', () => {
  it('reads the site from /s/<slug> and leaves site #1 paths alone', () => {
    expect(currentSiteSlug('/s/harbour/pages/abc')).toBe('harbour')
    expect(currentSiteSlug('/s/harbour')).toBe('harbour')
    expect(currentSiteSlug('/pages')).toBeNull()
    expect(currentSiteSlug('/sites')).toBeNull()
    expect(stripSite('/s/harbour/pages/abc')).toBe('/pages/abc')
    expect(stripSite('/s/harbour')).toBe('/')
    expect(stripSite('/media')).toBe('/media')
  })

  it('scopes API calls to the shown site, except sign-in, the demo checks and the site list', () => {
    expect(apiBase('/pages', '/s/harbour/pages')).toBe('/api/v1/s/harbour')
    expect(apiBase('/auth/me', '/s/harbour/pages')).toBe('/api/v1/s/harbour')
    for (const p of ['/auth/login', '/auth/logout', '/auth/invite/accept', '/auth/password/reset', '/demo/status', '/sites']) expect(apiBase(p, '/s/harbour/pages')).toBe('/api/v1')
    expect(apiBase('/pages', '/pages')).toBe('/api/v1')
  })
})
