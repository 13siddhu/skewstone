import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { HEADER_JS, THEME_CSS, renderPageHtml, styleHash, type RenderedPage, type SiteRenderContext } from '../server/services/render'
import { defaultBrandDoc } from '../shared/brand'
import { BUNDLE_ID, OVER_HERO_CSS, TILE_CSS, themeCssFromTokens } from '../shared/theme-css'
import type { MediaCatalogEntry } from '../server/services/render'
import { defaultSitePartDoc, type HeaderDoc, type MenuDoc } from '../shared/site-parts'
import { emptyPageDoc, type PageDoc } from '../shared/page'
import { richTextFromParagraphs } from '../shared/richtext'

const menu: MenuDoc = {
  schemaVersion: 1,
  items: [
    { id: 'b_home0001', label: 'Home', target: { type: 'url', url: '/' }, children: [] },
    {
      id: 'b_about001',
      label: 'About',
      target: { type: 'url', url: '/about' },
      children: [{ id: 'b_team0001', label: 'Our team', target: { type: 'url', url: '/about/team' } }],
    },
  ],
}

function header(overrides: Partial<HeaderDoc> = {}): HeaderDoc {
  return { ...(defaultSitePartDoc('header') as HeaderDoc), style: 'simple', menuKey: 'main', cta: { label: 'Donate', target: { type: 'url', url: 'https://example.org/donate' } }, ...overrides }
}

function site(overrides: Partial<SiteRenderContext> = {}): SiteRenderContext {
  return {
    name: 'Example charity',
    origin: 'https://example.org',
    titlePattern: '{page} | {site}',
    allowIndexing: true,
    defaultSocialImage: null,
    tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
    header: { id: 'sp_header', doc: header() },
    footer: null,
    banner: null,
    menus: { main: { id: 'sp_menu', doc: menu } },
    pagesById: {},
    media: {},
    embeds: {},
    ...overrides,
  }
}

async function render(overrides: Partial<SiteRenderContext> = {}): Promise<RenderedPage> {
  return renderPageHtml({ doc: emptyPageDoc('Home'), pageId: 'pg_home', versionId: 'ver_1', path: '/', site: site(overrides) })
}

function styleOf(html: string): string {
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1]
  if (style === undefined) throw new Error('missing style tag')
  return style
}

