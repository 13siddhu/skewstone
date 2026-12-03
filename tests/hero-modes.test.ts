import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Hero, SAMPLE_MEDIA_ID, SAMPLE_VIDEO_ID, VideoHero } from '../shared/blocks/library'
import { emptyPageDoc } from '../shared/page'
import { HERO_CAROUSEL_CSS, HERO_VIDEO_CSS, THEME_CSS } from '../shared/theme-css'
import { HERO_JS, renderPageHtml, styleHash } from '../server/services/render'
import { HERO_MODE_CASES, SECTION_CASES, SECTION_RENDER } from './fixtures/sections-default/cases'

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/item5')
const site = SECTION_CASES.find((entry) => entry.name === 'all-blocks-default')!.site
const heroSample = Hero.sample as Record<string, unknown>

function bodyOf(html: string): string {
  const start = html.indexOf('<body>')
  const end = html.lastIndexOf('</body>')
  return html.slice(start, end)
}

// Frozen item 5 markup (tests/fixtures/item5). scripts/regen-golden.ts does not write those files.
// Strip the style block and CSP sha256 hashes, then keep the body, so a later THEME_CSS change leaves this check alone.
function item5Markup(html: string): string {
  const stripped = html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/'sha256-[^']*'/g, '')
  return bodyOf(stripped)
}

function heroSection(html: string): string {
  const start = html.indexOf('<section class="hero"')
  const end = html.indexOf('</section>', start)
  return html.slice(start, end + '</section>'.length)
}

function heroDoc(id: string, props: Record<string, unknown>, type = 'Hero') {
  const doc = emptyPageDoc('Sections')
  doc.blocks = [{ id, type, v: 1, props }]
  return doc
}

