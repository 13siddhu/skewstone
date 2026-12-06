import { describe, expect, it } from 'vitest'
import { runChecks } from '../shared/checks'
import { checkLevels, DEFAULT_CHECK_LEVELS } from '../shared/choices'
import { emptyPageDoc, type PageDoc } from '../shared/page'
import { createRegistry } from '../shared/blocks/registry'
import { CORE_BLOCKS } from '../shared/blocks/library'
import { sanitizeCss } from '../shared/css/sanitize'
import { customHtmlSources } from '../server/services/custom-html'
import { buildCsp, renderAnalyticsJs } from '../server/services/render'
import { builtInConsentBanner, siteSettingsSchema } from '../shared/settings'

const registry = createRegistry(CORE_BLOCKS)

function docWith(blocks: PageDoc['blocks'], title = 'Winter appeal'): PageDoc {
  return { ...emptyPageDoc(title), blocks }
}

const skipped = docWith([
  { id: 'b_text0001', type: 'RichText', v: 1, props: { content: { type: 'doc', content: [{ type: 'heading', level: 4, content: [{ type: 'text', text: 'Deep' }] }] } } },
  { id: 'b_quote001', type: 'Quote', v: 1, props: { text: 'Lorem ipsum dolor', attribution: 'A volunteer' } },
])