describe('see-through header', () => {
  it('adds the class, script and scrim CSS only when see-through is on', async () => {
    const on = await render({ header: { id: 'sp_header', doc: header({ overHero: true, appearance: 'dark' }) } })
    expect(on.html).toContain('class="site-header site-header-dark site-header-over"')
    expect(on.html).toContain('<script src="/header.js" defer></script>')
    expect(on.html).not.toMatch(/<header class="[^"]*\bjs-over\b/)
    expect(styleOf(on.html)).toBe(THEME_CSS + OVER_HERO_CSS)
    expect(on.csp).toContain(`style-src 'self' ${styleHash(styleOf(on.html))}`)
    expect(on.csp).toContain("script-src 'self'")
    expect(on.csp).not.toMatch(/script-src 'self' https?:/)
    expect(OVER_HERO_CSS).toContain('linear-gradient(to bottom, color-mix(in srgb, var(--ink) 72%, transparent), color-mix(in srgb, var(--ink) 0%, transparent))')
    expect(OVER_HERO_CSS).toContain('text-shadow:0 1px 2px color-mix(in srgb,var(--ink) 62%,transparent),0 0 12px #0006')
    expect(OVER_HERO_CSS).toContain('.site-header-over.js-over:not(.is-solid) .cta-btn{border:2px solid color-mix(in srgb, var(--paper) 90%, transparent);box-shadow:0 4px 14px color-mix(in srgb, var(--ink) 20%, transparent);text-shadow:0 1px 2px #0007;}')
    expect(OVER_HERO_CSS).toContain('.site-header-over.js-over:has(details[open]) .cta-btn{border-color:transparent;box-shadow:none;text-shadow:none;}')
    expect(OVER_HERO_CSS).not.toMatch(/\.cta-btn\{[^}]*color:\s*var\(--paper\)/)
    expect(OVER_HERO_CSS).not.toContain('.hero h1')
    expect(OVER_HERO_CSS).not.toContain('hero-prev')
    expect(OVER_HERO_CSS).not.toContain('hero-dot')
    expect(OVER_HERO_CSS).toContain('prefers-reduced-motion: reduce')
    expect(OVER_HERO_CSS).toContain('header.site-header-over.js-over { position:sticky;top:0;')
    expect(OVER_HERO_CSS).toContain('.over-frame { display:grid;')
    expect(OVER_HERO_CSS).toContain('.hero-reserve { visibility:hidden;')
    expect(OVER_HERO_CSS).not.toContain('--sb-header-h')
    expect(OVER_HERO_CSS).not.toContain('var(--strip')
    expect(OVER_HERO_CSS).not.toContain('content-box')
    expect(OVER_HERO_CSS).not.toContain('font-weight: 600')
    expect(THEME_CSS).toMatch(/\.nav a, \.nav summary \{[^}]*font-weight:\s*500/)
    expect(THEME_CSS).toContain('.nav > a, .nav > details > summary { display:flex;align-items:center;gap:5px;min-height:44px;padding:0 10px;font-weight:700;font-size:16px;white-space:nowrap;')
    expect(THEME_CSS).not.toContain('site-header-over')
    expect(THEME_CSS).not.toContain('--sb-header-h')
    expect(THEME_CSS).not.toContain('content-box')
    // No side padding on .hero, so content-box does not change the phone width. The photo is inset 0, so it still covers the bar.
    expect(THEME_CSS).toMatch(/\.hero \{\s*position: relative;\s*min-height: min\(70vh, 36rem\);/)
    expect(THEME_CSS).not.toMatch(/\.hero \{[^}]*padding/)
    expect(THEME_CSS).toMatch(/\.hero-media, \.hero-video, \.hero-media img \{\s*position: absolute;\s*inset: 0;/)
    expect(THEME_CSS).toMatch(/\.hero h1 \{ font-size: var\(--fs-display\); line-height: 1\.05; letter-spacing: -0\.01em; margin: 0 0 0\.5rem; max-width: 16ch; \}/)
    expect(THEME_CSS).toContain('linear-gradient(to top, color-mix(in srgb, var(--ink) 62%, transparent) 0%, color-mix(in srgb, var(--ink) 28%, transparent) 26%, color-mix(in srgb, var(--ink) 0%, transparent) 48%)')
    expect(THEME_CSS).toContain('linear-gradient(to bottom, color-mix(in srgb, var(--ink) 34%, transparent) 0%, color-mix(in srgb, var(--ink) 0%, transparent) 18%)')
    expect(on.deps.bundleId).toBe(BUNDLE_ID)

    const off = await render()
    expect(off.html).not.toContain('site-header-over')
    expect(off.html).not.toContain('header.js')
    expect(styleOf(off.html)).toBe(THEME_CSS)
    expect(off.csp).toContain(styleHash(THEME_CSS))
  })

  it('reserves a leading hero in the static HTML and leaves every other page solid', async () => {
    const photo = 'med_00000000000000000000000009'
    const image = (id: string, type: 'Hero' | 'VideoHero') => ({
      id,
      type,
      v: 1,
      props: type === 'VideoHero'
        ? { heading: 'Watch', subheading: 'A film', poster: { media: photo, alt: 'Still' }, video: '' }
        : { heading: 'Keep them warm', subheading: 'Blankets and food.', image: { media: photo, alt: 'A dog' } },
    })
    const story = { id: 'b_text0001', type: 'RichText', v: 1, props: { content: richTextFromParagraphs(['A story.']) } }
    const onHeader = { id: 'sp_header', doc: header({ overHero: true, appearance: 'dark' }) }
    async function draw(blocks: PageDoc['blocks']) {
      return renderPageHtml({ doc: { ...emptyPageDoc('Home'), blocks }, pageId: 'pg_home', versionId: 'ver_1', path: '/', site: site({ header: onHeader }) })
    }

    const hero = await draw([image('b_hero0001', 'Hero'), story])
    expect(hero.html).toMatch(/<header class="[^"]*\bjs-over\b/)
    expect(hero.html).toContain('class="hero hero-lead"')
    expect(hero.html).toContain('class="over-frame"')
    expect(hero.html.indexOf('<header')).toBeLessThan(hero.html.indexOf('class="hero-reserve '))
    const reserve = hero.html.slice(hero.html.indexOf('class="hero-reserve '), hero.html.indexOf('hero-media', hero.html.indexOf('class="hero-reserve ')))
    expect(reserve).toContain('aria-hidden="true"')
    expect(reserve).toContain('inert')
    expect(reserve).toContain('reserve-menu')
    expect(reserve).not.toMatch(/<details|<summary|nav-panel|\sid="/)

    const video = await draw([image('b_video001', 'VideoHero')])
    expect(video.html).toMatch(/<header class="[^"]*\bjs-over\b/)
    expect(video.html).toContain('class="hero hero-lead"')
    expect(video.html).toContain('hero-reserve')
    const videoReserve = video.html.slice(video.html.indexOf('class="hero-reserve '), video.html.indexOf('hero-media', video.html.indexOf('class="hero-reserve ')))
    expect(videoReserve).not.toMatch(/<details|<summary/)

    const carousel = await draw([{
      id: 'b_hero0001',
      type: 'Hero',
      v: 1,
      props: {
        mode: 'image-carousel',
        heading: 'Keep them warm',
        slides: [
          { heading: 'One', image: { media: photo, alt: 'A' } },
          { heading: 'Two', image: { media: photo, alt: 'B' } },
        ],
      },
    }])
    expect(carousel.html).toMatch(/<header class="[^"]*\bjs-over\b/)
    expect(carousel.html).toContain('class="over-frame"')
    expect(carousel.html).not.toContain('class="hero-reserve')
    expect(carousel.html).not.toContain('class="hero hero-lead"')

    const later = await draw([story, image('b_hero0001', 'Hero')])
    expect(later.html).not.toMatch(/<header class="[^"]*\bjs-over\b/)
    expect(later.html).not.toContain('class="over-frame"')
    expect(later.html).not.toContain('class="hero-reserve')
    expect(later.html).not.toContain('class="hero hero-lead"')
  })

  it('renders the same bytes when overHero is false or omitted', async () => {
    const { overHero: _off, ...omitted } = header()
    void _off
    const explicit = await render({ header: { id: 'sp_header', doc: header({ overHero: false }) } })
    // The key is absent on purpose: old saves omit it, and that must match an explicit false.
    const missing = await render({ header: { id: 'sp_header', doc: omitted as HeaderDoc } })
    expect(explicit.html).toBe(missing.html)
    expect(explicit.csp).toBe(missing.csp)
  })

  it('reads a custom ink from the see-through sheet, and appends a logo pill only when a colour is set', async () => {
    const defaults = defaultBrandDoc()
    const headerOn = { id: 'sp_header', doc: header({ overHero: true, appearance: 'dark' }) }
    const stock = await render({ header: headerOn, brand: defaults, themeCss: themeCssFromTokens(defaults.tokens, defaults.fonts) })
    expect(styleOf(stock.html)).toBe(THEME_CSS + OVER_HERO_CSS)
    expect(stock.csp).toContain(styleHash(styleOf(stock.html)))

    const ink = { ...defaults, tokens: { ...defaults.tokens, ink: '#102030' } }
    const inkCss = themeCssFromTokens(ink.tokens, ink.fonts)
    const inkPage = await render({ header: headerOn, brand: ink, themeCss: inkCss })
    expect(styleOf(inkPage.html)).toBe(inkCss + OVER_HERO_CSS)
    expect(inkCss).toContain('--ink: #102030')
    expect(OVER_HERO_CSS).toContain('color-mix(in srgb, var(--ink) 72%, transparent)')
    expect(styleOf(inkPage.html)).toContain('.site-header-dark.site-header-over.js-over:not(.is-solid) .site-title { background: transparent;')
    expect(styleOf(inkPage.html)).not.toContain('.ft-logo { background: var(--paper); }')
    expect(styleOf(inkPage.html)).not.toContain('#112233')
    expect(inkPage.csp).toContain(styleHash(styleOf(inkPage.html)))

    const paper = { ...defaults, tokens: { ...defaults.tokens, paper: '#fff1e0' } }
    const paperCss = themeCssFromTokens(paper.tokens, paper.fonts)
    const paperPage = await render({ header: headerOn, brand: paper, themeCss: paperCss })
    expect(styleOf(paperPage.html)).toBe(paperCss + OVER_HERO_CSS)
    expect(styleOf(paperPage.html)).not.toContain('.site-title { background: var(--paper); }')
    expect(styleOf(paperPage.html)).toContain('background: transparent;')
    expect(paperPage.csp).toContain(styleHash(styleOf(paperPage.html)))

    const pillBrand = { ...defaults, tokens: { ...defaults.tokens, logoPill: '#112233' } }
    const pillCss = themeCssFromTokens(pillBrand.tokens, pillBrand.fonts)
    const pillPage = await render({ header: headerOn, brand: pillBrand, themeCss: pillCss })
    const pill = '\n.site-header-over.js-over:not(.is-solid) .site-title { background: #112233; }\n'
    expect(styleOf(pillPage.html)).toBe(pillCss + OVER_HERO_CSS + pill)
    expect(styleOf(pillPage.html)).toContain('.site-header-dark.site-header-over.js-over:not(.is-solid) .site-title { background: transparent;')
    expect(pillPage.csp).toContain(styleHash(styleOf(pillPage.html)))

    const accent = { ...defaults, tokens: { ...defaults.tokens, accent: '#113399' } }
    const accentCss = themeCssFromTokens(accent.tokens, accent.fonts)
    const accentPage = await render({ header: headerOn, brand: accent, themeCss: accentCss })
    expect(styleOf(accentPage.html)).toBe(accentCss + OVER_HERO_CSS)
    expect(accentPage.csp).toContain(styleHash(styleOf(accentPage.html)))
  })
})

