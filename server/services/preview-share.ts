// The public side of preview links (G12 step B; docs/15-security.md#preview-links).
// Served only on the separate preview host, which nginx limits to /s/ and which never sees a builder cookie.
//   /s/<secret>              the shared draft page (?page=<id> for another page in the same link)
//   /s/<secret>/m/<file>     a photo, only if this link's pages use it
//   /s/<secret>/a/<name>.js  the header, hero and thermometer scripts (our own, static)
//   /s/<secret>/f/<file>     a hosted font
// Everything else, and every dead or unknown link, gets the same small "ended" page.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { emptyPageDoc, type PageDoc } from '../../shared/page'
import type { BannerDoc, FooterDoc, HeaderDoc, MenuDoc } from '../../shared/site-parts'
import { pages, sites, type PreviewLinkPin } from '../db/schema'
import { hit } from '../utils/rate-limit'
import type { ServiceCtx } from './context'
import { previewAssetBody, previewCsp } from './draft-preview'
import { HOSTED_FONT_DATA } from './fonts-data'
import { mediaPaths } from './media'
import { EMPTY_MANIFEST, currentRelease } from './publish'
import { recordPreviewView, resolvePreviewLink, type PreviewLinkRow } from './preview-links'
import { readComponentCss } from './components'
import { loadPageDoc, loadSiteRenderContext, renderPageHtml, siteOrigin } from './render'
import { readSitePartDoc, requireSitePart } from './site-parts'

/** Scripts a shared preview may run. embed.js is left out on purpose: no live donation or third-party form loads. */
export const SHARE_SCRIPTS = ['header.js', 'hero.js', 'thermometer.js'] as const
const MEDIA_NAME = /^med_[0-9A-Za-z]{26}(?:-[0-9A-Za-z]+)*\.([a-z0-9]+)$/
const MEDIA_TYPES: Record<string, string> = { webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', png: 'image/png' }
const SECRET = /^[A-Za-z0-9_-]{43}$/

/** The response policy. The meta CSP inside the page is narrowed further; this header is what the browser enforces first. */
export const SHARE_CSP =
  "default-src 'none'; img-src 'self' data:; media-src 'self'; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"

export const SHARE_HEADERS: Record<string, string> = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
}