describe('hero modes', () => {
  it('keeps an old hero and mode image identical to the item 5 body markup', async () => {
    const expected = readFileSync(join(fixtureDir, 'hero-one.html'), 'utf8')
    const old = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc('b_hero', heroSample), site })
    const image = await renderPageHtml({ ...SECTION_RENDER, doc: heroDoc('b_hero', { ...heroSample, mode: 'image' }), site })
    expect(item5Markup(old.html)).toBe(expected)
    expect(item5Markup(image.html)).toBe(expected)
    expect(old.html).toContain('<style>' + THEME_CSS + '</style>')
    expect(old.html).not.toContain('/hero.js')
    expect(image.html).not.toContain('/hero.js')
    const allBlocks = SECTION_CASES.find((entry) => entry.name === 'all-blocks-default')!
    const all = await renderPageHtml({ ...SECTION_RENDER, doc: allBlocks.doc, site: allBlocks.site })
    expect(heroSection(old.html)).toBe(heroSection(all.html))
  })

  // Changed on purpose (3 Dec 2026): a looping clip longer than five seconds needs a pause control (WCAG 2.2.2), so
  // a video hero now carries a hidden pause button, its CSS and hero.js. Everything else is the item 5 markup.
  it('keeps the item 5 video hero markup, plus a hidden pause button and hero.js', async () => {
    const expected = readFileSync(join(fixtureDir, 'videohero-one.html'), 'utf8')
    const rendered = await renderPageHtml({
      ...SECTION_RENDER,
      doc: heroDoc('b_videohero', VideoHero.sample as Record<string, unknown>, 'VideoHero'),
      site,
    })
    expect(item5Markup(rendered.html)).toBe(expected)
    expect(rendered.html).toContain('<style>' + THEME_CSS + HERO_VIDEO_CSS)
    expect(bodyOf(rendered.html)).not.toContain('hero-carousel')
    expect(rendered.html).toContain('<script src="/hero.js" defer></script>')
    expect(rendered.html).toMatch(/<button type="button" class="hero-video-toggle" aria-pressed="false" aria-label="Pause the background video" hidden>/)
    expect(bodyOf(rendered.html)).not.toContain('hero-film')
  })

  it('adds the full film as a link to the file and a dialog with controls and a transcript, never autoplayed', async () => {
    const film = { video: 'med_00000000000000000000000003', label: 'Watch the 40-second film', transcript: 'First line.\n\nSecond <line>.' }
    const rendered = await renderPageHtml({
      ...SECTION_RENDER,
      doc: heroDoc('b_videohero', { ...(VideoHero.sample as Record<string, unknown>), film }, 'VideoHero'),
      site: { ...site, media: { ...site.media, [film.video]: { ...site.media[SAMPLE_VIDEO_ID]!, id: film.video } } },
    })
    const body = bodyOf(rendered.html)
    expect(body).toContain('<div class="hero-actions"><a class="btn" href="#donate">Donate now</a><a class="btn btn-film hero-film" href="/media/med_00000000000000000000000003.mp4" data-film="film-b_videohero">')
    expect(body).toContain('<dialog class="hero-film-dialog" id="film-b_videohero" aria-label="Watch the 40-second film">')
    expect(body).toMatch(/<video class="hero-film-video" controls playsinline preload="none"><source src="\/media\/med_00000000000000000000000003.mp4" type="video\/mp4"><\/video>/)
    expect(body).not.toMatch(/hero-film-video[^>]*autoplay/)
    expect(body).toContain('<details class="hero-film-transcript"><summary>Transcript</summary><p>First line.</p><p>Second &lt;line&gt;.</p></details>')
    expect(rendered.deps.media).toContain('med_00000000000000000000000003')
  })

  it('leaves the film out when its file is not in a complete media library', async () => {
    const film = { video: 'med_00000000000000000000000009' }
    const rendered = await renderPageHtml({
      ...SECTION_RENDER,
      doc: heroDoc('b_videohero', { ...(VideoHero.sample as Record<string, unknown>), film }, 'VideoHero'),
      site: { ...site, mediaComplete: true, media: { ...site.media } },
    })
    expect(bodyOf(rendered.html)).not.toContain('hero-film')
  })

  it('validates the film: a library video, a short label, an optional transcript', () => {
    const base = VideoHero.sample as Record<string, unknown>
    expect(VideoHero.props.safeParse({ ...base, film: { video: SAMPLE_VIDEO_ID } }).success).toBe(true)
    expect(VideoHero.props.safeParse({ ...base, film: { video: 'not-a-media-id' } }).success).toBe(false)
    expect(VideoHero.props.safeParse({ ...base, film: { video: SAMPLE_VIDEO_ID, label: 'x'.repeat(61) } }).success).toBe(false)
    expect(VideoHero.props.safeParse({ ...base, film: { video: SAMPLE_VIDEO_ID, autoplay: true } }).success).toBe(false)
  })

  it('renders hero video mode like a video hero, and a short carousel as that single mode', async () => {
    const video = HERO_MODE_CASES.find((entry) => entry.name === 'hero-video')!
    const rendered = await renderPageHtml({ ...SECTION_RENDER, doc: video.doc, site: video.site })
    const videoHero = readFileSync(join(fixtureDir, 'videohero-one.html'), 'utf8')
    expect(item5Markup(rendered.html)).toBe(videoHero)
    expect(rendered.html).toContain('<source src="/media/' + SAMPLE_VIDEO_ID + '.mp4"')
    expect(bodyOf(rendered.html)).not.toContain('hero-carousel')
    expect(rendered.html).not.toContain(HERO_CAROUSEL_CSS)

    const shortImage = await renderPageHtml({
      ...SECTION_RENDER,
      doc: heroDoc('b_hero', { ...heroSample, mode: 'image-carousel', slides: [{ image: heroSample.image }] }),
      site,
    })
    expect(item5Markup(shortImage.html)).toBe(readFileSync(join(fixtureDir, 'hero-one.html'), 'utf8'))
    expect(shortImage.html).not.toContain('/hero.js')

    const shortVideo = await renderPageHtml({
      ...SECTION_RENDER,
      doc: heroDoc('b_herovid', { ...heroSample, mode: 'video-carousel', video: SAMPLE_VIDEO_ID, slides: [{ video: SAMPLE_VIDEO_ID }] }),
      site,
    })
    expect(item5Markup(shortVideo.html)).toBe(videoHero)
    expect(shortVideo.html).toContain('/hero.js')
  })

  it('renders a real carousel with hidden icon controls, the hero script, and carousel CSS', async () => {
    const imageCase = HERO_MODE_CASES.find((entry) => entry.name === 'hero-image-carousel')!
    const videoCase = HERO_MODE_CASES.find((entry) => entry.name === 'hero-video-carousel')!
    const image = await renderPageHtml({ ...SECTION_RENDER, doc: imageCase.doc, site: imageCase.site })
    const video = await renderPageHtml({ ...SECTION_RENDER, doc: videoCase.doc, site: videoCase.site })

    for (const rendered of [image, video]) {
      const body = bodyOf(rendered.html)
      expect(rendered.html).toContain('<style>' + THEME_CSS + HERO_CAROUSEL_CSS + '</style>')
      expect(body).toContain('aria-roledescription="carousel"')
      expect(body).toContain('aria-roledescription="slide"')
      expect(body).toContain('<div class="hero-controls" hidden>')
      expect(body).toContain('aria-label="Previous slide"')
      expect(body).toContain('aria-label="Pause"')
      expect(body).toContain('aria-label="Next slide"')
      expect(body).toContain('aria-live="off"')
      expect(body).toContain('Slide 1 of 2')
      expect(body).toContain('data-heading="A warm bed tonight"')
      expect(body).toContain('data-subheading="Blankets for every kennel."')
      expect(body).toContain('>A warm bed tonight</h1>')
      expect(body).toContain('>Blankets for every kennel.</p>')
      expect(body).toContain('tabindex="0"')
      expect(body).toContain('<span class="hero-sr">Previous slide</span>')
      expect(body).toContain('<span class="hero-sr">Pause</span>')
      expect(body).toContain('class="ico-pause"')
      expect(body).toContain('class="ico-play"')
      expect(body).toContain('<script src="/hero.js" defer></script>')
      expect(body.toLowerCase()).not.toContain('overflow')
      const csp = rendered.html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1] ?? ''
      const scriptSrc = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('script-src'))
      expect(scriptSrc).toBe("script-src 'self'")
      expect(csp).toContain(`style-src 'self' ${styleHash(THEME_CSS + HERO_CAROUSEL_CSS)}`)
      const slides = body.split('<div class="hero-slide"').slice(1)
      expect(slides).toHaveLength(2)
      expect(slides[0]!.slice(0, slides[0]!.indexOf('>'))).not.toContain('hidden')
      expect(slides[0]).toContain('data-subheading="Blankets for every kennel."')
      expect(slides[1]!.slice(0, slides[1]!.indexOf('>'))).toContain('hidden')
      expect(slides[1]).not.toContain('data-subheading')
      expect(slides[0]).toContain('loading="eager"')
      expect(slides[1]).toContain('loading="lazy"')
      expect(slides[0]).not.toContain('loading="lazy"')
    }

    const videoBody = bodyOf(video.html)
    expect(videoBody).toContain('data-src="/media/' + SAMPLE_VIDEO_ID + '.mp4"')
    expect(videoBody).toContain('data-type="video/mp4"')
    expect(videoBody).not.toContain('autoplay')
    expect(videoBody).not.toContain('<source src=')
    expect(bodyOf(image.html)).not.toContain('<video')
    expect(HERO_CAROUSEL_CSS.toLowerCase()).not.toContain('overflow')
    expect(THEME_CSS).toContain('.hero-carousel { min-height:clamp(22rem, 100vh, 52rem);min-height:clamp(22rem, 100svh, 52rem);overflow:hidden;}')
    expect(THEME_CSS).toMatch(/\.hero \{\s*position: relative;\s*min-height: min\(70vh, 36rem\);/)
    expect(THEME_CSS).not.toMatch(/\.hero \{[^}]*overflow/)
    expect(HERO_CAROUSEL_CSS).not.toContain('@keyframes')
    expect(HERO_CAROUSEL_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(HERO_JS.toLowerCase()).not.toContain('overflow')
    expect(HERO_JS).not.toContain('</script')
    expect(HERO_JS).not.toContain('document.addEventListener')
    expect(HERO_JS.toLowerCase()).not.toContain('scroll')
  })

  it('preloads a leading image hero, video hero, and carousel as AVIF at both widths', async () => {
    const base = `/media/${SAMPLE_MEDIA_ID}`
    const cases = [
      HERO_MODE_CASES.find((entry) => entry.name === 'hero-image')!,
      {
        name: 'video-hero',
        doc: heroDoc('b_videohero', VideoHero.sample as Record<string, unknown>, 'VideoHero'),
        site,
      },
      HERO_MODE_CASES.find((entry) => entry.name === 'hero-image-carousel')!,
    ]
    for (const entry of cases) {
      const rendered = await renderPageHtml({ ...SECTION_RENDER, doc: entry.doc, site: entry.site })
      const links = [...rendered.html.matchAll(/<link rel="preload"[^>]*>/g)].map((match) => match[0])
      expect(links, entry.name).toEqual([
        `<link rel="preload" as="image" href="${base}-640.avif" type="image/avif" media="(max-width: 640px)">`,
        `<link rel="preload" as="image" href="${base}-1280.avif" type="image/avif" media="(min-width: 641px)">`,
      ])
      expect(links.some((link) => /href="[^"]+\.webp"/.test(link)), entry.name).toBe(false)
    }
  })
})
