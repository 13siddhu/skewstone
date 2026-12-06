// Glass across a whole site (ADR 0027, 6 Dec 2026 addendum): the header button, Numbers, the donation box,
// gallery photos and the Testimonials plugin get hooks only when glass is on, nothing nests, and the plugin
// step-aside rule follows the plugin CSS.
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it } from 'vitest'
import { GLASS_HOOKS, GLASS_PLUGIN_STEP_ASIDE_CSS, GLASS_STEP_ASIDE_CSS, GLASS_TYPES } from '../shared/glass'
import { hookGlass, renderPageHtml, type SiteRenderContext } from '../server/services/render'
import { defaultSitePartDoc, type HeaderDoc } from '../shared/site-parts'
import { emptyPageDoc, type PageDoc } from '../shared/page'
import { Stats } from '../shared/blocks/library'

const header: HeaderDoc = { ...(defaultSitePartDoc('header') as HeaderDoc), style: 'simple', menuKey: 'main', cta: { label: 'Give food', target: { type: 'url', url: '/give-food/' }, icon: 'heart' } }

function site(glass?: SiteRenderContext['glass']): SiteRenderContext {
  return {
    name: 'Example charity',
    origin: 'https://example.org',
    titlePattern: '{page} | {site}',
    allowIndexing: true,
    defaultSocialImage: null,
    tracking: { ga4: null, gtm: null, plausible: null, cookiebot: null },
    header: { id: 'sp_header', doc: header },
    footer: null,
    banner: null,
    menus: {},
    pagesById: {},
    media: {},
    embeds: {},
    ...(glass ? { glass } : {}),
  }
}

const doc: PageDoc = { ...emptyPageDoc('Home'), blocks: [{ id: 'b_stats0001', type: 'Stats', v: 1, props: Stats.sample as Record<string, unknown> }] }
const render = (glass?: SiteRenderContext['glass']) => renderPageHtml({ doc, pageId: 'pg_home', versionId: 'ver_1', path: '/', site: site(glass) })

