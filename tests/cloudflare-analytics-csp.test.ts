import { describe, expect, it } from 'vitest'
import { buildCsp, renderAnalyticsJs } from '../server/services/render'
import { builtInConsentBanner, siteSettingsSchema, type TrackingSettings } from '../shared/settings'

const base: TrackingSettings = { ga4: null, gtm: null, plausible: null, cookiebot: null }

function emptyBag() {
  return {
    scriptSrcs: new Set(),
    styleSrcs: new Set(),
    frameSrcs: new Set(),
    imgSrcs: new Set(),
    fontSrcs: new Set(),
    connectSrcs: new Set(),
    scriptHashes: new Set(),
    needsVirtuousEmbed: false,
  } as unknown as Parameters<typeof buildCsp>[0]
}

function directives(csp: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const part of csp.split(';').map((s) => s.trim()).filter(Boolean)) {
    const [name, ...rest] = part.split(/\s+/)
    out[name!] = rest
  }
  return out
}

describe('Cloudflare Web Analytics CSP', () => {
  it('is off by default, so the CSP is unchanged', () => {
    const bag = emptyBag()
    const unset = buildCsp(bag, siteSettingsSchema.parse({}).tracking)
    const explicitOff = buildCsp(bag, { ...base, cloudflareWebAnalytics: false })
    const omitted = buildCsp(bag, base)
    expect(unset).toBe(omitted)
    expect(explicitOff).toBe(omitted)
    expect(omitted).not.toContain('cloudflareinsights')
  })

  it('adds only the documented origins to script-src and connect-src when on', () => {
    const bag = emptyBag()
    const off = buildCsp(bag, base)
    const on = buildCsp(bag, { ...base, cloudflareWebAnalytics: true })
    const offDir = directives(off)
    const onDir = directives(on)
    expect(Object.keys(onDir).sort()).toEqual(Object.keys(offDir).sort())
    for (const name of Object.keys(offDir)) {
      const added = onDir[name]!.filter((v) => !offDir[name]!.includes(v))
      const removed = offDir[name]!.filter((v) => !onDir[name]!.includes(v))
      expect(removed, name).toEqual([])
      if (name === 'script-src') expect(added).toEqual(['https://static.cloudflareinsights.com'])
      else if (name === 'connect-src') expect(added).toEqual(['https://cloudflareinsights.com'])
      else expect(added, name).toEqual([])
    }
    expect(on).toMatch(/script-src[^;]*https:\/\/static\.cloudflareinsights\.com/)
    expect(on).toMatch(/connect-src[^;]*https:\/\/cloudflareinsights\.com/)
  })

  it('does not inject a script or show the consent banner', () => {
    const tracking = { ...base, cloudflareWebAnalytics: true }
    expect(builtInConsentBanner(tracking)).toBe(false)
    expect(renderAnalyticsJs(tracking)).toBeNull()
    expect(siteSettingsSchema.parse({ tracking: { cloudflareWebAnalytics: true } }).tracking.cloudflareWebAnalytics).toBe(true)
  })
})