function runHeaderJs(opts: { firstClass: string | null; scrollY?: number; detailsOpen?: boolean; stripBottom?: number | null; headerHeight?: number }) {
  const classes = new Set<string>()
  let strip = ''
  const rootVars: Record<string, string> = {}
  const metrics = { headerHeight: opts.headerHeight ?? 64 }
  const listeners: { type: string; fn: () => void }[] = []
  const windowListeners: Record<string, () => void> = {}
  const headerEl = {
    classList: {
      add(name: string) { classes.add(name) },
      toggle(name: string, on?: boolean) {
        if (on) classes.add(name)
        else classes.delete(name)
      },
      contains(name: string) { return classes.has(name) },
    },
    style: { setProperty(_name: string, value: string) { strip = value } },
    getBoundingClientRect() { return { height: metrics.headerHeight, bottom: 0 } },
    querySelector(sel: string) {
      if (sel === 'details[open]') return opts.detailsOpen ? {} : null
      return null
    },
    addEventListener(type: string, fn: () => void) { listeners.push({ type, fn }) },
  }
  const banner = opts.stripBottom == null ? null : { getBoundingClientRect: () => ({ bottom: opts.stripBottom }) }
  const sandbox = {
    document: {
      documentElement: { style: { setProperty(name: string, value: string) { rootVars[name] = value } } },
      querySelector(sel: string) {
        if (sel === '.site-header-over') return headerEl
        if (sel === 'main > :first-child') return opts.firstClass == null ? null : { className: opts.firstClass }
        if (sel === '.banner') return banner
        return null
      },
    },
    window: {
      scrollY: opts.scrollY ?? 0,
      addEventListener(type: string, fn: () => void) { windowListeners[type] = fn },
    },
  }
  runInNewContext(HEADER_JS, sandbox)
  return {
    classes,
    strip: () => strip,
    headerVar: () => rootVars['--sb-header-h'],
    setHeaderHeight(h: number) { metrics.headerHeight = h },
    setScroll(y: number) {
      sandbox.window.scrollY = y
      windowListeners.scroll?.()
    },
    resize() { windowListeners.resize?.() },
    toggle() { listeners.find((l) => l.type === 'toggle')?.fn() },
    setStrip(bottom: number) { opts.stripBottom = bottom },
  }
}

