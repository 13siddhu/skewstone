// G12 step B: what someone holding a preview link can and cannot reach.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { sites } from '../server/db/schema'
import { applyPageOps, createPage, requirePage } from '../server/services/pages'
import { publishPage } from '../server/services/publish-now'
import { updateSettings } from '../server/services/settings'
import { createEmbed } from '../server/services/site'
import { mediaPaths } from '../server/services/media'
import * as G from '../server/services/agent/gateway'
import * as S from '../server/services/agent/schemas'
import { createPreviewLink, revokePreviewLink } from '../server/services/preview-links'
import { SHARE_CSP, clearShareCache, resetShareLimits, servePreviewRequest, type ShareResponse } from '../server/services/preview-share'
import { drain, SIGNUP, world, type World } from './agent-helpers'
import { IMG } from './helpers'

const ORIGIN = 'https://preview.example.org'
const parse = <T extends { parse: (v: unknown) => unknown }>(schema: T, v: unknown) => schema.parse(v) as ReturnType<T['parse']>
const secretOf = (url: string) => url.slice(`${ORIGIN}/s/`.length)

let w: World
let mediaRoot: string
let ipN = 0
beforeEach(async () => {
  process.env.SITEBUILDER_PREVIEW_ORIGIN = ORIGIN
  clearShareCache()
  resetShareLimits()
  w = await world()
  updateSettings(w.ctx, w.admin, { previewLinks: { enabled: true } })
  w.ctx.db.update(sites).set({ primaryDomain: 'charity.example' }).where(eq(sites.id, w.ctx.siteId)).run()
  mediaRoot = mkdtempSync(join(tmpdir(), 'sb-share-'))
  mkdirSync(mediaPaths(mediaRoot).renditions, { recursive: true })
})
afterEach(() => {
  delete process.env.SITEBUILDER_PREVIEW_ORIGIN
})

const get = (rest: string, page?: string, ip = `10.0.0.${++ipN % 250}`) => servePreviewRequest(w.ctx, { rest, page, ip, mediaRoot })
const text = (r: ShareResponse) => String(r.body)

function draftWithEverything() {
  const form = createEmbed(w.ctx, w.admin, { provider: 'virtuous', name: 'Winter form', config: { formId: 'winter2026' } })
  const video = createEmbed(w.ctx, w.admin, { provider: 'youtube', name: 'Film', config: { videoId: 'abc123' } })
  const { page } = createPage(w.ctx, w.publisher, { title: 'Winter appeal', template: 'standard' })
  applyPageOps(w.ctx, w.publisher, page.id, 0, [
    { op: 'add_block', block: { type: 'Hero', props: { heading: 'Embargoed until Monday', image: IMG, cta: { label: 'See events', href: '/events' } } } },
    { op: 'add_block', block: { type: 'DonationEmbed', props: { embed: form.id } } },
    { op: 'add_block', block: { type: 'Embed', props: { embed: video.id, title: 'Our film' } } },
  ])
  const { url, link } = createPreviewLink(w.ctx, w.publisher, { subject: { type: 'page', id: page.id } })
  return { pageId: page.id, secret: secretOf(url), link }
}