export interface ShareResponse {
  status: number
  headers: Record<string, string>
  body: string | Buffer
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function message(status: number, title: string, text: string, link?: { href: string; label: string }): ShareResponse {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow, noarchive"><title>${esc(title)}</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#1f2937"><h1 style="font-size:1.4rem">${esc(title)}</h1><p>${esc(text)}</p>${link ? `<p><a href="${esc(link.href)}" rel="noopener noreferrer">${esc(link.label)}</a></p>` : ''}</body></html>`
  return { status, headers: { ...SHARE_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" }, body }
}

export const TOO_MANY = () => message(429, 'Too many requests', 'Wait a minute and try again.')
export const ENDED = () => message(404, 'This preview link has ended', 'This preview link has ended or never existed. Ask the person who sent it for a new one.')

// ---------------------------------------------------------------------------------------------------------------------
// Rendering

interface RenderedShare {
  html: string
  media: Set<string>
}

interface CacheEntry {
  at: number
  pages: Map<string, RenderedShare>
}

const CACHE_MS = 5 * 60_000
const CACHE_MAX = 100
const cache = new Map<string, CacheEntry>()

/** Forget cached renders (tests, and when a link ends). */
export function clearShareCache() {
  cache.clear()
}

function cacheFor(key: string, now: number): CacheEntry {
  const hitEntry = cache.get(key)
  if (hitEntry && now - hitEntry.at < CACHE_MS) return hitEntry
  const entry: CacheEntry = { at: now, pages: new Map() }
  cache.set(key, entry)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
  return entry
}

export interface ShareContext {
  secret: string
  link: PreviewLinkRow
  creatorName: string
  newerDraft: boolean
}

function pagePins(link: PreviewLinkRow): PreviewLinkPin[] {
  return link.pinned.filter((p) => p.type === 'page')
}

/** Draw one page of a link with the publish renderer: pinned page versions and pinned site parts, the rest as live. */
export async function renderSharePage(ctx: ServiceCtx, share: ShareContext, requestedPageId?: string | null): Promise<RenderedShare & { pageId: string }> {
  const { link } = share
  const manifest = structuredClone(currentRelease(ctx)?.manifest ?? EMPTY_MANIFEST)
  const pins = pagePins(link)
  const titles = new Map<string, string>()
  for (const pin of pins) {
    const row = ctx.db.select({ path: pages.path, title: pages.title }).from(pages).where(eq(pages.id, pin.id)).get()
    if (!row) continue
    manifest.pages[pin.id] = { versionId: pin.versionId, path: row.path }
    titles.set(pin.id, row.title)
  }
  let pageId: string
  let doc: PageDoc
  const chosen = pins.find((p) => p.id === requestedPageId) ?? pins[0]
  if (chosen && manifest.pages[chosen.id]) {
    pageId = chosen.id
    doc = loadPageDoc(ctx, chosen.versionId)
  } else {
    // Only site parts changed: show them on the live home page (or the first live page).
    const live = Object.entries(manifest.pages)
    const home = live.find(([, e]) => e.path === '/') ?? live[0]
    if (home) {
      pageId = home[0]
      doc = loadPageDoc(ctx, home[1].versionId)
    } else {
      pageId = 'pg_preview'
      doc = emptyPageDoc('Preview')
      manifest.pages[pageId] = { versionId: 'ver_preview', path: '/' }
    }
  }
  const entry = manifest.pages[pageId]!
  const site = loadSiteRenderContext(ctx, manifest)
  site.preview = true
  site.componentCss = readComponentCss(ctx)
  site.tracking = { ga4: null, gtm: null, plausible: null, cookiebot: null }
  for (const pin of link.pinned) {
    if (pin.type !== 'site_part') continue
    const part = requireSitePart(ctx, pin.id)
    const partDoc = readSitePartDoc(ctx, part, pin.versionId)
    if (part.kind === 'header') site.header = { id: part.id, doc: partDoc as HeaderDoc }
    else if (part.kind === 'footer') site.footer = { id: part.id, doc: partDoc as FooterDoc }
    else if (part.kind === 'banner') site.banner = { id: part.id, doc: partDoc as BannerDoc }
    else site.menus[part.key] = { id: part.id, doc: partDoc as MenuDoc }
  }
  const rendered = await renderPageHtml({ doc, pageId, versionId: entry.versionId, path: entry.path, site })
  const siteRow = ctx.db.select({ primaryDomain: sites.primaryDomain }).from(sites).where(eq(sites.id, ctx.siteId)).get()
  const out = shareHtml(rendered.html, rendered.csp, {
    secret: share.secret,
    liveOrigin: siteOrigin(siteRow?.primaryDomain),
    pagePaths: new Map(pins.filter((p) => manifest.pages[p.id]).map((p) => [manifest.pages[p.id]!.path, p.id])),
    banner: {
      creatorFirstName: share.creatorName.split(/\s+/)[0] ?? '',
      expiresAt: link.expiresAt,
      newerDraft: share.newerDraft,
      pages: pins.filter((p) => titles.has(p.id)).map((p) => ({ id: p.id, title: titles.get(p.id)!, current: p.id === pageId })),
    },
  })
  return { ...out, pageId }
}

export interface ShareHtmlOptions {
  secret: string
  liveOrigin: string | null
  /** Paths of the pages in this link, so links between them stay inside the preview. */
  pagePaths: Map<string, string>
  banner: { creatorFirstName: string; expiresAt: string; newerDraft: boolean; pages: { id: string; title: string; current: boolean }[] }
}

/**
 * Make a rendered page safe to show to anyone holding the link: photos, fonts and our scripts come from this link's own
 * paths, every other script and every embed is gone, links to other pages go to the live site, and a banner says it is a
 * draft. The page cannot reach the builder, the API or any other site.
 */
export function shareHtml(html: string, csp: string, opts: ShareHtmlOptions): RenderedShare {
  const base = `/s/${opts.secret}`
  const media = new Set<string>()
  for (const m of html.matchAll(/\/media\/(med_[0-9A-Za-z]{26}(?:-[0-9A-Za-z]+)*\.[a-z0-9]+)/g)) media.add(m[1]!)

  let out = html
    // Head links the preview has no use for: icons and canonical point at the live site, which the CSP blocks.
    .replace(/<link\b(?![^>]*\brel="(?:preload|stylesheet)")[^>]*>/g, '')
    // Links first, while /media/ and /fonts/ are still recognisable.
    .replace(/href="(\/(?!\/)[^"]*)"/g, (whole, href: string) => {
      if (href.startsWith('/media/') || href.startsWith('/fonts/')) return whole
      const path = href.split(/[?#]/)[0] || '/'
      const pageId = opts.pagePaths.get(path)
      if (pageId) return `href="${base}?page=${encodeURIComponent(pageId)}"`
      if (opts.liveOrigin) return `href="${opts.liveOrigin}${href}" target="_blank" rel="noopener noreferrer"`
      return 'href="#" aria-disabled="true"'
    })
    .replace(/(["'(\s,])\/media\//g, `$1${base}/m/`)
    .replace(/(["'(\s,])\/fonts\//g, `$1${base}/f/`)
    // Our own scripts, by name; every other script with a src (embed.js, analytics, any third party) is removed.
    .replace(/<script\b[^>]*\bsrc="([^"]*)"[^>]*>\s*<\/script>/g, (_whole, src: string) => {
      const name = /^\/([a-z]+\.js)$/.exec(src)?.[1]
      return name && (SHARE_SCRIPTS as readonly string[]).includes(name) ? `<script src="${base}/a/${name}" defer></script>` : ''
    })
    // No live third-party frames or forms in a preview.
    .replace(/<iframe\b[^>]*>\s*<\/iframe>/g, '<p class="embed-fallback">This embedded content shows on the live page.</p>')
    .replace(/(<div class="donate-box")[^>]*>/g, '$1><p class="embed-fallback">The donation form works on the live page only. This is how it will look.</p>')
    .replace(/<meta name="robots"[^>]*>/g, '')
    .replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, `<meta http-equiv="Content-Security-Policy" content="${previewCsp(csp).replace(/"/g, '&quot;')}">`)
    .replace(/<title>/, '<title>[Preview] ')
    .replace(/<head>/, '<head><meta name="robots" content="noindex, nofollow, noarchive"><meta name="referrer" content="no-referrer">')
  out = out.replace(/<body([^>]*)>/, (_m, attrs: string) => `<body${attrs}>${bannerHtml(base, opts.banner)}`)
  return { html: out, media }
}