describe('glass across the site', () => {
  it('lists every hookable type with its kind', () => {
    expect(GLASS_TYPES).toEqual({
      Hero: 'button', VideoHero: 'button', CallToAction: 'button', CardGrid: 'card', Stats: 'card', DonationEmbed: 'card', Gallery: 'lens',
      TextAndImage: 'lens', StoryBeforeAfter: 'lens', FAQ: 'card', 'gift-tiers/Tiers': 'card', 'testimonials/Testimonials': 'card',
      SiteHeader: 'button', SiteFooter: 'button',
    })
  })

  it('hooks the header button and the Numbers strip only when glass is on', async () => {
    const off = (await render()).html
    expect(off).not.toContain('data-glass')
    expect((await render({ enabled: false, types: {} })).html).toBe(off)
    const on = (await render({ enabled: true, types: {} })).html
    expect(on).toMatch(/<a class="cta-btn" href="\/give-food\/" data-glass="button">/)
    expect(on).toMatch(/<div class="stats" data-glass="card">/)
    expect(on).not.toMatch(/class="stat[^s"][^"]*"[^>]*data-glass/)
    expect(on).toContain(GLASS_STEP_ASIDE_CSS)
    expect(on).toContain('<script type="module" src="/glass.js"></script>')
    expect(on).toMatch(/<a class="site-title" href="\/" data-glass="button">/)
    // The hidden layout copy of the header button is never hooked.
    expect(on).not.toMatch(/tabindex="-1"[^>]*data-glass/)
  })

  it('turns off per type: SiteHeader off keeps the header button the theme\'s', async () => {
    const on = (await render({ enabled: true, types: { SiteHeader: { off: true } } })).html
    expect(on).not.toMatch(/class="cta-btn"[^>]*data-glass/)
    expect(on).toMatch(/<div class="stats" data-glass="card">/)
  })

  it('hooks gallery photos as lenses, testimonials as cards and the donation box as one card, with nothing inside them', async () => {
    const bag = { needsGlassJs: false }
    const gallery = h('div', { class: 'gallery' }, [h('picture', { class: '' }, [h('img', { src: '/a.webp' })]), h('picture', {}, [h('img', { src: '/b.webp' })])])
    expect(hookGlass(gallery, GLASS_HOOKS.Gallery, bag)).toBe(true)
    expect((await renderToString(gallery)).match(/<picture[^>]*data-glass="lens"/g)).toHaveLength(2)
    const quotes = h('section', { 'data-sb-plugin': 'testimonials/Testimonials' }, [h('div', { class: 'testimonials' }, [h('h2', 'What neighbours say'), h('ul', [h('li', [h('p', 'Kind')]), h('li', [h('p', 'Warm')])])])])
    hookGlass(quotes, GLASS_HOOKS['testimonials/Testimonials'], bag)
    expect((await renderToString(quotes)).match(/<li data-glass="card"/g)).toHaveLength(2)
    const donate = h('div', { class: 'donate-box' }, [h('div', { class: 'donate-preview' }, [h('ul', [h('li', 'x')]), h('button', { class: 'btn' }, 'Continue')])])
    hookGlass(donate, GLASS_HOOKS.DonationEmbed, bag)
    const html = await renderToString(donate)
    expect(html.match(/data-glass/g)).toHaveLength(1)
    expect(html).toContain('<div class="donate-box" data-glass="card">')
    expect(bag.needsGlassJs).toBe(true)
  })

  it('hooks the phone menu button and drawer, FAQ items, split and before/after photos, gift tiers and the footer logo', async () => {
    const bag = { needsGlassJs: false }
    const menu = h('details', { class: 'nav nav-hamburger' }, [h('summary', [h('span')]), h('div', { class: 'nav-panel' }, [h('a', { href: '/' }, 'Home'), h('a', { class: 'cta-btn nav-donate-wide' }, 'Give')])])
    hookGlass(menu, GLASS_HOOKS.SiteHeader, bag)
    const m = await renderToString(menu)
    expect(m).toContain('<summary data-glass="button">')
    expect(m).toContain('<div class="nav-panel" data-glass="card">')
    expect(m.match(/data-glass/g)).toHaveLength(2)
    const faq = h('div', { class: 'faq' }, [h('details', [h('summary', 'Q'), h('p', 'A')])])
    hookGlass(faq, GLASS_HOOKS.FAQ, bag)
    expect(await renderToString(faq)).toContain('<details data-glass="card">')
    const split = h('div', { class: 'split' }, [h('div', { class: 'split-copy' }, [h('p', 'x')]), h('picture', [h('img', { src: '/a.webp' })])])
    hookGlass(split, GLASS_HOOKS.TextAndImage, bag)
    expect(await renderToString(split)).toContain('<picture data-glass="lens">')
    const tiers = h('section', { class: 'gift-tiers' }, [h('div', { class: 'gift-wrap' }, [h('ul', [h('li', [h('p', '£10')]), h('li', [h('p', '£25')])])])])
    hookGlass(tiers, GLASS_HOOKS['gift-tiers/Tiers'], bag)
    expect((await renderToString(tiers)).match(/<li data-glass="card"/g)).toHaveLength(2)
    const foot = h('footer', [h('a', { class: 'ft-logo', href: '/' }, 'Logo'), h('nav', { class: 'ft-links' }, [h('a', { href: '/a' }, 'A')])])
    hookGlass(foot, GLASS_HOOKS.SiteFooter, bag)
    const f = await renderToString(foot)
    expect(f).toContain('<a class="ft-logo" href="/" data-glass="button">')
    expect(f.match(/data-glass/g)).toHaveLength(1)
  })

  it('steps plugin surfaces aside with the plugin rule\'s own specificity', () => {
    expect(GLASS_PLUGIN_STEP_ASIDE_CSS['testimonials/Testimonials']).toMatch(/^\[data-sb-plugin="testimonials\/Testimonials"\] \.testimonials li:where\(\[data-glass-ready\]\)\{/)
    expect(GLASS_STEP_ASIDE_CSS).toContain('.donate-box:has(.donate-preview):where([data-glass-ready]){background:transparent}')
  })
})