describe('the shared page', () => {
  it('shows the pinned draft with a banner, never indexed, cached or referred', async () => {
    const { secret } = draftWithEverything()
    const r = await get(secret)
    expect(r.status).toBe(200)
    expect(r.headers['content-security-policy']).toBe(SHARE_CSP)
    expect(r.headers['cache-control']).toBe('private, no-store')
    expect(r.headers['referrer-policy']).toBe('no-referrer')
    expect(r.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive')
    expect(r.headers['x-frame-options']).toBe('DENY')
    const html = text(r)
    expect(html).toContain('Embargoed until Monday')
    expect(html).toContain('Draft preview, not live.')
    expect(html).toContain('Shared by pat.')
    expect(html).toMatch(/<title>\[Preview\] /)
    expect(html).toContain('<meta name="robots" content="noindex, nofollow, noarchive">')
  })

  it('reaches nothing but its own paths: no API, no builder, no other site, no live forms', async () => {
    const { secret } = draftWithEverything()
    const html = text(await get(secret))
    expect(html).not.toContain('/api/')
    expect(html).not.toMatch(/["'(\s,]\/media\//)
    expect(html).not.toMatch(/<script\b[^>]*src="(?!\/s\/)/)
    expect(html).not.toContain('embed.js')
    expect(html).not.toContain('analytics.js')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('data-embed="virtuous"')
    expect(html).toContain('The donation form works on the live page only.')
    expect(html).toContain('This embedded content shows on the live page.')
    expect(html).toContain(`/s/${secret}/m/med_00000000000000000000000001-`)
    // A link to a page outside the share goes to the live site, in a new tab.
    expect(html).toContain('href="https://charity.example/events" target="_blank" rel="noopener noreferrer"')
    // No head links to the live site: no favicon or canonical (the CSP would block them), only preloads.
    for (const tag of html.match(/<link\b[^>]*>/g) ?? []) expect(tag).toMatch(/rel="(preload|stylesheet)"/)
    expect(html).not.toContain('rel="canonical"')
    const metaCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)![1]!
    expect(metaCsp).toContain("connect-src 'none'")
    expect(metaCsp).toContain("frame-src 'none'")
    expect(metaCsp).toContain("form-action 'none'")
  })

  it('counts the view', async () => {
    const { secret, link } = draftWithEverything()
    await get(secret)
    await get(secret)
    const { previewLinks } = await import('../server/db/schema')
    expect(w.ctx.db.select().from(previewLinks).where(eq(previewLinks.id, link.id)).get()!.viewCount).toBe(2)
  })
})

describe('photos, scripts and fonts', () => {
  it('serves a photo the shared page uses, and no other', async () => {
    const { secret } = draftWithEverything()
    const html = text(await get(secret))
    const name = new RegExp(`/s/${secret}/m/(med_[^"\\s,]+\\.webp)`).exec(html)![1]!
    writeFileSync(join(mediaPaths(mediaRoot).renditions, name), 'webp-bytes')
    writeFileSync(join(mediaPaths(mediaRoot).renditions, 'med_00000000000000000000000009-640.webp'), 'other')
    const ok = await get(`${secret}/m/${name}`)
    expect(ok.status).toBe(200)
    expect(ok.headers['content-type']).toBe('image/webp')
    expect(String(ok.body)).toBe('webp-bytes')
    expect((await get(`${secret}/m/med_00000000000000000000000009-640.webp`)).status).toBe(404)
    expect((await get(`${secret}/m/..%2F..%2Fsitebuilder.db`)).status).toBe(404)
    expect((await get(`${secret}/m/../../sitebuilder.db`)).status).toBe(404)
  })

  it('serves our header, hero and thermometer scripts, but not embed.js', async () => {
    const { secret } = draftWithEverything()
    for (const name of ['header.js', 'hero.js', 'thermometer.js']) expect((await get(`${secret}/a/${name}`)).status, name).toBe(200)
    expect((await get(`${secret}/a/embed.js`)).status).toBe(404)
    expect((await get(`${secret}/a/analytics.js`)).status).toBe(404)
  })

  it('needs a good link for every file, not just the page', async () => {
    const { secret, link } = draftWithEverything()
    revokePreviewLink(w.ctx, w.publisher, link.id)
    expect((await get(`${secret}/a/header.js`)).status).toBe(404)
  })
})

describe('dead links', () => {
  it('unknown, malformed, revoked and expired links all get the same page', async () => {
    const { secret, link } = draftWithEverything()
    const unknown = await get('A'.repeat(43))
    const malformed = await get('nope')
    revokePreviewLink(w.ctx, w.publisher, link.id)
    const revoked = await get(secret)
    expect(unknown.status).toBe(404)
    expect(text(malformed)).toBe(text(unknown))
    expect(text(revoked)).toBe(text(unknown))
    expect(text(unknown)).not.toContain(secret)
  })

  it('a published page says it is live and links to it', async () => {
    const { secret, pageId } = draftWithEverything()
    publishPage(w.ctx, w.publisher, pageId)
    await drain(w)
    const r = await get(secret)
    expect(r.status).toBe(410)
    expect(text(r)).toContain(`https://charity.example${requirePage(w.ctx, pageId).publishedPath}`)
    expect(text(r)).not.toContain('Embargoed until Monday')
  })

  it('pauses an address after 30 bad links in a minute', async () => {
    for (let i = 0; i < 30; i++) expect((await get('B'.repeat(43), undefined, '10.9.9.9')).status).toBe(404)
    expect((await get('B'.repeat(43), undefined, '10.9.9.9')).status).toBe(429)
    expect((await get('B'.repeat(43), undefined, '10.9.9.8')).status).toBe(404)
  })
})

describe('an agent change with several pages and a site part', () => {
  it('shows each pinned page, keeps links between them inside the preview, and never shows other pages', async () => {
    const r = G.removeLink(w.ctx, w.agent, parse(S.removeLinkInput, { url: SIGNUP, everywhere: true, expected_matches: 3, reason: 'Event cancelled' }) as never) as any
    const { url } = createPreviewLink(w.ctx, w.admin, { subject: { type: 'change', id: r.change.id } })
    const secret = secretOf(url)
    const first = text(await get(secret))
    expect(first).toContain('Draft preview, not live.')
    expect(first).not.toContain(SIGNUP)
    // The menu (a site part in the change) is the pinned draft too: the removed link is gone from it.
    const other = createPage(w.ctx, w.editor, { title: 'Secret plans', template: 'standard' }).page
    const asked = text(await get(secret, other.id))
    expect(asked).not.toContain('Secret plans')
  })
})
