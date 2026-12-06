import { expect, test, type Page } from 'playwright/test'
import sharp from 'sharp'
import { emptyPageDoc } from '../../shared/page'
import { Hero } from '../../shared/blocks/library'
import { glassRenderConfig, renderPageHtml } from '../../server/services/render'
import { GLASS_CSS, GLASS_ENGINE_JS, GLASS_JS } from '../../server/theme/glass-assets.generated'
import { SECTION_CASES, SECTION_NOW, SECTION_RENDER } from '../fixtures/sections-default/cases'

// Liquid Glass (ADR 0027): turning glass on must not move a single box. Served on a fake origin with the page CSP,
// so a CSP violation fails the test too. SwiftShader gives headless Chrome WebGL2.
test.use({ launchOptions: { args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } })

const ORIGIN = 'http://glass.test'

async function render(glass: boolean): Promise<string> {
  const base = SECTION_CASES[0]!.site
  const doc = emptyPageDoc('Glass')
  doc.blocks = [
    { id: 'b_hero', type: 'Hero', v: 1, props: Hero.sample },
    { id: 'b_cards', type: 'CardGrid', v: 1, props: { heading: 'Where it goes', cards: [{ title: 'Bread', text: 'Every day' }, { title: 'Greens', text: 'Fresh from the farm' }, { title: 'Soup', text: 'Warm meals' }] } },
    { id: 'b_cta', type: 'CallToAction', v: 1, props: { heading: 'Give today', text: 'Every gift helps.', button: { label: 'Donate now', href: '#donate' }, tone: 'accent' } },
  ]
  const site = { ...base, glass: glass ? glassRenderConfig(true, {}) : undefined }
  return (await renderPageHtml({ ...SECTION_RENDER, doc, now: SECTION_NOW, site })).html
}

async function serve(page: Page, html: string) {
  const photo = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 60, g: 110, b: 140 } } }).webp().toBuffer()
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1] ?? ''
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    const asset: Record<string, [string, string]> = { '/glass.js': [GLASS_JS, 'text/javascript'], '/glass-engine.js': [GLASS_ENGINE_JS, 'text/javascript'], '/glass.css': [GLASS_CSS, 'text/css'] }
    if (path === '/') return route.fulfill({ body: html, contentType: 'text/html', headers: { 'content-security-policy': csp.replace(/&#39;|&apos;/g, "'") } })
    if (asset[path]) return route.fulfill({ body: asset[path]![0], contentType: asset[path]![1] })
    if (/\.(webp|avif|jpe?g|png)$/.test(path) || path.startsWith('/media/')) return route.fulfill({ body: photo, contentType: 'image/webp' })
    return route.fulfill({ status: 404, body: '' })
  })
  const violations: string[] = []
  page.on('console', (m) => { if (/Refused to|violates the following Content Security Policy/.test(m.text())) violations.push(m.text()) })
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' })
  return violations
}

const boxes = (page: Page) => page.evaluate(() => [...document.querySelectorAll('section, h1, h2, p, .btn, .card, img')].map((el) => {
  const r = el.getBoundingClientRect()
  return [el.tagName, el.className, Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10].join(' ')
}))

for (const width of [1440, 390]) {
  test(`glass on keeps every layout box at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 2400 })
    expect(await serve(page, await render(false))).toEqual([])
    const off = await boxes(page)
    const v = await serve(page, await render(true))
    const hasGl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
    if (hasGl2) await page.waitForFunction(() => document.querySelectorAll('[data-glass-on]').length > 0, null, { timeout: 30_000 })
    await page.waitForTimeout(500)
    if (process.env.GLASS_E2E_DEBUG) console.log('webgl2', hasGl2, await page.evaluate(() => [document.documentElement.dataset.glassState, document.querySelectorAll('[data-glass-on]').length, document.querySelectorAll('[data-glass-ready]').length]))
    expect(v).toEqual([])
    expect(await page.locator('[data-glass]').count()).toBeGreaterThan(0)
    expect(await boxes(page)).toEqual(off)
  })
}