function bannerHtml(base: string, b: ShareHtmlOptions['banner']): string {
  const ends = new Date(b.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const who = b.creatorFirstName ? `Shared by ${esc(b.creatorFirstName)}. ` : ''
  const newer = b.newerDraft ? '<span>There is a newer draft. Ask for a new link to see it.</span>' : ''
  const nav =
    b.pages.length > 1
      ? `<span>Pages: ${b.pages.map((p) => (p.current ? `<strong>${esc(p.title)}</strong>` : `<a style="color:#fff" href="${base}?page=${encodeURIComponent(p.id)}">${esc(p.title)}</a>`)).join(' · ')}</span>`
      : ''
  return `<div role="note" data-preview-banner style="position:sticky;top:0;z-index:2147483647;display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;padding:8px 16px;background:#1f2937;color:#fff;font:14px/1.4 system-ui,sans-serif"><strong>Draft preview, not live.</strong><span>${who}Link ends ${esc(ends)}.</span>${newer}${nav}</div>`
}

// ---------------------------------------------------------------------------------------------------------------------
// Requests

export interface ShareRequest {
  /** The path after /s/, e.g. "<secret>" or "<secret>/m/med_....webp". */
  rest: string
  page?: string | null
  ip: string | null
  mediaRoot: string
}

/** One request on the preview host. Never throws for a bad link; every failure is the same "ended" page. */
export async function servePreviewRequest(ctx: ServiceCtx, req: ShareRequest): Promise<ShareResponse> {
  const ip = req.ip ?? 'unknown'
  const now = ctx.now().getTime()
  // 300 requests a minute per address in all; after 30 bad or dead links in a minute, a short pause.
  if (!hit(`preview:${ip}`, 300, 60_000, now) || tooManyMisses(ip, now)) return { ...TOO_MANY(), headers: { ...TOO_MANY().headers, 'retry-after': '60' } }
  const [secret = '', kind, name, ...extra] = req.rest.split('/')
  const miss = () => {
    countMiss(ip, now)
    return ENDED()
  }
  if (!SECRET.test(secret) || extra.length) return miss()
  const resolved = resolvePreviewLink(ctx, secret)
  if (!resolved.ok) {
    if (resolved.state === 'live' && !kind) {
      const siteRow = ctx.db.select({ primaryDomain: sites.primaryDomain }).from(sites).where(eq(sites.id, ctx.siteId)).get()
      const origin = siteOrigin(siteRow?.primaryDomain)
      return message(410, 'This page is live now', 'The draft in this preview has been published, so the link has ended.', origin && resolved.livePath ? { href: `${origin}${resolved.livePath}`, label: 'See the live page' } : undefined)
    }
    return miss()
  }
  const share: ShareContext = { secret, link: resolved.link, creatorName: resolved.creatorName, newerDraft: resolved.newerDraft }
  const entry = cacheFor(`${resolved.link.id}:${resolved.newerDraft ? 1 : 0}`, now)

  if (!kind) {
    const wanted = req.page && pagePins(resolved.link).some((p) => p.id === req.page) ? req.page : null
    const page = await pageFor(ctx, share, entry, wanted ?? pagePins(resolved.link)[0]?.id ?? HOME)
    recordPreviewView(ctx, resolved.link)
    return { status: 200, headers: { ...SHARE_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SHARE_CSP }, body: page.html }
  }

  if (kind === 'a' && name && extra.length === 0) {
    const body = (SHARE_SCRIPTS as readonly string[]).includes(name) ? previewAssetBody(name) : undefined
    if (!body) return miss()
    return { status: 200, headers: { ...SHARE_HEADERS, 'cache-control': 'private, max-age=300', 'content-type': 'text/javascript; charset=utf-8' }, body }
  }

  if (kind === 'f' && name) {
    const data = /^[a-z0-9-]+\.woff2$/.test(name) ? HOSTED_FONT_DATA[name] : undefined
    if (!data) return miss()
    return { status: 200, headers: { ...SHARE_HEADERS, 'cache-control': 'private, max-age=86400', 'content-type': 'font/woff2' }, body: Buffer.from(data, 'base64') }
  }

  if (kind === 'm' && name) {
    const ext = MEDIA_NAME.exec(name)?.[1]
    if (!ext || !MEDIA_TYPES[ext]) return miss()
    if (!(await linkUsesMedia(ctx, share, entry, name))) return miss()
    const file = join(mediaPaths(req.mediaRoot).renditions, name)
    if (!existsSync(file)) return miss()
    const headers: Record<string, string> = { ...SHARE_HEADERS, 'cache-control': 'private, max-age=300', 'content-type': MEDIA_TYPES[ext]! }
    if (ext === 'svg') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    return { status: 200, headers, body: readFileSync(file) }
  }
  return miss()
}

const MISS_LIMIT = 30
const misses = new Map<string, { count: number; resetAt: number }>()

function tooManyMisses(ip: string, now: number): boolean {
  const b = misses.get(ip)
  return !!b && b.resetAt > now && b.count >= MISS_LIMIT
}

function countMiss(ip: string, now: number) {
  const b = misses.get(ip)
  if (!b || b.resetAt <= now) misses.set(ip, { count: 1, resetAt: now + 60_000 })
  else b.count++
  if (misses.size > 10_000) for (const [k, v] of misses) if (v.resetAt <= now) misses.delete(k)
}

/** Forget the per-address counters (tests). */
export function resetShareLimits() {
  misses.clear()
}

const HOME = '_home'

async function pageFor(ctx: ServiceCtx, share: ShareContext, entry: CacheEntry, key: string): Promise<RenderedShare> {
  let page = entry.pages.get(key)
  if (!page) {
    page = await renderSharePage(ctx, share, key === HOME ? null : key)
    entry.pages.set(key, page)
  }
  return page
}

/** A photo is served only when one of this link's pages uses it. Renders the link's pages once if needed. */
async function linkUsesMedia(ctx: ServiceCtx, share: ShareContext, entry: CacheEntry, name: string): Promise<boolean> {
  const pins = pagePins(share.link)
  for (const key of pins.length ? pins.map((p) => p.id) : [HOME]) if ((await pageFor(ctx, share, entry, key)).media.has(name)) return true
  return false
}