const PHOTO = 'med_00000000000000000000000009'

function photoEntry(overrides: Partial<MediaCatalogEntry> = {}): MediaCatalogEntry {
  return {
    id: PHOTO,
    width: 1200,
    height: 800,
    alt: 'A dog in care',
    decorative: false,
    status: 'ready',
    kind: 'image',
    mime: 'image/jpeg',
    cropRatios: [],
    ...overrides,
  }
}

function child(n: number, extra: { featured?: boolean; image?: { media: string; alt?: string; decorative?: boolean } | undefined } = {}) {
  return {
    id: `b_tile000${n}`,
    label: `Tile ${n}`,
    target: { type: 'url' as const, url: `/tile-${n}` },
    ...extra,
  }
}

describe('mega menu photo tiles', () => {
  it('renders up to five lazy photo tiles after the text links', async () => {
    const items: MenuDoc = {
      schemaVersion: 1,
      items: [
        {
          id: 'b_about001',
          label: 'About',
          target: { type: 'url', url: '/about' },
          children: [
            child(1, { featured: true, image: { media: PHOTO, alt: 'Kennel' } }),
            child(2, { featured: true, image: { media: PHOTO } }),
            child(3, { featured: true, image: { media: PHOTO, decorative: true } }),
            child(4, { featured: true }),
            child(5, { featured: true, image: { media: PHOTO, alt: 'Fifth' } }),
            child(6, { featured: true, image: { media: PHOTO, alt: 'Sixth' } }),
          ],
        },
      ],
    }
    const rendered = await render({
      header: { id: 'sp_header', doc: header({ style: 'mega' }) },
      menus: { main: { id: 'sp_menu', doc: items } },
      media: { [PHOTO]: photoEntry() },
    })
    const panel = rendered.html.match(/<nav class="nav nav-mega"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? ''
    expect(panel.indexOf('nav-mega-tiles')).toBeLessThan(panel.indexOf('nav-mega-links'))
    expect(panel).toContain('class="nav-group-title" href="/about"')
    expect(panel).toContain('>Tile 6</a>')
    expect(panel.split('class="tile tile-lg"').length - 1).toBe(2)
    expect(panel.split('class="tile tile-sm"').length - 1).toBe(2)
    expect(panel.split('class="tile tile-sm tile-text"').length - 1).toBe(1)
    expect(panel).not.toContain('Alt Sixth')
    expect(panel).not.toContain('>Tile 6</span>')
    const photo = panel.match(/<a class="tile tile-lg" href="\/tile-1">([\s\S]*?)<\/a>/)?.[1] ?? ''
    expect(photo).toContain('src="/media/med_00000000000000000000000009-640.webp"')
    expect(photo).toContain('srcset="')
    expect(photo).toContain('/media/med_00000000000000000000000009-320.webp 320w')
    expect(photo).toContain('sizes="(max-width: 1023px) 45vw, 28rem"')
    expect(photo).not.toContain('100vw')
    expect(photo).toContain('width="1200"')
    expect(photo).toContain('height="800"')
    expect(photo).toContain('loading="lazy"')
    expect(photo).toContain('decoding="async"')
    expect(photo).toContain('alt="Kennel"')
    expect(photo).not.toContain('<picture')
    expect(panel).toContain('alt="A dog in care"')
    // Vue SSR writes an empty alt as a bare attribute. HTML parses that as alt="".
    expect(panel).toMatch(/\salt(?:=\"\"|(?=[\s/>]))/)
    expect(rendered.deps.media).toContain(PHOTO)
    expect(styleOf(rendered.html)).toBe(THEME_CSS + TILE_CSS)
    expect(TILE_CSS).toContain('.nav-mega-tiles .tile:focus-visible { outline:3px solid var(--accent);outline-offset:2px;}')
    expect(THEME_CSS).not.toContain('nav-mega-tiles')
    expect(rendered.deps.bundleId).toBe(BUNDLE_ID)
  })

  it('uses a text tile when the photo is missing from the library', async () => {
    const items: MenuDoc = {
      schemaVersion: 1,
      items: [{
        id: 'b_about001',
        label: 'About',
        target: { type: 'url', url: '/about' },
        children: [child(1, { featured: true, image: { media: PHOTO, alt: 'Gone' } })],
      }],
    }
    const rendered = await render({
      header: { id: 'sp_header', doc: header({ style: 'mega' }) },
      menus: { main: { id: 'sp_menu', doc: items } },
      mediaComplete: true,
    })
    expect(rendered.html).toContain('class="tile tile-lg tile-text"')
    expect(rendered.html).not.toContain('<img')
    expect(rendered.html).not.toContain(PHOTO)
    expect(rendered.deps.media).not.toContain(PHOTO)
  })

  it('shows a placeholder tile in preview when the photo is not in the library', async () => {
    const items: MenuDoc = {
      schemaVersion: 1,
      items: [{
        id: 'b_about001',
        label: 'About',
        target: { type: 'url', url: '/about' },
        children: [child(1, { featured: true, image: { media: PHOTO, alt: 'Gone' } })],
      }],
    }
    const rendered = await render({
      header: { id: 'sp_header', doc: header({ style: 'mega' }) },
      menus: { main: { id: 'sp_menu', doc: items } },
      preview: true,
    })
    expect(rendered.html).toContain('data-sample-photo')
    expect(rendered.html).toContain('width="640"')
    expect(rendered.html).toContain('height="420"')
    expect(rendered.html).toContain('loading="lazy"')
    expect(rendered.html).toContain('decoding="async"')
  })

  it('does not render tiles in other header styles, or when none are featured', async () => {
    const featured: MenuDoc = {
      schemaVersion: 1,
      items: [{
        id: 'b_about001',
        label: 'About',
        target: { type: 'url', url: '/about' },
        children: [child(1, { featured: true, image: { media: PHOTO, alt: 'Kennel' } })],
      }],
    }
    const simple = await render({
      header: { id: 'sp_header', doc: header({ style: 'simple' }) },
      menus: { main: { id: 'sp_menu', doc: featured } },
      media: { [PHOTO]: photoEntry() },
    })
    expect(simple.html).not.toContain('class="tile')
    expect(simple.html).toContain('>Tile 1</a>')
    expect(styleOf(simple.html)).toBe(THEME_CSS)
    expect(simple.deps.media).not.toContain(PHOTO)

    const plain = await render({ header: { id: 'sp_header', doc: header({ style: 'mega' }) } })
    const explicit = await render({
      header: { id: 'sp_header', doc: header({ style: 'mega' }) },
      menus: {
        main: {
          id: 'sp_menu',
          doc: {
            schemaVersion: 1,
            items: [
              { id: 'b_home0001', label: 'Home', target: { type: 'url', url: '/' }, children: [] },
              {
                id: 'b_about001',
                label: 'About',
                target: { type: 'url', url: '/about' },
                children: [{ id: 'b_team0001', label: 'Our team', target: { type: 'url', url: '/about/team' }, featured: false }],
              },
            ],
          },
        },
      },
    })
    expect(explicit.html).toBe(plain.html)
    expect(explicit.html).toContain('<ul class="nav-mega-panel nav-mega-links">')
    expect(explicit.html).not.toContain('nav-mega-tiles')
  })

  it('renders an svg tile without a raster srcset and skips a video', async () => {
    const items: MenuDoc = {
      schemaVersion: 1,
      items: [{
        id: 'b_about001',
        label: 'About',
        target: { type: 'url', url: '/about' },
        children: [
          child(1, { featured: true, image: { media: PHOTO, alt: 'Mark' } }),
          child(2, { featured: true, image: { media: 'med_0000000000000000000000000A', alt: 'Clip' } }),
        ],
      }],
    }
    const rendered = await render({
      header: { id: 'sp_header', doc: header({ style: 'mega' }) },
      menus: { main: { id: 'sp_menu', doc: items } },
      media: {
        [PHOTO]: photoEntry({ kind: 'svg', mime: 'image/svg+xml', width: 80, height: 40 }),
        med_0000000000000000000000000A: photoEntry({ id: 'med_0000000000000000000000000A', kind: 'video', mime: 'video/mp4' }),
      },
    })
    expect(rendered.html).toContain('src="/media/med_00000000000000000000000009.svg"')
    expect(rendered.html).toContain('width="80"')
    expect(rendered.html).toContain('height="40"')
    expect(rendered.html).not.toContain('srcset=')
    expect(rendered.html).toContain('class="tile tile-lg"')
    expect(rendered.html).toContain('class="tile tile-lg tile-text"')
    expect(rendered.html).not.toContain('class="tile tile-sm')
    expect(rendered.html).toContain('>Tile 2<svg class="nav-arw"')
    expect(rendered.deps.media).toContain(PHOTO)
    expect(rendered.deps.media).not.toContain('med_0000000000000000000000000A')
  })

  it('puts the banner message and a second Donate in the phone drawer only', async () => {
    const message = 'Report an ill or injured animal'
    const withLink = await render({
      header: { id: 'sp_header', doc: header({ style: 'mega', cta: { label: 'Donate', target: { type: 'url', url: 'https://example.org/donate' }, icon: 'heart' } }) },
      banner: {
        id: 'sp_banner',
        doc: {
          schemaVersion: 1,
          enabled: true,
          message,
          link: { label: 'Get help', target: { type: 'url', url: 'https://example.org/help' } },
          tone: 'urgent',
        },
      },
    })
    const body = withLink.html.slice(withLink.html.indexOf('<body'))
    const drawerStart = body.indexOf('<details class="nav nav-hamburger')
    const drawer = body.slice(drawerStart, body.indexOf('</header>'))
    expect(drawer).toContain(`class="nav-report" href="https://example.org/help">${message}`)
    expect(drawer).toContain('class="cta-btn nav-donate-wide"')
    expect(drawer).toContain('class="ico-heart"')
    const bar = body.slice(0, drawerStart)
    expect(bar).not.toContain('nav-report')
    expect(bar).not.toContain('nav-donate-wide')
    expect(bar).toContain('class="cta-btn"')

    const noLink = await render({
      banner: {
        id: 'sp_banner',
        doc: { schemaVersion: 1, enabled: true, message: 'Winter appeal is open', link: null, tone: 'info' },
      },
    })
    expect(noLink.html).not.toContain('class="nav-report"')
  })
})

describe('see-through header script', () => {
  it('floats over a hero and turns solid after scrolling or when a menu is open', () => {
    const view = runHeaderJs({ firstClass: 'hero', stripBottom: 28, headerHeight: 73.6 })
    expect(view.classes.has('js-over')).toBe(true)
    expect(view.classes.has('is-solid')).toBe(false)
    expect(view.strip()).toBe('28px')
    expect(view.headerVar()).toBe('74px')

    // Turning solid on scroll does not re-pad the hero (no jump mid-scroll).
    view.setHeaderHeight(64)
    view.setScroll(41)
    expect(view.classes.has('is-solid')).toBe(true)
    expect(view.headerVar()).toBe('74px')
    // Back at the top the transparent bar is measured again (for example after the title wraps).
    view.setHeaderHeight(91)
    view.setScroll(0)
    expect(view.classes.has('is-solid')).toBe(false)
    expect(view.headerVar()).toBe('91px')

    view.setStrip(-12)
    view.resize()
    expect(view.strip()).toBe('0px')
    expect(view.headerVar()).toBe('91px')

    const open = runHeaderJs({ firstClass: 'hero extra', detailsOpen: true, stripBottom: null, headerHeight: 80 })
    expect(open.classes.has('js-over')).toBe(true)
    expect(open.classes.has('is-solid')).toBe(true)
    expect(open.strip()).toBe('0px')
    expect(open.headerVar()).toBe('80px')
  })

  it('stays solid when the first block is not a hero', () => {
    for (const firstClass of ['section', 'vcar', 'hero-inner', null]) {
      const view = runHeaderJs({ firstClass, headerHeight: 80 })
      expect(view.classes.has('js-over')).toBe(false)
      expect(view.classes.has('is-solid')).toBe(false)
      expect(view.headerVar()).toBeUndefined()
    }
  })
})
