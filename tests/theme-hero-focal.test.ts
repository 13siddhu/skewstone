// Built-in "showcase" theme, Hero size and photo focal points: the showcase look without per-section CSS.
import { describe, expect, it } from 'vitest'
import { Hero, SAMPLE_MEDIA_ID } from '../shared/blocks/library'
import { validateBrandDoc, defaultBrandDoc, migrateBrandDoc } from '../shared/brand'
import { emptyPageDoc } from '../shared/page'
import { HERO_SIZE_CSS } from '../shared/theme-css'
import { THEME_KEYS, themeLayerCss } from '../shared/themes'
import { sanitizeCss } from '../shared/css/sanitize'
import { renderPageHtml } from '../server/services/render'
import { SECTION_CASES, SECTION_RENDER } from './fixtures/sections-default/cases'

const base = SECTION_CASES.find((entry) => entry.name === 'all-blocks-default')!.site
const heroSample = Hero.sample as Record<string, unknown>

function heroDoc(props: Record<string, unknown>) {
  const doc = emptyPageDoc('Sections')
  doc.blocks = [{ id: 'b_hero', type: 'Hero', v: 1, props }]
  return doc
}

const styleOf = (html: string) => html.match(/<style>([\s\S]*?)<\/style>/)![1]!

describe('built-in themes', () => {
  it('accepts a known theme, rejects an unknown one, and reads an old free-text theme as default', () => {
    expect(validateBrandDoc({ ...defaultBrandDoc(), theme: 'showcase' }).ok).toBe(true)
    const bad = validateBrandDoc({ ...defaultBrandDoc(), theme: 'neon' })
    expect(bad.ok).toBe(false)
    expect((migrateBrandDoc({ ...defaultBrandDoc(), theme: 'legacy-name' }) as { theme: string }).theme).toBe('default')
    expect(THEME_KEYS).toContain('showcase')
  })

  it('the showcase layer passes the site CSS sanitiser', () => {
    expect(() => sanitizeCss(themeLayerCss('showcase'), { scope: 'site', mode: 'check' })).not.toThrow()
    expect(themeLayerCss('default')).toBe('')
  })

  it('adds the theme under the site CSS, and nothing for the default theme', async () => {
    const plain = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc(heroSample), site: { ...base, brand: { ...defaultBrandDoc(), customCss: '.zz-site{color:red}' } } })
    const themed = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc(heroSample), site: { ...base, brand: { ...defaultBrandDoc(), theme: 'showcase', customCss: '.zz-site{color:red}' } } })
    expect(styleOf(plain.html)).not.toContain('.split picture::before')
    const css = styleOf(themed.html)
    expect(css).toContain('.split picture::before')
    expect(css.indexOf('.split picture::before')).toBeLessThan(css.indexOf('.zz-site'))
    expect(themed.html).toContain(themed.csp.match(/'sha256-[^']+'/)![0])
  })
})

describe('Hero size', () => {
  it('validates the size and renders a class, adding the size CSS only when used', async () => {
    expect(Hero.props.safeParse({ ...heroSample, size: 'tall' }).success).toBe(true)
    expect(Hero.props.safeParse({ ...heroSample, size: 'huge' }).success).toBe(false)
    const tall = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc({ ...heroSample, size: 'tall' }), site: base })
    expect(tall.html).toContain('<section class="hero hero-tall"')
    expect(styleOf(tall.html)).toContain(HERO_SIZE_CSS)
    const none = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc(heroSample), site: base })
    expect(none.html).toContain('<section class="hero"')
    expect(styleOf(none.html)).not.toContain('hero-tall')
  })
})

describe('focal points', () => {
  it('positions a photo on its focal point with a page rule, not an inline style', async () => {
    const entry = base.media[SAMPLE_MEDIA_ID]!
    const site = { ...base, media: { ...base.media, [SAMPLE_MEDIA_ID]: { ...entry, width: 2000, height: 1000, focalX: 1000, focalY: 300 } } }
    const out = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc(heroSample), site })
    expect(out.html).toContain('class="fp-50-30"')
    expect(styleOf(out.html)).toContain('img.fp-50-30{object-position:50% 30%}')
    expect(out.html).not.toMatch(/<img[^>]* style=/)
  })

  it('leaves a photo without a focal point, or with an approved crop for the slot, alone', async () => {
    const entry = base.media[SAMPLE_MEDIA_ID]!
    const plain = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc(heroSample), site: base })
    expect(plain.html).not.toContain('fp-')
    const cropped = { ...base, media: { ...base.media, [SAMPLE_MEDIA_ID]: { ...entry, width: 2000, height: 1000, focalX: 1000, focalY: 300, cropRatios: ['16:9'], cropWidths: { '16:9': 1600 } } } }
    const out = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc(heroSample), site: cropped })
    expect(out.html).not.toContain('fp-')
  })
})
