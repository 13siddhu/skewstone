import { describe, expect, it } from 'vitest'
import { emptyPageDoc } from '../shared/page'
import { defaultBrandDoc } from '../shared/brand'
import { renderPageHtml, type MediaCatalogEntry, type SiteRenderContext } from '../server/services/render'

function mediaEntry(overrides: Partial<MediaCatalogEntry> = {}): MediaCatalogEntry {
  return {
    id: 'm_logo0001',
    width: 640,
    height: 160,
    alt: 'Organization logo',
    decorative: false,
    status: 'ready',
    kind: 'image',
    mime: 'image/png',
    cropRatios: [],
    ...overrides,
  }
}

function makeSite(overrides: Partial<SiteRenderContext> = {}): SiteRenderContext {
  return {
    name: 'Example charity',
    origin: 'https://example.org',
    titlePattern: '{page} | {site}',
    allowIndexing: true,
    defaultSocialImage: null,
    tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
    header: null,
    footer: null,
    banner: null,
    menus: {},
    pagesById: {},
    media: {},
    embeds: {},
    ...overrides,
  }
}

function extractJsonLd(html: string): string[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
}

describe('Organization JSON-LD on the home page', () => {
  it('emits valid Organization JSON-LD from site name, origin and raster brand logo on /', async () => {
    const brand = defaultBrandDoc()
    brand.logoMediaId = 'm_logo0001'
    const rendered = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite({
        brand,
        media: { m_logo0001: mediaEntry() },
      }),
    })

    const scripts = extractJsonLd(rendered.html)
    expect(scripts).toHaveLength(1)
    expect(JSON.parse(scripts[0]!)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Example charity',
      url: 'https://example.org/',
      logo: 'https://example.org/media/m_logo0001-640.webp',
    })
  })

  it('uses the .svg path when the brand logo is an SVG', async () => {
    const brand = defaultBrandDoc()
    brand.logoMediaId = 'm_svglogo1'
    const rendered = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite({
        brand,
        media: { m_svglogo1: mediaEntry({ id: 'm_svglogo1', kind: 'svg', mime: 'image/svg+xml' }) },
      }),
    })

    const scripts = extractJsonLd(rendered.html)
    expect(scripts).toHaveLength(1)
    expect(JSON.parse(scripts[0]!)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Example charity',
      url: 'https://example.org/',
      logo: 'https://example.org/media/m_svglogo1.svg',
    })
  })

  it('does not emit JSON-LD on non-home pages', async () => {
    const brand = defaultBrandDoc()
    brand.logoMediaId = 'm_logo0001'
    const rendered = await renderPageHtml({
      doc: emptyPageDoc('About'),
      pageId: 'pg_about',
      versionId: 'ver_1',
      path: '/about',
      site: makeSite({
        brand,
        media: { m_logo0001: mediaEntry() },
      }),
    })

    expect(extractJsonLd(rendered.html)).toHaveLength(0)
    expect(rendered.html).not.toContain('application/ld+json')
  })

  it('skips empty fields and omits the script tag when all fields are empty', async () => {
    const noLogoOrOrigin = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite({ origin: null, brand: defaultBrandDoc() }),
    })
    const onlyName = extractJsonLd(noLogoOrOrigin.html)
    expect(onlyName).toHaveLength(1)
    expect(JSON.parse(onlyName[0]!)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Example charity',
    })

    // A logo alone is not enough: without an origin it would be a relative URL, so it is left out, like `url`.
    const brandWithLogo = defaultBrandDoc()
    brandWithLogo.logoMediaId = 'm_logo0001'
    const noOriginWithLogo = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite({ origin: null, brand: brandWithLogo, media: { m_logo0001: mediaEntry() } }),
    })
    expect(noOriginWithLogo.html).not.toContain('"logo"')
    expect(JSON.parse(extractJsonLd(noOriginWithLogo.html)[0]!)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Example charity',
    })

    const allEmpty = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite({ name: '   ', origin: null, brand: null }),
    })
    expect(extractJsonLd(allEmpty.html)).toHaveLength(0)
  })

  it('safely escapes </script> and HTML-significant characters inside the JSON-LD script tag', async () => {
    const maliciousName = 'Charity </script><script>alert(1)</script> & Co'
    const rendered = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite({ name: maliciousName }),
    })

    const scripts = extractJsonLd(rendered.html)
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).not.toContain('</script>')
    expect(scripts[0]).not.toContain('<script>')
    expect(rendered.html).not.toContain('<script>alert(1)</script>')
    expect(JSON.parse(scripts[0]!)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: maliciousName,
      url: 'https://example.org/',
    })
  })

  it('does not modify the Content-Security-Policy header', async () => {
    const home = await renderPageHtml({
      doc: emptyPageDoc('Home'),
      pageId: 'pg_home',
      versionId: 'ver_1',
      path: '/',
      site: makeSite(),
    })
    const about = await renderPageHtml({
      doc: emptyPageDoc('About'),
      pageId: 'pg_about',
      versionId: 'ver_1',
      path: '/about',
      site: makeSite(),
    })

    expect(home.csp).toBe(about.csp)
  })
})

