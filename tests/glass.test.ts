// Liquid Glass v1 (ADR 0027): off is byte-identical, hooks only when the site toggle is on, per-type off and tint,
// admin only, user CSS after the step-aside rules, release assets, the kill switch, and rollback pins.
import { mkdtempSync, existsSync, readFileSync, readlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { GLASS_PLUGIN_STEP_ASIDE_CSS, GLASS_STEP_ASIDE_CSS, GLASS_TYPES } from '../shared/glass'
import { GLASS_CSS_PAGE_MAX_BYTES } from '../shared/css/limits'
import { runJobsOnce } from '../server/services/jobs'
import { applyPageOps, createPage } from '../server/services/pages'
import { saveComponentSettings } from '../server/services/components'
import { updateSettings } from '../server/services/settings'
import { createPublishHandler, currentRelease, rollbackSite } from '../server/services/publish'
import { publishPage } from '../server/services/publish-now'
import { createFileReleaseWriter } from '../server/services/release'
import { loadPageDoc, loadSiteRenderContext, renderPageHtml } from '../server/services/render'
import { GLASS_CSS, GLASS_ENGINE_JS, GLASS_JS, GLASS_SOURCE } from '../server/theme/glass-assets.generated'
import { IMG, setup } from './helpers'

const handlers = { publish: createPublishHandler(), send_email: { run: () => ({ skipped: true }) }, purge_cache: { run: () => ({ skipped: true }) } }
const drain = async (s: ReturnType<typeof setup>, h: Record<string, unknown> = handlers) => { while (await runJobsOnce(s.ctx, h as typeof handlers)) {} }

const blocks = [
  { op: 'add_block' as const, block: { type: 'Hero', props: { heading: 'Good food for all', image: IMG, cta: { label: 'Give', href: '/give/' } } } },
  { op: 'add_block' as const, block: { type: 'CardGrid', props: { heading: 'Where it goes', cards: [{ title: 'Bread', text: 'Daily', image: IMG, link: { label: 'Fund', href: '/give/' } }, { title: 'Greens', text: 'Fresh' }] } } },
  { op: 'add_block' as const, block: { type: 'Quote', props: { text: 'Kind words' } } },
]

async function livePage(s: ReturnType<typeof setup>, h: Record<string, unknown> = handlers) {
  const { page } = createPage(s.ctx, s.editor, { title: 'Home', template: 'standard' })
  applyPageOps(s.ctx, s.editor, page.id, 0, blocks)
  publishPage(s.ctx, s.admin2, page.id)
  await drain(s, h)
  return page
}

async function releaseHtml(s: ReturnType<typeof setup>, pageId: string) {
  const release = currentRelease(s.ctx)!
  const entry = release.manifest.pages[pageId]!
  const site = loadSiteRenderContext(s.ctx, release.manifest)
  return (await renderPageHtml({ doc: loadPageDoc(s.ctx, entry.versionId), pageId, versionId: entry.versionId, path: entry.path, site })).html
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

afterEach(() => {
  delete process.env.SITEBUILDER_GLASS
})

describe('glass off', () => {
  it('is byte-identical: off by default, and type settings change nothing while the site toggle is off', async () => {
    const s = setup()
    const page = await livePage(s)
    const before = await releaseHtml(s, page.id)
    expect(before).not.toContain('data-glass')
    expect(before).not.toContain('glass.js')
    expect(currentRelease(s.ctx)!.manifest.glass).toBeUndefined()
    saveComponentSettings(s.ctx, s.admin, 'CardGrid', { glass: { tint: '#1F6FEB' } })
    saveComponentSettings(s.ctx, s.admin, 'Hero', { glass: { off: true } })
    await drain(s)
    expect(sha(await releaseHtml(s, page.id))).toBe(sha(before))
  })
})

describe('glass on', () => {
  it('hooks buttons and cards, adds the loader and the step-aside rules before site CSS, and leaves the CSP alone', async () => {
    const s = setup()
    const page = await livePage(s)
    const off = await releaseHtml(s, page.id)
    const r = updateSettings(s.ctx, s.admin, { glass: { enabled: true } })
    expect(r.rebuilding).toBe(true)
    await drain(s)
    expect(currentRelease(s.ctx)!.manifest.glass).toEqual({ enabled: true })
    const html = await releaseHtml(s, page.id)
    expect(html).toMatch(/<a class="btn" href="[^"]*" data-glass="button">Give<\/a>/)
    expect(html.match(/data-glass="card"/g)).toHaveLength(2)
    // No glass inside glass: the card's own button is the theme's.
    expect(html).toMatch(/<a class="btn" href="[^"]*">Fund<\/a>/)
    expect(html).not.toMatch(/blockquote[^>]*data-glass/)
    expect(html).toContain('<script type="module" src="/glass.js"></script>')
    expect(html).toContain(GLASS_STEP_ASIDE_CSS)
    expect(GLASS_STEP_ASIDE_CSS).not.toContain('!important')
    const csp = (h: string) => h.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)![1]!.replace(/'sha256-[^']+'/, 'HASH')
    expect(csp(html)).toBe(csp(off))
  })

  it('puts the type tint before the type CSS, so the type and a section can override it; a type set to off has no hooks', async () => {
    const s = setup()
    const page = await livePage(s)
    updateSettings(s.ctx, s.admin, { glass: { enabled: true } })
    saveComponentSettings(s.ctx, s.admin, 'Hero', { glass: { tint: '#1F6FEB' }, css: 'a { --sk-glass-tint: #ff0000; }' })
    saveComponentSettings(s.ctx, s.admin, 'CardGrid', { glass: { off: true } })
    await drain(s)
    const html = await releaseHtml(s, page.id)
    const tint = html.indexOf('[data-sb-type="Hero"]{--sk-glass-tint:#1f6feb}')
    const user = html.indexOf('#ff0000')
    expect(tint).toBeGreaterThan(-1)
    expect(user).toBeGreaterThan(tint)
    expect(html.indexOf(GLASS_STEP_ASIDE_CSS)).toBeLessThan(tint)
    expect(html).not.toContain('data-glass="card"')
    expect(html).toContain('data-glass="button"')
  })

  it('writes glass.js, glass-engine.js and glass.css into the release only when a page uses them', async () => {
    const s = setup()
    const root = mkdtempSync(join(tmpdir(), 'glass-release-'))
    const h = { ...handlers, publish: createPublishHandler(createFileReleaseWriter(root, { mediaDir: join(root, 'media') })) }
    await livePage(s, h)
    const dir = () => join(root, 'releases', readlinkSync(join(root, 'current')).split('/').pop()!)
    expect(existsSync(join(dir(), 'glass.js'))).toBe(false)
    updateSettings(s.ctx, s.admin, { glass: { enabled: true } })
    await drain(s, h)
    expect(readFileSync(join(dir(), 'glass.js'), 'utf8')).toBe(GLASS_JS)
    expect(readFileSync(join(dir(), 'glass-engine.js'), 'utf8')).toBe(GLASS_ENGINE_JS)
    expect(readFileSync(join(dir(), 'glass.css'), 'utf8')).toBe(GLASS_CSS)
  })

  it('SITEBUILDER_GLASS=off is a kill switch for every site', async () => {
    const s = setup()
    const page = await livePage(s)
    const off = await releaseHtml(s, page.id)
    updateSettings(s.ctx, s.admin, { glass: { enabled: true } })
    await drain(s)
    process.env.SITEBUILDER_GLASS = 'off'
    expect(await releaseHtml(s, page.id)).toBe(off)
  })
})

describe('glass rights and rollback', () => {
  it('needs an admin for the site toggle and for type glass; editors keep their CSS rights', () => {
    const s = setup()
    expect(() => updateSettings(s.ctx, s.editor, { glass: { enabled: true } })).toThrow()
    expect(() => saveComponentSettings(s.ctx, s.editor, 'Hero', { glass: { off: true } })).toThrow(/admin/)
    expect(saveComponentSettings(s.ctx, s.editor, 'Hero', { css: 'h1 { color: #123456; }' }).css).toContain('#123456')
    expect(() => saveComponentSettings(s.ctx, s.admin, 'Quote', { glass: { off: true } })).toThrow(/not available/)
    expect(() => saveComponentSettings(s.ctx, s.admin, 'Hero', { glass: { tint: 'red' } })).toThrow()
  })

  it('a rollback puts the toggle and the type settings back', async () => {
    const s = setup()
    const page = await livePage(s)
    const before = currentRelease(s.ctx)!
    updateSettings(s.ctx, s.admin, { glass: { enabled: true } })
    saveComponentSettings(s.ctx, s.admin, 'Hero', { glass: { tint: '#123456' } })
    await drain(s)
    expect(await releaseHtml(s, page.id)).toContain('data-glass')
    await rollbackSite(s.ctx, s.admin, before.id, 'Glass looked wrong')
    await drain(s)
    expect(updateSettings(s.ctx, s.admin, {}).settings.glass.enabled).toBe(false)
    expect(await releaseHtml(s, page.id)).not.toContain('data-glass')
  })
})

describe('glass style budget', () => {
  it('the step-aside rules and every type tint fit the glass reserve', () => {
    const tints = Object.keys(GLASS_TYPES).map((t) => `[data-sb-type="${t}"]{--sk-glass-tint:#ffffff}`).join('')
    expect(Buffer.byteLength(GLASS_STEP_ASIDE_CSS + Object.values(GLASS_PLUGIN_STEP_ASIDE_CSS).join('') + tints, 'utf8')).toBeLessThanOrEqual(GLASS_CSS_PAGE_MAX_BYTES)
  })
})

describe('glass runtime build', () => {
  it('is the committed build: hashes match, and nothing the page CSP would block', () => {
    const files = { GLASS_JS, GLASS_ENGINE_JS, GLASS_CSS }
    for (const [name, body] of Object.entries(files)) {
      expect(createHash('sha256').update(body, 'utf8').digest('hex'), name).toBe(GLASS_SOURCE.sha256[name as keyof typeof files])
      const code = body.replace(/\/\*[\s\S]*?\*\//g, '')
      expect(code, name).not.toMatch(/createElement\(["']style["']\)|setAttribute\(["']style|\.cssText\s*=|innerHTML|eval\(|new Function/)
    }
    // The engine bundle carries upstream's GLASS_CSS string (with !important) unused: nothing injects it. Our sheet has none.
    expect(GLASS_CSS.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('!important')
    expect(GLASS_CSS).toContain('@layer sk-glass')
    expect(GLASS_JS).toContain('/glass-engine.js')
  })
})
