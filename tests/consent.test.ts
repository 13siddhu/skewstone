import { describe, expect, it } from 'vitest'
import { runInNewContext } from 'node:vm'
import { CONSENT_CSS, renderAnalyticsJs } from '../server/services/render'
import { builtInConsentBanner, siteSettingsSchema, type TrackingSettings } from '../shared/settings'

const base: TrackingSettings = { ga4: null, gtm: null, plausible: null, cookiebot: null }

/** Runs analytics.js against a tiny fake page and returns what it pushed and loaded. */
function run(tracking: TrackingSettings, stored: string | null = null) {
  const loaded: string[] = []
  const appended: unknown[] = []
  const el = (): Record<string, unknown> => ({
    setAttribute() {},
    appendChild(c: unknown) { appended.push(c) },
    addEventListener() {},
    parentNode: { insertBefore(j: { src: string }) { loaded.push(j.src) } },
    set src(v: string) { loaded.push(v) },
  })
  const document = {
    createElement: el,
    head: { appendChild() {} },
    body: { appendChild(c: unknown) { appended.push(c) } },
    getElementsByTagName: () => [el()],
    querySelector: () => null,
  }
  const window: Record<string, unknown> = { addEventListener() {} }
  const localStorage = { getItem: () => stored, setItem() {} }
  window.window = window
  runInNewContext(renderAnalyticsJs(tracking)!, { window, document, localStorage, Date, Object })
  const layer = () => (window.dataLayer as ArrayLike<unknown>[]).map((a) => Array.from(a))
  return { loaded, dataLayer: layer(), layer, banner: appended.length > 0, api: window.skewstoneConsent as { set(v: string): void } | undefined }
}

describe('consent (ADR 0011)', () => {
  it('sets Consent Mode to denied first and holds GA4 until Accept', () => {
    const ga4 = { ...base, ga4: 'G-ABC123XYZ' }
    const r = run(ga4)
    expect(r.dataLayer[0]).toEqual(['consent', 'default', expect.objectContaining({ analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' })])
    expect(r.loaded).toEqual([])
    expect(r.banner).toBe(true)
    r.api!.set('granted')
    expect(r.loaded).toEqual(['https://www.googletagmanager.com/gtag/js?id=G-ABC123XYZ'])
    expect(r.layer()).toContainEqual(['consent', 'update', expect.objectContaining({ analytics_storage: 'granted' })])
  })

  it('loads straight away for a visitor who already accepted, and never for one who rejected', () => {
    const gtm = { ...base, gtm: 'GTM-ABC1234' }
    expect(run(gtm, 'granted').loaded[0]).toContain('googletagmanager.com/gtm.js?id=GTM-ABC1234')
    expect(run(gtm, 'denied').loaded).toEqual([])
    expect(run(gtm, 'denied').banner).toBe(false)
  })

  it('lets the owner load tags before consent, or turn consent off', () => {
    const early = run({ ...base, ga4: 'G-ABC123XYZ', tagsBeforeConsent: true })
    expect(early.loaded).toHaveLength(1)
    expect(early.dataLayer[0]![1]).toBe('default')
    const off = run({ ...base, ga4: 'G-ABC123XYZ', consent: 'none' })
    expect(off.loaded).toHaveLength(1)
    expect(off.banner).toBe(false)
    expect(off.dataLayer.some((a) => a[0] === 'consent')).toBe(false)
  })

  it('uses Cookiebot as the banner when set, and needs no banner for Plausible alone', () => {
    const cb = run({ ...base, ga4: 'G-ABC123XYZ', cookiebot: '00000000-0000-0000-0000-000000000000' })
    expect(cb.banner).toBe(false)
    expect(cb.loaded).toEqual(['https://consent.cookiebot.com/uc.js'])
    expect(cb.dataLayer[0]![1]).toBe('default')
    expect(builtInConsentBanner({ ...base, plausible: 'example.org' })).toBe(false)
    expect(renderAnalyticsJs({ ...base, plausible: 'example.org' })).not.toContain('consent')
  })

  it('accepts the new settings and keeps banner CSS free of </', () => {
    const s = siteSettingsSchema.parse({ tracking: { ga4: 'G-ABC123XYZ', consent: 'banner', tagsBeforeConsent: false, bannerText: 'Cookies?' } })
    expect(builtInConsentBanner(s.tracking)).toBe(true)
    expect(CONSENT_CSS).not.toContain('</')
    expect(renderAnalyticsJs({ ...s.tracking })).toContain('"Cookies?"')
  })
})