describe('publish checks are the owner\'s choice (G1)', () => {
  it('defaults: heading order only warns; placeholders still stop a publish (so AI-drafted TBC figures are not published by accident)', () => {
    const r = runChecks(skipped, registry, null)
    expect(r.blocking.map((w) => w.message)).toEqual(['This looks like placeholder text. Replace it before publishing.'])
    expect(r.warnings.map((w) => w.message).join(' ')).toMatch(/Heading levels skip/)
  })

  it('block and off do what they say', () => {
    const strict = runChecks(skipped, registry, null, { ...DEFAULT_CHECK_LEVELS, headingOrder: 'block', placeholders: 'block' })
    expect(strict.blocking).toHaveLength(2)
    const quiet = runChecks(skipped, registry, null, { ...DEFAULT_CHECK_LEVELS, headingOrder: 'off', placeholders: 'off' })
    expect(quiet.blocking).toEqual([])
    expect(quiet.warnings.some((w) => /skip|placeholder/i.test(w.message))).toBe(false)
  })

  it('page-type rules can warn instead of block (G2)', () => {
    const rules = { schemaVersion: 1 as const, label: 'Story', allowedBlocks: ['RichText'], requiredBlocks: ['Hero'], startingBlocks: [] }
    const doc = docWith([{ id: 'b_quote002', type: 'Quote', v: 1, props: { text: 'Kind words', attribution: 'A donor' } }])
    expect(runChecks(doc, registry, rules).blocking.map((i) => i.path)).toEqual(['blocks'])
    const warned = runChecks(doc, registry, rules, { ...DEFAULT_CHECK_LEVELS, pageTypeRules: 'warn' })
    expect(warned.blocking).toEqual([])
    expect(warned.warnings.map((i) => i.message).join(' ')).toMatch(/isn't allowed.*|needs a "Hero"/)
  })

  it('stored choices merge over the defaults', () => {
    const s = siteSettingsSchema.parse({ choices: { checks: { altText: 'warn' } } })
    expect(checkLevels(s.choices)).toEqual({ ...DEFAULT_CHECK_LEVELS, altText: 'warn' })
    expect(siteSettingsSchema.parse({}).choices).toEqual({})
  })
})

describe('custom HTML (G3)', () => {
  it('turns named addresses into CSP origins and inline code into hashes', () => {
    const found = customHtmlSources(`<script src="https://widgets.example.com/w.js" defer></script><script>console.log(1)</script><iframe src='https://maps.example.org/embed?a=1&amp;b=2'></iframe><img src=https://img.example.net/x.png><link rel="stylesheet" href="https://fonts.example.com/a.css"><style>.x{color:red}</style><script src="/local.js"></script>`)
    expect(found.scripts).toEqual(['https://widgets.example.com'])
    expect(found.frames).toEqual(['https://maps.example.org'])
    expect(found.images).toEqual(['https://img.example.net'])
    expect(found.styles).toEqual(['https://fonts.example.com'])
    expect(found.scriptHashes).toHaveLength(1)
    expect(found.scriptHashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/)
    expect(found.styleHashes).toHaveLength(1)
  })

  it('the Custom HTML section validates as a core block', () => {
    expect(registry.get('CustomHtml')?.label).toBe('Custom HTML')
    expect(registry.validate({ id: 'b_html0001', type: 'CustomHtml', v: 1, props: { html: '<p>Hi</p>' } }, 'p').ok).toBe(true)
    expect(registry.validate({ id: 'b_html0002', type: 'CustomHtml', v: 1, props: { html: '   ' } }, 'p').ok).toBe(false)
  })
})

describe('extra tracking scripts (G5)', () => {
  const base = { ga4: null, gtm: null, plausible: null, cookiebot: null }
  it('analytics scripts wait for consent and get CSP origins; necessary ones load straight away', () => {
    const tracking = { ...base, scripts: [{ src: 'https://cdn.usefathom.com/script.js', consent: 'analytics' as const }, { src: 'https://status.example.org/badge.js', consent: 'necessary' as const }] }
    expect(builtInConsentBanner(tracking)).toBe(true)
    const js = renderAnalyticsJs(tracking)!
    const loadTags = js.slice(js.indexOf('function loadTags'), js.indexOf('}', js.indexOf('function loadTags') + 60) + 1)
    expect(js).toContain('gtag("consent","default"')
    expect(js.indexOf('cdn.usefathom.com')).toBeGreaterThan(js.indexOf('function loadTags'))
    expect(loadTags).not.toContain('status.example.org')
    expect(js).toContain('status.example.org')
    const bag = { scriptSrcs: new Set(), styleSrcs: new Set(), frameSrcs: new Set(), imgSrcs: new Set(), fontSrcs: new Set(), connectSrcs: new Set(), scriptHashes: new Set(), needsVirtuousEmbed: false } as unknown as Parameters<typeof buildCsp>[0]
    const csp = buildCsp(bag, tracking)
    expect(csp).toMatch(/script-src[^;]*https:\/\/cdn\.usefathom\.com/)
    expect(csp).toMatch(/script-src[^;]*https:\/\/status\.example\.org/)
  })
  it('only https URLs are accepted', () => {
    expect(siteSettingsSchema.safeParse({ tracking: { scripts: [{ src: 'http://x.example/a.js' }] } }).success).toBe(false)
  })
})

describe('site CSS may use @layer, @scope and @page (G7)', () => {
  it('allows them site-wide and keeps refusing them in a section', () => {
    const css = '@layer base { .a { color: red } } @page { margin: 1cm } @scope (.card) { p { color: blue } }'
    expect(sanitizeCss(css, { scope: 'site', mode: 'check' })).toBe(css)
    expect(() => sanitizeCss('@layer x { .a { color: red } }', { scope: 'section', sectionId: 'b_abcd1234', mode: 'check' })).toThrow(/site-wide/)
  })
  it('still refuses </style> site-wide', () => {
    expect(() => sanitizeCss('@layer x { .a { content: "</style>" } }', { scope: 'site', mode: 'check' })).toThrow()
  })
})

describe('custom HTML on the page (G3)', () => {
  const site = (customCode: boolean, preview = false) => ({
    name: 'Example charity', origin: 'https://example.org', titlePattern: '{page} | {site}', allowIndexing: true, defaultSocialImage: null,
    tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
    ...(customCode ? { customCode: { headHtml: '<script src="https://head.example.com/h.js" defer></script>' } } : {}),
    ...(preview ? { preview: true } : {}),
    header: null, footer: null, banner: null, menus: {}, pagesById: {}, media: {}, embeds: {},
  })
  const doc = docWith([{ id: 'b_html0001', type: 'CustomHtml', v: 1, props: { html: '<div id="w"></div><script src="https://widgets.example.com/w.js" defer></script><script>window.x=1</script>' } }])

  it('draws the HTML and widens the CSP when custom code is on', async () => {
    const { renderPageHtml } = await import('../server/services/render')
    const out = await renderPageHtml({ doc, pageId: 'pg_1', versionId: 'ver_1', path: '/', site: site(true) })
    expect(out.html).toContain('<div id="w"></div><script src="https://widgets.example.com/w.js" defer></script>')
    expect(out.html).toContain('<script src="https://head.example.com/h.js" defer></script>\n')
    expect(out.csp).toMatch(/script-src[^;]*https:\/\/widgets\.example\.com/)
    expect(out.csp).toMatch(/script-src[^;]*https:\/\/head\.example\.com/)
    expect(out.csp).toMatch(/script-src[^;]*'sha256-/)
  })

  it('draws nothing when custom code is off, and never runs it in a builder preview', async () => {
    const { renderPageHtml } = await import('../server/services/render')
    const off = await renderPageHtml({ doc, pageId: 'pg_1', versionId: 'ver_1', path: '/', site: site(false) })
    expect(off.html).not.toContain('widgets.example.com')
    const preview = await renderPageHtml({ doc, pageId: 'pg_1', versionId: 'ver_1', path: '/', site: site(true, true) })
    expect(preview.html).not.toContain('widgets.example.com')
    expect(preview.html).not.toContain('head.example.com')
    expect(preview.html).toContain('It runs on the published page, not in the preview.')
  })
})
