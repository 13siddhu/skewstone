// Public-site renderer: Vue's server renderer turns a page document and the site shell
// into static HTML. Theme CSS is inlined (spike 001). Each page records a dependency map
// and a Content-Security-Policy. This is the hand-written v1 render bundle; a Vite compile
// step can replace the block components later (ADR 0004).
import { publicOriginOf } from './site-host'
import { createHash } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { cloneVNode, createSSRApp, defineComponent, h, type VNode } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { sanitizeBadgeHtml } from '../../shared/badge-html'
import { COMPONENT_CSS_PAGE_MAX_BYTES, CssRejected, PLUGIN_CSS_PAGE_MAX_BYTES, sanitizeCss, STYLE_MAX_BYTES } from '../../shared/css/sanitize'
import { componentCss as componentCssFor } from '../../shared/css/component'
import { GLASS_HOOKS, GLASS_PLUGIN_STEP_ASIDE_CSS, GLASS_STEP_ASIDE_CSS, isGlassType, type ComponentGlass, type GlassHookRule, type GlassRenderConfig } from '../../shared/glass'
import { formatMoney, hasEnded, progressPercent, endOfUtcDay } from '../../shared/amounts'
import {
  ENDED_TEXT,
  barLayout,
  chipText,
  countdownParts,
  gaugeLabel,
  goalTicks,
  groupNumber,
  money,
  pad2,
  thermoFigures,
  tubeLayout,
} from '../../shared/thermometer'
import { readEmbedChoices, type EmbedHostPolicy } from '../../shared/choices-embeds'
import { resolveEmbed } from '../../shared/embeds'
import { virtuousPrefill } from '../../shared/donate-prefill'
import { clientReferenceForPath, stripeDonationHref } from '../../shared/stripe-links'
import type { ImageRef } from '../../shared/blocks/define'
import type { StoredBlock } from '../../shared/blocks/registry'
import { migratePageDoc, type PageDoc } from '../../shared/page'
import { isSafeHref, type RichTextDoc, type TextNode } from '../../shared/richtext'
import { evaluateComputed } from '../../shared/plugins/compute'
import { pluginTypeSlug } from '../../shared/plugins/html-allow'
import type { TemplateHooks } from '../../shared/plugins/template'
import { getPluginRuntime, pluginRuntimesFor, type PluginBlockRuntime } from './plugins/runtime'
import {
  migrateSitePartDoc,
  type BannerDoc,
  type FooterDoc,
  type HeaderDoc,
  type LinkTarget,
  type MenuDoc,
  type SitePartKind,
} from '../../shared/site-parts'
import { BUNDLE_ID, EMBED_JS, HEADER_JS, HERO_JS, THEME_CSS, THERMOMETER_JS } from '../theme/default'
import { migrateBrandDoc, validateBrandDoc, type BrandDoc } from '../../shared/brand'
import { BANNER_ACCENT_CSS, DONATE_PREVIEW_CSS, FOOTER_COLUMNS_CSS, HEART_CSS, HERO_CAROUSEL_CSS, HERO_VIDEO_CSS, OVER_HERO_CSS, PICKER_CSS, RHYTHM_CSS, THERMOMETER_CSS, TILE_CSS, UTILITY_CSS, HERO_SIZE_CSS, HERO_SIZES as HERO_SIZE_KEYS, brandChromeCss, themeCssFromTokens } from '../../shared/theme-css'
import { themeLayerCss } from '../../shared/themes'
import { embeds, media, mediaCrops, pages, redirects, siteParts, sites, versions, type ReleaseManifest } from '../db/schema'
import type { ServiceCtx } from './context'
import { widthsFor } from './media'
import { builtInConsentBanner, readSettings, trackingNeedsConsent, trackingUsesGoogle, type SiteSettings } from '../../shared/settings'
import { renderRobotsTxt } from '../../shared/robots'
import { customHtmlSources } from './custom-html'
import { aliasesFromRedirects, pageIdByPath, pageIdForHref, pathForPageId } from '../../shared/internal-links'

export { BUNDLE_ID, EMBED_JS, HEADER_JS, HERO_JS, THEME_CSS, THERMOMETER_JS }

export function styleHash(css: string = THEME_CSS): string {
  return `'sha256-${createHash('sha256').update(css).digest('base64')}'`
}
export const STYLE_HASH = styleHash(THEME_CSS)

const VIRTUOUS_SCRIPT = 'https://cdn.virtuoussoftware.com/virtuous.embed.min.js'
// Origins the official virtuous.embed.min.js loader needs to initialise a form.
// Applied only on pages that render a Virtuous donation embed, not site-wide.
// The loader starts with a CSS <link> and a promise chain: if style-src blocks
// the forms stylesheet, later scripts from the allowlisted CDN never load
// (the loader logs "Script load error for <css url>").
// Payment-processor origins (WePay, Stripe, Plaid, Fattpay, Double the Donation)
// depend on merchant type and are not in this base pack.
const VIRTUOUS_STYLE_ORIGINS = [
  'https://cdn.virtuoussoftware.com',
  'https://cdnjs.cloudflare.com', // paymentfont CSS, next in the same chain
] as const
const VIRTUOUS_SCRIPT_ORIGINS = [
  'https://cdn.virtuoussoftware.com',
  'https://cdn.jsdelivr.net', // React, LaunchDarkly, and other loader deps
  'https://www.google.com', // reCAPTCHA, injected after the forms script
  'https://js.hcaptcha.com',
] as const
const VIRTUOUS_CONNECT_ORIGINS = [
  'https://cdn.virtuoussoftware.com',
  'https://forms.virtuoussoftware.com',
  'https://app.launchdarkly.com',
  'https://events.launchdarkly.com',
  'https://clientstream.launchdarkly.com',
] as const
const VIRTUOUS_FRAME_ORIGINS = [
  'https://www.google.com',
  'https://www.gstatic.com',
  'https://js.hcaptcha.com',
  'https://newassets.hcaptcha.com',
] as const
const VIRTUOUS_FONT_ORIGINS = ['https://cdnjs.cloudflare.com'] as const
const DEFAULT_WIDTHS = [320, 640, 960, 1280]

export interface PageDependencies {
  pageId: string
  versionId: string
  path: string
  bundleId: string
  siteParts: string[]
  media: string[]
  links: string[]
  linkedPageIds: string[]
}

export interface RenderedPage {
  html: string
  deps: PageDependencies
  csp: string
  cacheTags: string[]
}

export interface MediaCatalogEntry {
  id: string
  width: number | null
  height: number | null
  alt: string | null
  decorative: boolean
  status: string
  kind: string
  mime: string
  cropRatios: string[]
  /** Width of the approved crop for each ratio. Crop renditions are made up to this width, not the original's. */
  cropWidths?: Record<string, number>
  /** Focal point in original pixels. A photo cropped to fit its frame (object-fit: cover) is positioned on it. */
  focalX?: number | null
  focalY?: number | null
}

export interface EmbedCatalogEntry {
  id: string
  provider: string
  name: string
  config: Record<string, unknown>
}

export interface ResolvedLink {
  href: string
  label: string
  pageId?: string
}

export interface SiteRenderContext {
  name: string
  origin: string | null
  titlePattern: string
  allowIndexing: boolean
  robotsTxt?: string | null
  defaultSocialImage: string | null
  tracking: SiteSettings['tracking']
  /** No-nanny G3: present only when the admin turned custom HTML on. Then Custom HTML sections and the head snippet are drawn. */
  customCode?: { headHtml: string | null }
  header: { id: string; doc: HeaderDoc } | null
  footer: { id: string; doc: FooterDoc } | null
  banner: { id: string; doc: BannerDoc } | null
  brand?: BrandDoc | null
  themeCss?: string
  menus: Record<string, { id: string; doc: MenuDoc }>
  pagesById: Record<string, { path: string; title: string }>
  /** Former paths of pages that have moved, so stored hrefs still resolve to the live address. */
  pathAliases?: Map<string, string>
  media: Record<string, MediaCatalogEntry>
  /** True when `media` is the whole library (the real site). Then a photo or video that is not in it is left out
   * instead of published as a broken image (a sample placeholder, or a deleted file). */
  mediaComplete?: boolean
  /** Builder preview of a draft: sections carry data-block-id, a missing photo shows a placeholder, and a section
   * that cannot be drawn shows a note instead of failing the whole page. Never set for a release. */
  preview?: boolean
  embeds: Record<string, EmbedCatalogEntry>
  /** Generic iframe hosts. Missing means no generic host is allowed. */
  embedPolicy?: EmbedHostPolicy
  /** When set, plugin blocks are drawn from this map and the process registry is left alone. */
  pluginBlocks?: Record<string, PluginBlockRuntime>
  /** The site's CSS per section type (component_settings): the release's pin, or the saved CSS in a preview. */
  componentCss?: Record<string, string>
  /** Liquid Glass (ADR 0027): the site toggle and per-type settings. Missing or disabled: no hooks, byte-identical. */
  glass?: GlassRenderConfig
}

interface Collector {
  media: Set<string>
  links: Set<string>
  linkedPageIds: Set<string>
  siteParts: Set<string>
  scriptSrcs: Set<string>
  styleSrcs: Set<string>
  frameSrcs: Set<string>
  imgSrcs: Set<string>
  fontSrcs: Set<string>
  connectSrcs: Set<string>
  /** CSP hashes for inline scripts in custom HTML (G3). */
  scriptHashes: Set<string>
  needsEmbedJs: boolean
  needsVirtuousEmbed: boolean
  needsHeaderJs: boolean
  needsHeroJs: boolean
  needsThermometerJs: boolean
  /** A section got a data-glass hook: glass.js and the step-aside rules go on this page. */
  needsGlassJs: boolean
  /** Plugin types hooked on this page: their step-aside rules follow the plugin CSS. */
  glassPlugins: Set<string>
  /** Photos drawn with a focal point: class name to object-position, emitted into the page sheet. */
  focal: Map<string, string>
  /** Clock for server-rendered countdowns. Publish uses the real time. Goldens pass a fixed instant. */
  now: Date
  pageIdByPath: Map<string, string>
  origin: string | null
  aliases: Map<string, string>
  /** Published path, so a Stripe donation link can carry the page slug. */
  pagePath: string
}

function newCollector(site: SiteRenderContext, now = new Date()): Collector {
  return { media: new Set(), links: new Set(), linkedPageIds: new Set(), siteParts: new Set(), scriptSrcs: new Set(), styleSrcs: new Set(), frameSrcs: new Set(), imgSrcs: new Set(), fontSrcs: new Set(), connectSrcs: new Set(), scriptHashes: new Set(), needsEmbedJs: false, needsVirtuousEmbed: false, needsHeaderJs: false, needsHeroJs: false, needsThermometerJs: false, needsGlassJs: false, glassPlugins: new Set(), focal: new Map(), now, pageIdByPath: pageIdByPath(site.pagesById), origin: site.origin, aliases: site.pathAliases ?? new Map(), pagePath: '' }
}

/** Record an internal target and return the href that should be written (the live path, if known). */
function resolvedHref(href: string, bag: Collector): string {
  bag.links.add(href)
  const id = pageIdForHref(href, bag.pageIdByPath, bag.origin, bag.aliases)
  if (!id) return href
  bag.linkedPageIds.add(id)
  return pathForPageId(bag.pageIdByPath, id) ?? href
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function htmlPathFor(sitePath: string): string {
  if (sitePath === '/') return 'index.html'
  return `${sitePath.replace(/^\//, '').replace(/\/+$/, '')}/index.html`
}

export function publicUrl(origin: string | null, path: string): string {
  if (!origin) return path
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  return `${origin.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`
}

function applyTitlePattern(pattern: string, page: string, site: string): string {
  return pattern.replaceAll('{page}', page).replaceAll('{site}', site)
}

export function resolveLink(target: LinkTarget, label: string, site: SiteRenderContext, bag: Collector): ResolvedLink {
  if (target.type === 'url') {
    return { href: resolvedHref(target.url, bag), label }
  }
  bag.linkedPageIds.add(target.pageId)
  const page = site.pagesById[target.pageId]
  const href = page?.path ?? '#'
  bag.links.add(href)
  return { href, label, pageId: target.pageId }
}

function textNodes(nodes: TextNode[] | undefined, bag: Collector): VNode[] {
  return (nodes ?? []).map((n) => {
    let child: VNode | string = n.text
    for (const mark of n.marks ?? []) {
      if (mark.type === 'bold') child = h('strong', [child])
      else if (mark.type === 'italic') child = h('em', [child])
      else if (mark.type === 'link') {
        child = h('a', { href: resolvedHref(mark.href, bag) }, [child])
      }
    }
    return typeof child === 'string' ? h('span', child) : child
  })
}

function renderRichText(doc: RichTextDoc | null | undefined, bag: Collector): VNode[] {
  if (!doc) return []
  return doc.content.map((node) => {
    if (node.type === 'paragraph') return h('p', textNodes(node.content, bag))
    if (node.type === 'heading') return h(`h${node.level}`, textNodes(node.content, bag))
    const tag = node.type === 'orderedList' ? 'ol' : 'ul'
    return h(tag, node.content.map((item) => h('li', item.content.map((p) => h('p', textNodes(p.content, bag))))))
  })
}

function ratioKey(ratio: string): string {
  return ratio.replace(':', 'x')
}

function widthsForMedia(entry: MediaCatalogEntry | undefined, cropRatio?: string | null): number[] {
  const cropWidth = cropRatio ? entry?.cropWidths?.[cropRatio] : undefined
  if (cropWidth) return widthsFor(cropWidth)
  if (entry?.width) return widthsFor(entry.width)
  return [...DEFAULT_WIDTHS]
}

// 1160px is the viewport where the 70rem wrap, plus two 1.25rem gutters, stops growing.
const HERO_SIZES = '100vw'
const GRID_SIZES = '(min-width: 1160px) 364px, (min-width: 1024px) 33vw, (min-width: 700px) 50vw, 100vw'
const HALF_SIZES = '(min-width: 1160px) 560px, (min-width: 700px) 50vw, 100vw'
const FIGURE_SIZES = '(min-width: 1160px) 70rem, calc(100vw - 2.5rem)'
const TRUST_SIZES = '10rem'

export function pictureVNode(
  image: ImageRef | undefined,
  site: SiteRenderContext,
  bag: Collector,
  opts: { slot?: { width: number; height: number }; eager?: boolean; class?: string; sizes: string },
): VNode | null {
  if (!image) return null
  const entry = site.media[image.media]
  if (!entry && site.preview) return h('img', { class: opts.class, src: previewPlaceholder(image.media), alt: image.alt ?? '', width: opts.slot?.width, height: opts.slot?.height, 'data-sample-photo': '' })
  if (!entry && site.mediaComplete) return null
  if (entry?.kind === 'document' || entry?.kind === 'font') return null
  bag.media.add(image.media)
  if (entry?.kind === 'svg' || entry?.mime === 'image/svg+xml') {
    const alt = image.decorative || entry?.decorative ? '' : (image.alt ?? entry?.alt ?? '')
    const width = opts.slot?.width ?? entry?.width ?? undefined
    const height = opts.slot?.height ?? entry?.height ?? undefined
    return h('img', {
      class: opts.class,
      src: `/media/${image.media}.svg`,
      alt,
      width,
      height,
      loading: opts.eager ? 'eager' : 'lazy',
      decoding: 'async',
      fetchpriority: opts.eager ? 'high' : undefined,
    })
  }
  const ratio = opts.slot && opts.slot.height ? ratioFor(opts.slot.width, opts.slot.height) : null
  const useCrop = ratio && entry?.cropRatios.includes(ratio)
  const base = useCrop ? `${image.media}-${ratioKey(ratio!)}` : image.media
  const widths = widthsForMedia(entry, useCrop ? ratio : null)
  const avif = widths.map((w) => `/media/${base}-${w}.avif ${w}w`).join(', ')
  const webp = widths.map((w) => `/media/${base}-${w}.webp ${w}w`).join(', ')
  const fallbackW = widths.includes(1280) ? 1280 : widths[widths.length - 1]!
  const alt = image.decorative || entry?.decorative ? '' : (image.alt ?? entry?.alt ?? '')
  const width = opts.slot?.width ?? entry?.width ?? fallbackW
  const height = opts.slot?.height ?? entry?.height ?? undefined
  // An approved crop already frames the photo. Otherwise a focal point positions it inside its frame.
  const focal = useCrop ? null : focalClass(entry, bag)
  return h('picture', { class: opts.class }, [
    h('source', { type: 'image/avif', srcset: avif, sizes: opts.sizes }),
    h('source', { type: 'image/webp', srcset: webp, sizes: opts.sizes }),
    h('img', {
      ...(focal ? { class: focal } : {}),
      src: `/media/${base}-${fallbackW}.webp`,
      alt,
      width,
      height,
      loading: opts.eager ? 'eager' : 'lazy',
      decoding: 'async',
      fetchpriority: opts.eager ? 'high' : undefined,
    }),
  ])
}

function focalClass(entry: MediaCatalogEntry | undefined, bag: Collector): string | null {
  if (!entry?.width || !entry.height || entry.focalX == null || entry.focalY == null) return null
  const x = Math.round(Math.min(100, Math.max(0, (entry.focalX / entry.width) * 100)))
  const y = Math.round(Math.min(100, Math.max(0, (entry.focalY / entry.height) * 100)))
  const name = `fp-${x}-${y}`
  bag.focal.set(name, `${x}% ${y}%`)
  return name
}

function focalCss(bag: Collector): string {
  return [...bag.focal].sort(([a], [b]) => a.localeCompare(b)).map(([name, pos]) => `img.${name}{object-position:${pos}}`).join('')
}

function heroSizeClass(p: Record<string, unknown>): string {
  return typeof p.size === 'string' && (HERO_SIZE_KEYS as readonly string[]).includes(p.size) ? ` hero-${p.size}` : ''
}

const themeSheets = new Map<string, string>()
/** The brand's built-in theme layer, through the same sanitiser as the site's CSS. */
function emitThemeCss(brand: SiteRenderContext['brand']): string {
  const raw = themeLayerCss(brand?.theme)
  if (!raw) return ''
  let sheet = themeSheets.get(raw)
  if (sheet === undefined) {
    sheet = sanitizeCss(raw, { scope: 'site', mode: 'emit' })
    themeSheets.set(raw, sheet)
  }
  return sheet
}

function ratioFor(width: number, height: number): string {
  const g = gcd(width, height)
  return `${width / g}:${height / g}`
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

function linkButton(link: { label: string; href: string } | undefined, bag: Collector, className = 'btn'): VNode | null {
  if (!link) return null
  return h('a', { class: className, href: resolvedHref(link.href, bag) }, link.label)
}

const SAMPLE_ID = 'med_00000000000000000000000001'

/** What a builder preview shows where a photo is not in the library: the sample photo of a new section, or a lost one. */
export function previewPlaceholder(mediaId: string): string {
  const [line1, line2] = mediaId === SAMPLE_ID ? ['Sample photo', 'Choose one in the panel'] : ['Photo not found', 'Choose another in the panel']
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720"><rect width="960" height="720" fill="#e5e7eb"/><rect x="24" y="24" width="912" height="672" fill="none" stroke="#9ca3af" stroke-width="4" stroke-dasharray="16 12"/><text x="480" y="350" font-family="system-ui,sans-serif" font-size="44" fill="#374151" text-anchor="middle">${line1}</text><text x="480" y="410" font-family="system-ui,sans-serif" font-size="30" fill="#4b5563" text-anchor="middle">${line2}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function authoredCss(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : ''
}

function emitSectionCss(block: StoredBlock, site: SiteRenderContext): string {
  if (block.type.includes('/') && !pluginBlockRuntime(site, block.type)) return ''
  const css = authoredCss(block.css)
  if (!css) return ''
  return sanitizeCss(css, { scope: 'section', sectionId: block.id, mode: 'emit' })
}

function emitSiteCss(brand: SiteRenderContext['brand']): string {
  if (!brand) return ''
  const css = authoredCss(brand.customCss)
  if (!css) return ''
  return sanitizeCss(css, { scope: 'site', mode: 'emit' })
}

/** The type's glass settings when glass draws on it: the site toggle is on, the type is hookable and not off. */
function activeGlass(site: SiteRenderContext, type: string): ComponentGlass | null {
  if (!site.glass?.enabled || !isGlassType(type)) return null
  const settings = site.glass.types[type] ?? {}
  return settings.off ? null : settings
}

/** data-glass on the type's hook elements (ADR 0027). Only when glass is active, so other pages stay byte-identical. */
function withGlass(block: StoredBlock, site: SiteRenderContext, bag: Collector, vnode: VNode): VNode {
  if (!vnode || !activeGlass(site, block.type)) return vnode
  if (hookGlass(vnode, GLASS_HOOKS[block.type as keyof typeof GLASS_HOOKS], bag) && block.type.includes('/')) bag.glassPlugins.add(block.type)
  return vnode
}

/** Walk a vnode tree and set data-glass where a rule matches. Nothing inside a card or a lens is hooked. True if any hook was set. */
export function hookGlass(root: unknown, rules: readonly GlassHookRule[], bag: { needsGlassJs: boolean }): boolean {
  let hooked = false
  const visit = (node: unknown, parent: string[], within: Set<string>) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach((n) => visit(n, parent, within))
    const v = node as VNode
    let cls: string[] = parent
    let inside = within
    if (typeof v.type === 'string') {
      cls = typeof v.props?.class === 'string' ? v.props.class.split(/\s+/).filter(Boolean) : []
      // The film play button is a control over the photo, not a call to action.
      const rule = cls.includes('btn-film')
        ? undefined
        : rules.find((r) => (r.cls ? cls.includes(r.cls) : true) && (r.tag ? v.type === r.tag : true) && (r.parent ? parent.includes(r.parent) : true) && (r.within ? within.has(r.within) : true) && (r.cls || r.tag))
      if (rule) {
        v.props = { ...v.props, 'data-glass': rule.kind }
        bag.needsGlassJs = true
        hooked = true
        // No glass inside glass: a card's own button stays the theme's.
        if (rule.kind !== 'button') return
      }
      if (cls.length) inside = new Set([...within, ...cls])
    }
    if (Array.isArray(v.children)) v.children.forEach((c) => visit(c, cls, inside))
  }
  visit(root, [], new Set())
  return hooked
}

/** A site part's hooks (header, footer; never the hidden header layout copy), when glass is on for that part. */
function withPartGlass(part: 'SiteHeader' | 'SiteFooter', site: SiteRenderContext, bag: Collector, vnode: VNode | null): VNode | null {
  if (vnode && activeGlass(site, part)) hookGlass(vnode, GLASS_HOOKS[part], bag)
  return vnode
}

/** The data-sb-type hook on a core section, added only when the site has CSS or a glass tint for its type (byte-identical otherwise). */
function withTypeCss(block: StoredBlock, site: SiteRenderContext, vnode: VNode): VNode {
  if (block.type.includes('/') || (!authoredCss(site.componentCss?.[block.type]) && !activeGlass(site, block.type)?.tint)) return vnode
  const attrs = { 'data-sb-type': block.type }
  if (vnode && typeof vnode.type === 'string') return cloneVNode(vnode, attrs)
  return h('div', attrs, [vnode])
}

/** Each section type on the page once: the site's CSS for it, scoped to that type. */
function emitComponentCss(doc: PageDoc, site: SiteRenderContext): string {
  if (!site.componentCss && !site.glass?.enabled) return ''
  let css = ''
  let tints = ''
  for (const type of new Set(doc.blocks.map((block) => block.type))) {
    // The type's glass tint comes first, so the type's own CSS (and a section's) can override --sk-glass-tint.
    const tint = activeGlass(site, type)?.tint
    if (tint && /^#[0-9a-f]{6}$/i.test(tint)) tints += `[data-sb-type="${type}"]{--sk-glass-tint:${tint}}`
    const text = authoredCss(site.componentCss?.[type])
    if (!text || (type.includes('/') && !pluginBlockRuntime(site, type))) continue
    css += componentCssFor(type, text, 'emit')
  }
  if (Buffer.byteLength(css, 'utf8') > COMPONENT_CSS_PAGE_MAX_BYTES) throw new CssRejected(1, 1, "This page's section-type CSS is over the limit.")
  return tints + css
}

/** The attribute is added only when this section has CSS, so pages without it stay byte-identical. */
function withSectionCss(block: StoredBlock, vnode: VNode): VNode {
  if (!authoredCss(block.css)) return vnode
  const attrs = { 'data-sb-css': block.id }
  if (vnode && typeof vnode.type === 'string') return cloneVNode(vnode, attrs)
  return h('div', attrs, [vnode])
}

/** In a builder preview, mark each section with its block id (for click to select), and never let one bad section
 * stop the page from drawing. */
function previewBlock(block: StoredBlock, draw: () => VNode): VNode {
  let vnode: VNode
  try {
    vnode = draw()
  } catch {
    vnode = h('section', { class: 'section' }, [h('div', { class: 'wrap' }, [h('p', `This ${block.type} section can't be shown until the problems in the panel on the right are fixed.`)])])
  }
  if (vnode && typeof vnode.type === 'string') return cloneVNode(vnode, { 'data-block-id': block.id })
  return h('div', { 'data-block-id': block.id }, [vnode])
}

function backgroundClass(props?: Record<string, unknown>): string {
  if (props?.background === 'card') return ' bg-card'
  if (props?.background === 'warm') return ' bg-warm'
  return ''
}

function wrapSection(children: VNode | null | Array<VNode | null>, props?: Record<string, unknown>): VNode {
  return h('section', { class: 'section' + backgroundClass(props) }, [h('div', { class: 'wrap' }, Array.isArray(children) ? children : [children])])
}

function heroSlides(props: Record<string, unknown>): Array<Record<string, unknown>> {
  if (!Array.isArray(props.slides)) return []
  return props.slides.filter((slide): slide is Record<string, unknown> => !!slide && typeof slide === 'object' && !Array.isArray(slide))
}

/** A real carousel: Hero in a carousel mode with at least two slides. The same check picks the CSS and the script flag. */
function heroCarouselActive(block: { type: string; props: Record<string, unknown> }): boolean {
  if (block.type !== 'Hero') return false
  const mode = block.props.mode
  if (mode !== 'image-carousel' && mode !== 'video-carousel') return false
  return heroSlides(block.props).length >= 2
}

interface VideoFilm {
  video: string
  label?: string
  transcript?: string
}

function videoFilmOf(value: unknown): VideoFilm | undefined {
  if (!value || typeof value !== 'object') return undefined
  const film = value as Record<string, unknown>
  if (typeof film.video !== 'string' || !film.video) return undefined
  return {
    video: film.video,
    label: typeof film.label === 'string' && film.label.trim() ? film.label.trim() : undefined,
    transcript: typeof film.transcript === 'string' && film.transcript.trim() ? film.transcript.trim() : undefined,
  }
}

function videoSrc(videoId: string, site: SiteRenderContext): { src: string; mime: string } {
  const clip = site.media[videoId]
  const webm = clip?.mime === 'video/webm'
  return { src: `/media/${videoId}.${webm ? 'webm' : 'mp4'}`, mime: webm ? 'video/webm' : 'video/mp4' }
}

/** The film button and its dialog. Without hero.js the button is a plain link to the file, which every browser can play. */
function videoFilmNodes(film: VideoFilm | undefined, blockId: string, site: SiteRenderContext, bag: Collector): VNode[] {
  if (!film) return []
  if (!site.media[film.video] && site.mediaComplete) return []
  bag.media.add(film.video)
  bag.needsHeroJs = true
  const { src, mime } = videoSrc(film.video, site)
  const label = film.label ?? 'Watch the film'
  const dialogId = `film-${blockId}`
  const paragraphs = (film.transcript ?? '').split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  return [
    h('a', { class: 'btn btn-film hero-film', href: src, 'data-film': dialogId }, [
      heroSvg({ d: 'M8 5l12 7-12 7z', fill: 'currentColor' }),
      h('span', label),
    ]),
    h('dialog', { class: 'hero-film-dialog', id: dialogId, 'aria-label': label }, [
      h('div', { class: 'hero-film-box' }, [
        h('button', { type: 'button', class: 'hero-film-close', 'aria-label': 'Close the film' }, [
          heroSvg({ d: 'M6 6l12 12M18 6 6 18', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }),
        ]),
        h('video', { class: 'hero-film-video', controls: true, playsinline: true, preload: 'none' }, [h('source', { src, type: mime })]),
        paragraphs.length ? h('details', { class: 'hero-film-transcript' }, [h('summary', 'Transcript'), ...paragraphs.map((part) => h('p', part))]) : null,
      ]),
    ]),
  ]
}

function renderVideoHeroSection(
  heading: unknown,
  subheading: unknown,
  poster: ImageRef | undefined,
  videoId: string,
  cta: unknown,
  site: SiteRenderContext,
  bag: Collector,
  firstHero: boolean,
  reserve: VNode | null = null,
  sizeClass = '',
  extras: { blockId?: string; film?: VideoFilm } = {},
): VNode {
  if (videoId && (site.media[videoId] || !site.mediaComplete)) bag.media.add(videoId)
  const clip = videoId ? site.media[videoId] : undefined
  const playVideo = !!videoId && (!!clip || !site.mediaComplete)
  const ext = clip?.mime === 'video/webm' ? 'webm' : 'mp4'
  const mime = clip?.mime === 'video/webm' ? 'video/webm' : 'video/mp4'
  if (playVideo) bag.needsHeroJs = true
  const filmNodes = videoFilmNodes(extras.film, extras.blockId ?? 'hero', site, bag)
  return h('section', { class: (reserve ? 'hero hero-lead' : 'hero') + sizeClass, 'aria-label': String(heading ?? '') }, [
    ...(reserve ? [reserve] : []),
    pictureVNode(poster, site, bag, { slot: { width: 1280, height: 720 }, eager: firstHero, class: 'hero-media', sizes: HERO_SIZES }),
    playVideo
      ? h('video', { class: 'hero-video', autoplay: true, muted: true, loop: true, playsinline: true, preload: 'none', 'aria-hidden': 'true' }, [
          h('source', { src: `/media/${videoId}.${ext}`, type: mime, media: '(min-width: 641px)' }),
        ])
      : null,
    h('div', { class: 'hero-inner' }, [
      h('h1', String(heading ?? '')),
      subheading ? h('p', String(subheading)) : null,
      filmNodes.length
        ? h('div', { class: 'hero-actions' }, [linkButton(cta as { label: string; href: string } | undefined, bag), filmNodes[0]!])
        : linkButton(cta as { label: string; href: string } | undefined, bag),
    ]),
    ...filmNodes.slice(1),
    playVideo
      ? h('button', { type: 'button', class: 'hero-video-toggle', 'aria-pressed': 'false', 'aria-label': 'Pause the background video', hidden: true }, [
          heroSvg({ d: 'M8 5v14M16 5v14', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }, 'ico-pause'),
          heroSvg({ d: 'M8 5l12 7-12 7z', fill: 'currentColor' }, 'ico-play'),
        ])
      : null,
  ])
}

/** A single-clip video hero (VideoHero, or Hero in video mode without a working carousel). It gets the pause button and its CSS. */
function videoHeroPlays(block: StoredBlock): boolean {
  const p = block.props as Record<string, unknown>
  if (block.type === 'VideoHero') return typeof p.video === 'string' && !!p.video
  if (block.type !== 'Hero') return false
  if (p.mode === 'video') return typeof p.video === 'string' && !!p.video
  return p.mode === 'video-carousel' && !heroCarouselActive(block) && typeof p.video === 'string' && !!p.video
}

function slideText(value: unknown): string {
  return typeof value === 'string' && value ? value : ''
}

function heroSr(label: string): VNode {
  return h('span', { class: 'hero-sr' }, label)
}

function heroSvg(pathAttrs: Record<string, string>, className?: string): VNode {
  return h(
    'svg',
    {
      ...(className ? { class: className } : {}),
      viewBox: '0 0 24 24',
      width: 24,
      height: 24,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    [h('path', pathAttrs)],
  )
}

function renderHeroCarousel(block: StoredBlock, site: SiteRenderContext, bag: Collector, firstHero: boolean): VNode {
  const p = block.props
  const slides = heroSlides(p)
  const count = slides.length
  const videoMode = p.mode === 'video-carousel'
  const first = slides[0] ?? {}
  const heading = slideText(first.heading) || String(p.heading ?? '')
  const subheading = slideText(first.subheading) || (p.subheading ? String(p.subheading) : '')
  return h('section', { class: 'hero hero-carousel', tabindex: '0', 'aria-roledescription': 'carousel', 'aria-label': String(p.heading ?? '') }, [
    h(
      'div',
      { class: 'hero-stage' },
      slides.map((slide, index) => {
        const slideHeading = slideText(slide.heading)
        const slideSubheading = slideText(slide.subheading)
        const image = (slide.image as ImageRef | undefined) ?? (p.poster as ImageRef | undefined) ?? (p.image as ImageRef | undefined)
        const children: VNode[] = []
        const picture = pictureVNode(image, site, bag, { slot: { width: 1280, height: 720 }, eager: firstHero && index === 0, class: 'hero-media', sizes: HERO_SIZES })
        if (picture) children.push(picture)
        if (videoMode) {
          const video = carouselVideo(slide, site, bag)
          if (video) children.push(video)
        }
        return h(
          'div',
          {
            class: 'hero-slide',
            'aria-roledescription': 'slide',
            'aria-label': `Slide ${index + 1} of ${count}`,
            hidden: index === 0 ? undefined : true,
            'data-heading': slideHeading || undefined,
            'data-subheading': slideSubheading || undefined,
          },
          children,
        )
      }),
    ),
    h('div', { class: 'hero-inner' }, [
      h('h1', heading),
      subheading ? h('p', subheading) : null,
      linkButton(p.cta as { label: string; href: string } | undefined, bag),
    ]),
    h('div', { class: 'hero-controls', hidden: true }, [
      h('button', { type: 'button', class: 'hero-prev', 'aria-label': 'Previous slide' }, [
        heroSvg({ d: 'M15 4 7 12l8 8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        heroSr('Previous slide'),
      ]),
      h('button', { type: 'button', class: 'hero-pause', 'aria-label': 'Pause' }, [
        heroSvg({ d: 'M8 5v14M16 5v14', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }, 'ico-pause'),
        heroSvg({ d: 'M8 5l12 7-12 7z', fill: 'currentColor' }, 'ico-play'),
        heroSr('Pause'),
      ]),
      ...slides.map((_, index) =>
        h('button', { type: 'button', class: 'hero-dot', 'aria-label': `Slide ${index + 1} of ${count}` }, [heroSr(`Slide ${index + 1} of ${count}`)]),
      ),
      h('button', { type: 'button', class: 'hero-next', 'aria-label': 'Next slide' }, [
        heroSvg({ d: 'M9 4l8 8-8 8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        heroSr('Next slide'),
      ]),
      h('span', { class: 'hero-live', 'aria-live': 'off' }, `Slide 1 of ${count}`),
    ]),
  ])
}

function carouselVideo(slide: Record<string, unknown>, site: SiteRenderContext, bag: Collector): VNode | null {
  const videoId = typeof slide.video === 'string' ? slide.video : ''
  if (!videoId) return null
  const clip = site.media[videoId]
  if (!clip && site.mediaComplete) return null
  if (clip || !site.mediaComplete) bag.media.add(videoId)
  const ext = clip?.mime === 'video/webm' ? 'webm' : 'mp4'
  const mime = clip?.mime === 'video/webm' ? 'video/webm' : 'video/mp4'
  return h('video', {
    class: 'hero-video',
    muted: true,
    playsinline: true,
    loop: true,
    preload: 'none',
    'data-src': `/media/${videoId}.${ext}`,
    'data-type': mime,
  })
}

export const MISSING_PLUGIN_TEXT = 'This section belongs to a plugin that is turned off or was removed. You can remove it. Turning the plugin back on brings it back.'

function pluginBlockRuntime(site: SiteRenderContext, storedType: string): PluginBlockRuntime | undefined {
  if (site.pluginBlocks) return site.pluginBlocks[storedType]
  return getPluginRuntime(storedType)
}

function missingPluginNote(): VNode {
  return h('section', { class: 'section' }, [h('div', { class: 'wrap' }, [h('p', MISSING_PLUGIN_TEXT)])])
}

function pluginLinkNode(value: unknown, bag: Collector): VNode | null {
  if (!value || typeof value !== 'object') return null
  const label = (value as { label?: unknown }).label
  const href = (value as { href?: unknown }).href
  if (typeof label !== 'string' || !label || typeof href !== 'string' || !isSafeHref(href)) return null
  return h('a', { class: 'btn', href: resolvedHref(href, bag) }, label)
}

function renderPluginBlock(block: StoredBlock, site: SiteRenderContext, bag: Collector): VNode | null {
  const runtime = pluginBlockRuntime(site, block.type)
  if (!runtime) return site.preview ? missingPluginNote() : null
  for (const origin of runtime.csp.img) bag.imgSrcs.add(origin)
  for (const origin of runtime.csp.font) bag.fontSrcs.add(origin)
  for (const origin of runtime.csp.frame) bag.frameSrcs.add(origin)
  for (const origin of runtime.csp.connect) bag.connectSrcs.add(origin)
  for (const origin of runtime.csp.script ?? []) bag.scriptSrcs.add(origin)
  const props = block.props as Record<string, unknown>
  const hooks: TemplateHooks = {
    richtext: (value) => {
      if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'doc' || !Array.isArray((value as { content?: unknown }).content)) return null
      const nodes = renderRichText(value as RichTextDoc, bag)
      return nodes.length ? nodes : null
    },
    image: (value, slot) => {
      if (!value || typeof value !== 'object' || typeof (value as { media?: unknown }).media !== 'string') return null
      return pictureVNode(value as ImageRef, site, bag, { slot, sizes: `(min-width: 1160px) ${slot.width}px, 100vw` })
    },
    link: (value) => pluginLinkNode(value, bag),
  }
  const vnode = runtime.render(
    {
      props,
      computed: evaluateComputed(runtime.computed, props),
      settings: runtime.settings,
      sectionId: block.id,
      blockSlug: pluginTypeSlug(block.type),
    },
    hooks,
  )
  if (!runtime.css && !runtime.siteCss && !authoredCss(site.componentCss?.[block.type])) return vnode
  if (vnode && typeof vnode.type === 'string') return cloneVNode(vnode, { 'data-sb-plugin': block.type })
  return h('div', { 'data-sb-plugin': block.type }, [vnode])
}

function renderBlock(block: StoredBlock, site: SiteRenderContext, bag: Collector, firstHero: boolean, reserve: VNode | null = null): VNode | null {
  if (block.type.includes('/')) return renderPluginBlock(block, site, bag)
  const p = block.props as Record<string, unknown>
  switch (block.type) {
    case 'Hero': {
      if (p.mode === 'video' || (p.mode === 'video-carousel' && !heroCarouselActive(block))) {
        return renderVideoHeroSection(
          p.heading,
          p.subheading,
          (p.poster as ImageRef | undefined) ?? (p.image as ImageRef | undefined),
          typeof p.video === 'string' ? p.video : '',
          p.cta,
          site,
          bag,
          firstHero,
          reserve,
          heroSizeClass(p),
        )
      }
      if (heroCarouselActive(block)) {
        bag.needsHeroJs = true
        return renderHeroCarousel(block, site, bag, firstHero)
      }
      return h('section', { class: (reserve ? 'hero hero-lead' : 'hero') + heroSizeClass(p), 'aria-label': String(p.heading ?? '') }, [
        ...(reserve ? [reserve] : []),
        pictureVNode(p.image as ImageRef | undefined, site, bag, { slot: { width: 1280, height: 720 }, eager: firstHero, class: 'hero-media', sizes: HERO_SIZES }),
        h('div', { class: 'hero-inner' }, [
          h('h1', String(p.heading ?? '')),
          p.subheading ? h('p', String(p.subheading)) : null,
          linkButton(p.cta as { label: string; href: string } | undefined, bag),
        ]),
      ])
    }
    case 'VideoHero':
      return renderVideoHeroSection(p.heading, p.subheading, p.poster as ImageRef | undefined, typeof p.video === 'string' ? p.video : '', p.cta, site, bag, firstHero, reserve, '', {
        blockId: block.id,
        film: videoFilmOf(p.film),
      })
    case 'RichText':
      return wrapSection([h('div', { class: 'prose' }, renderRichText(p.content as RichTextDoc, bag))], p)
    case 'TextAndImage': {
      const layout = p.layout === 'image-left' ? 'split split-image-left' : 'split'
      return wrapSection(
        h('div', { class: layout }, [
          h('div', { class: 'split-copy prose' }, [
            p.heading ? h('h2', String(p.heading)) : null,
            ...renderRichText(p.content as RichTextDoc, bag),
          ]),
          pictureVNode(p.image as ImageRef | undefined, site, bag, { slot: { width: 960, height: 720 }, sizes: HALF_SIZES }),
        ]),
        p,
      )
    }
    case 'Image':
      return wrapSection(
        h('figure', { class: 'figure' }, [
          pictureVNode(p.image as ImageRef | undefined, site, bag, { slot: { width: 1280, height: 853 }, sizes: FIGURE_SIZES }),
          p.caption ? h('figcaption', String(p.caption)) : null,
        ]),
        p,
      )
    case 'Gallery': {
      const images = (p.images as ImageRef[] | undefined) ?? []
      return wrapSection([
        p.heading ? h('h2', String(p.heading)) : null,
        h('div', { class: 'gallery' }, images.map((img) => pictureVNode(img, site, bag, { slot: { width: 800, height: 800 }, sizes: GRID_SIZES }))),
      ], p)
    }
    case 'Quote':
      return wrapSection(
        h('blockquote', { class: 'quote' }, [h('p', String(p.text ?? '')), p.attribution ? h('footer', String(p.attribution)) : null]),
        p,
      )
    case 'Stats': {
      const items = (p.items as { value: string; label: string }[] | undefined) ?? []
      return wrapSection([
        p.heading ? h('h2', String(p.heading)) : null,
        h('div', { class: 'stats' }, items.map((item) => h('div', [h('span', { class: 'stat-value' }, item.value), h('span', { class: 'stat-label' }, item.label)]))),
      ], p)
    }
    case 'CardGrid': {
      const cards = (p.cards as { title: string; text?: string; image?: ImageRef; link?: { label: string; href: string } }[] | undefined) ?? []
      return wrapSection([
        p.heading ? h('h2', String(p.heading)) : null,
        h(
          'div',
          { class: 'cards' },
          cards.map((card) =>
            h('article', { class: 'card' }, [
              pictureVNode(card.image, site, bag, { slot: { width: 640, height: 480 }, sizes: GRID_SIZES }),
              h('div', { class: 'card-body' }, [
                h('h3', card.title),
                card.text ? h('p', card.text) : null,
                linkButton(card.link, bag),
              ]),
            ]),
          ),
        ),
      ], p)
    }
    case 'CallToAction':
      return h('section', { class: `cta-band tone-${String(p.tone ?? 'accent')}` }, [
        h('div', { class: 'wrap' }, [
          h('h2', String(p.heading ?? '')),
          p.text ? h('p', String(p.text)) : null,
          linkButton(p.button as { label: string; href: string } | undefined, bag),
        ]),
      ])
    case 'FAQ': {
      const items = (p.items as { question: string; answer: RichTextDoc }[] | undefined) ?? []
      return wrapSection([
        p.heading ? h('h2', String(p.heading)) : null,
        h(
          'div',
          { class: 'faq' },
          items.map((item) => h('details', [h('summary', item.question), h('div', { class: 'prose' }, renderRichText(item.answer, bag))])),
        ),
      ], p)
    }
    case 'DonationEmbed':
    case 'Embed':
      return renderEmbed(block.type, p, site, bag)
    case 'ImpactTiers':
      return renderImpactTiers(block.id, p, site, bag)
    case 'StripeDonation':
      return renderStripeDonation(p, bag)
    case 'DonationProgress':
      return renderDonationProgress(p, bag)
    case 'MatchBanner':
      return renderMatchBanner(p, bag)
    case 'MatchThermometer':
      return renderMatchThermometer(block.id, p, bag)
    case 'StoryBeforeAfter':
      return renderStoryBeforeAfter(p, site, bag)
    case 'TrustStrip':
      return renderTrustStrip(p, site, bag)
    case 'CustomHtml': {
      // Never run in a builder preview: the preview shares the builder's origin and session.
      if (site.preview) return wrapSection(h('p', { class: 'preview-note' }, site.customCode ? `Custom HTML${p.label ? `: ${String(p.label)}` : ''}. It runs on the published page, not in the preview.` : 'Custom HTML is turned off in Settings › Checks and code.'), p)
      if (!site.customCode) return null
      const html = String(p.html ?? '')
      collectCustomHtml(html, bag)
      return wrapSection(h('div', { class: 'custom-html', innerHTML: html }), p)
    }
    default:
      throw new Error(`Unknown section type "${block.type}" cannot be published.`)
  }
}


function asLink(value: unknown): { label: string; href: string } | undefined {
  if (value && typeof value === 'object' && 'label' in value && 'href' in value) {
    const link = value as { label: string; href: string }
    if (link.label && link.href) return link
  }
  return undefined
}

function addCspOrigin(set: Set<string>, src: string) {
  try {
    const url = new URL(src)
    set.add(`${url.protocol}//${url.host}`)
  } catch {
    /* ignore */
  }
}

function applyBadgeHtml(raw: string, bag: Collector): string {
  const sanitized = sanitizeBadgeHtml(raw)
  for (const src of sanitized.scriptSrcs) {
    bag.scriptSrcs.add(src)
    addCspOrigin(bag.connectSrcs, src)
  }
  for (const src of sanitized.imgSrcs) addCspOrigin(bag.imgSrcs, src)
  for (const src of sanitized.frameSrcs) addCspOrigin(bag.frameSrcs, src)
  return sanitized.html
}

function frequencyLabel(value: string | undefined): string | undefined {
  if (!value) return undefined
  if (value === 'once') return 'One-time'
  return value.charAt(0).toUpperCase() + value.slice(1)
}

interface TierItem {
  amount: string
  title?: string
  explanation?: string
  frequency?: string
  image?: ImageRef
}

function tierGiveAttrs(item: TierItem, className: string): Record<string, string> {
  const prefill = virtuousPrefill({ amount: item.amount, frequency: item.frequency, label: item.amount })
  const attrs: Record<string, string> = { class: className, href: '#donate' }
  if (prefill.amount) attrs['data-donate-amount'] = prefill.amount
  if (prefill.frequency) attrs['data-donate-frequency'] = prefill.frequency
  if (prefill.label) attrs['data-donate-label'] = prefill.label
  return attrs
}

function renderImpactTiers(blockId: string, p: Record<string, unknown>, site: SiteRenderContext, bag: Collector): VNode {
  if (p.layout === 'picker') return renderImpactPicker(blockId, p, site, bag)
  const items = (p.items as TierItem[] | undefined) ?? []
  bag.needsEmbedJs = true
  return wrapSection([
    ...(typeof p.eyebrow === 'string' && p.eyebrow.trim() ? [h('p', { class: 'eyebrow' }, p.eyebrow)] : []),
    p.heading ? h('h2', String(p.heading)) : null,
    p.intro ? h('p', { class: 'lede' }, String(p.intro)) : null,
    h(
      'div',
      { class: 'tiers' },
      items.map((item) => {
        const frequency = virtuousPrefill({ amount: item.amount, frequency: item.frequency, label: item.amount }).frequency
        return h('article', { class: 'tier' }, [
          h('a', tierGiveAttrs(item, 'tier-give'), [
            pictureVNode(item.image, site, bag, { slot: { width: 640, height: 480 }, sizes: GRID_SIZES }),
            h('div', { class: 'tier-body' }, [
              h('p', { class: 'tier-amount' }, item.amount),
              item.title ? h('h3', item.title) : null,
              item.explanation ? h('p', item.explanation) : null,
              frequency ? h('p', { class: 'tier-frequency' }, frequencyLabel(frequency) ?? frequency) : null,
            ]),
          ]),
        ])
      }),
    ),
    p.otherAmount ? h('p', { class: 'tier-other' }, [h('a', { class: 'tier-give', href: '#donate' }, String(p.otherAmount))]) : null,
    linkButton(asLink(p.cta), bag),
  ], p)
}

const PICKER_SIZES = '(max-width: 759px) 100vw, 560px'

function renderImpactPicker(blockId: string, p: Record<string, unknown>, site: SiteRenderContext, bag: Collector): VNode {
  const items = (p.items as TierItem[] | undefined) ?? []
  bag.needsEmbedJs = true
  const group = `it-${blockId}`
  const radios = items.map((item, index) =>
    h('input', {
      class: 'ga-sr',
      type: 'radio',
      name: group,
      id: `${group}-${index + 1}`,
      checked: index === 0 ? true : undefined,
    }),
  )
  const figures = items.map((item, index) =>
    h('figure', { class: 'ga-f', hidden: index === 0 ? undefined : true }, [
      pictureVNode(item.image, site, bag, { slot: { width: 640, height: 480 }, sizes: PICKER_SIZES, eager: index === 0 }),
      h('figcaption', [h('b', item.amount), item.explanation ? h('span', item.explanation) : null]),
    ]),
  )
  const labels = items.map((item, index) =>
    h('label', { class: 'ga-l', for: `${group}-${index + 1}` }, [h('b', item.amount), item.title ? h('span', item.title) : null]),
  )
  const gives = items.map((item, index) =>
    h('a', { ...tierGiveAttrs(item, 'btn tier-give ga-give'), hidden: index === 0 ? undefined : true }, `Give ${item.amount}`),
  )
  const other = typeof p.otherAmount === 'string' && p.otherAmount.trim() ? h('a', { class: 'tier-other', href: '#donate' }, p.otherAmount) : null
  return wrapSection([
    ...(typeof p.eyebrow === 'string' && p.eyebrow.trim() ? [h('p', { class: 'eyebrow' }, p.eyebrow)] : []),
    p.heading ? h('h2', String(p.heading)) : null,
    p.intro ? h('p', { class: 'lede' }, String(p.intro)) : null,
    h('div', { class: 'ga' }, [
      ...radios,
      h('div', { class: 'ga-stage' }, figures),
      h('div', { class: 'ga-list' }, labels),
      h('div', { class: 'ga-foot' }, [...gives, other]),
    ]),
    // No section button under the picker: the card's own "Give $X" is the ask.
  ], p)
}

interface StripeTier {
  amount: string
  impact: string
  href: string
}

function stripeTiers(value: unknown): StripeTier[] {
  if (!Array.isArray(value)) return []
  const tiers: StripeTier[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.amount !== 'string' || typeof row.impact !== 'string' || typeof row.href !== 'string') continue
    tiers.push({ amount: row.amount, impact: row.impact, href: row.href })
  }
  return tiers
}

/** Currency symbol plus the amount label. A label that already starts with the symbol is left as written. */
function stripeAmountLabel(currency: string, amount: string): string {
  const symbol = currency.trim()
  const label = amount.trim()
  if (!symbol || label.startsWith(symbol)) return label
  return symbol + label
}

function stripeTierCard(item: StripeTier, currency: string, clientReferenceId: string | undefined, bag: Collector): VNode | null {
  const href = stripeDonationHref(item.href, clientReferenceId)
  if (!href) return null
  return h('article', { class: 'tier' }, [
    h('a', { class: 'tier-give', href: resolvedHref(href, bag) }, [
      h('div', { class: 'tier-body' }, [
        h('p', { class: 'tier-amount' }, stripeAmountLabel(currency, item.amount)),
        item.impact.trim() ? h('p', item.impact) : null,
      ]),
    ]),
  ])
}

function stripeTierCards(items: StripeTier[], currency: string, clientReferenceId: string | undefined, bag: Collector): VNode[] {
  const cards: VNode[] = []
  for (const item of items) {
    const card = stripeTierCard(item, currency, clientReferenceId, bag)
    if (card) cards.push(card)
  }
  return cards
}

function renderStripeDonation(p: Record<string, unknown>, bag: Collector): VNode {
  const currency = typeof p.currency === 'string' && p.currency.trim() ? p.currency : '$'
  const clientReferenceId = p.prefillClientReference === true ? clientReferenceForPath(bag.pagePath) : undefined
  const oneTime = stripeTierCards(stripeTiers(p.tiers), currency, clientReferenceId, bag)
  const monthly = stripeTierCards(stripeTiers(p.monthly), currency, clientReferenceId, bag)
  const other = p.other && typeof p.other === 'object' ? (p.other as { label?: unknown; href?: unknown }) : undefined
  const otherHref = typeof other?.href === 'string' ? stripeDonationHref(other.href, clientReferenceId) : null
  const otherLabel = typeof other?.label === 'string' ? other.label.trim() : ''
  return wrapSection([
    p.heading ? h('h2', String(p.heading)) : null,
    p.intro ? h('p', { class: 'lede' }, String(p.intro)) : null,
    monthly.length ? h('p', { class: 'eyebrow' }, 'One-time') : null,
    oneTime.length ? h('div', { class: 'tiers' }, oneTime) : null,
    otherHref && otherLabel ? h('p', { class: 'tier-other' }, [h('a', { class: 'tier-give', href: resolvedHref(otherHref, bag) }, otherLabel)]) : null,
    monthly.length ? h('p', { class: 'eyebrow' }, 'Monthly') : null,
    monthly.length ? h('div', { class: 'tiers' }, monthly) : null,
    typeof p.smallPrint === 'string' && p.smallPrint.trim() ? h('p', { class: 'tier-other' }, p.smallPrint) : null,
  ], p)
}

function renderDonationProgress(p: Record<string, unknown>, bag: Collector): VNode {
  const raised = String(p.raised ?? '')
  const goal = String(p.goal ?? '')
  const currency = typeof p.currency === 'string' ? p.currency : ''
  const percent = progressPercent(raised, goal)
  const raisedLabel = formatMoney(currency, raised)
  const goalLabel = formatMoney(currency, goal)
  const label = typeof p.label === 'string' && p.label ? p.label : 'raised so far'
  return wrapSection([
    p.heading ? h('h2', String(p.heading)) : null,
    percent !== null
      ? h('progress', { class: 'goal-progress', max: 100, value: percent, 'aria-label': `${percent}% of the goal` }, `${percent}%`)
      : null,
    h('p', { class: 'progress-meta' }, `${raisedLabel} ${label} of ${goalLabel}`),
    p.matchLine ? h('p', { class: 'progress-match' }, String(p.matchLine)) : null,
    p.endDate ? h('p', { class: 'progress-date' }, `Until ${String(p.endDate)}`) : null,
    linkButton(asLink(p.cta), bag),
  ], p)
}

function renderMatchBanner(p: Record<string, unknown>, bag: Collector): VNode {
  const endDate = typeof p.endDate === 'string' ? p.endDate : undefined
  const hideWhenPassed = p.hideWhenPassed !== false
  if (endDate && hideWhenPassed && hasEnded(endDate)) {
    return h('section', { class: 'match-banner is-ended', hidden: true, 'aria-hidden': 'true' })
  }
  const end = endDate ? endOfUtcDay(endDate) : null
  if (end) bag.needsEmbedJs = true
  const toneName = String(p.tone ?? 'neutral')
  return h('section', { class: `match-banner tone-${toneName}`, 'data-countdown': end ? end.toISOString() : undefined, 'data-hide-when-passed': end && hideWhenPassed ? 'true' : undefined }, [
    h('div', { class: 'wrap' }, [
      h('p', { class: 'match-message' }, String(p.message ?? '')),
      p.matchLine ? h('p', { class: 'match-line' }, String(p.matchLine)) : null,
      endDate ? h('p', { class: 'match-countdown' }, [h('time', { datetime: endDate, 'data-countdown-label': 'true' }, `Until ${endDate}`)]) : null,
      linkButton(asLink(p.cta), bag),
    ]),
  ])
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function swatch(kind: 'd' | 'm'): VNode {
  return h('span', { class: `th-swatch th-swatch-${kind}`, 'aria-hidden': 'true' })
}

function renderMatchThermometer(blockId: string, p: Record<string, unknown>, bag: Collector): VNode {
  bag.needsThermometerJs = true
  const currency = typeof p.currency === 'string' && p.currency.trim() ? p.currency : '$'
  const figures = thermoFigures({
    goal: num(p.goal),
    raised: num(p.raised),
    matched: num(p.matched),
    donors: num(p.donors),
    matchCap: num(p.matchCap),
    matchUsed: typeof p.matchUsed === 'number' ? p.matchUsed : null,
  })
  const label = gaugeLabel(currency, figures.total, figures.goal, figures.percent)
  const ticks = goalTicks(currency, figures.goal)
  const tube = tubeLayout(figures.percent, figures.raisedShare, figures.totalShare, ticks)
  const bar = barLayout(figures.percent, figures.raisedShare, figures.totalShare)
  const stripeId = `th-stripe-${blockId}`
  const clipId = `th-clip-${blockId}`
  const barStripeId = `th-bar-stripe-${blockId}`
  const barClipId = `th-bar-clip-${blockId}`
  const clock = countdownParts(bag.now, typeof p.endsAt === 'string' ? p.endsAt : '')
  const countdownHeading = typeof p.countdownHeading === 'string' && p.countdownHeading.trim() ? p.countdownHeading : 'Time left'
  const endLabel = typeof p.endLabel === 'string' ? p.endLabel : ''
  const matchMax = figures.matchCap > 0 ? figures.matchCap : 1
  const matchValue = figures.matchCap > 0 ? figures.matchUsed : 0

  const stripeDefs = (id: string) =>
    h('pattern', { id, width: 12, height: 12, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, [
      h('rect', { width: 12, height: 12, class: 'th-stripe-a' }),
      h('rect', { width: 6, height: 12, class: 'th-stripe-b' }),
    ])

  const tubeSvg = h('svg', { class: 'th-tube', viewBox: '0 0 150 420', role: 'img', 'aria-label': label }, [
    h('defs', [
      stripeDefs(stripeId),
      h('clipPath', { id: clipId }, [h('rect', { x: 40, y: 10, width: 40, height: 345, rx: 20 })]),
    ]),
    h('rect', { class: 'th-glass', x: 36, y: 6, width: 48, height: 350, rx: 24 }),
    h('g', { 'clip-path': `url(#${clipId})` }, [
      tube.donationsHeight > 0 ? h('rect', { class: 'th-mercury', x: 40, y: tube.yRaised, width: 40, height: tube.donationsHeight }) : null,
      tube.matchHeight > 0 ? h('rect', { x: 40, y: tube.yTotal, width: 40, height: tube.matchHeight, fill: `url(#${stripeId})` }) : null,
    ]),
    h('circle', { class: 'th-glass', cx: 60, cy: 370, r: 44 }),
    tube.donationsHeight > 0 ? h('circle', { class: 'th-mercury', cx: 60, cy: 370, r: 36 }) : null,
    tube.donationsHeight > 0 ? h('rect', { class: 'th-mercury', x: 40, y: 320, width: 40, height: 40 }) : null,
    tube.donationsHeight > 0 ? h('ellipse', { class: 'th-shine', cx: 50, cy: 356, rx: 7, ry: 11 }) : null,
    h(
      'g',
      { class: 'th-ticks' },
      tube.ticks.flatMap((tick) => [
        h('line', { x1: 84, x2: 94, y1: tick.y, y2: tick.y }),
        tick.showLabel ? h('text', { x: 100, y: r1Text(tick.y + 5) }, tick.label) : null,
      ]),
    ),
    h('g', { class: 'th-badge' }, [
      h('rect', { class: 'th-badge-bg', x: tube.badgeX, y: tube.badgeY, width: tube.badgeW, height: tube.badgeH, rx: 14 }),
      h('text', { class: 'th-badge-text', x: tube.badgeTextX, y: tube.badgeTextY, 'text-anchor': 'middle' }, `${figures.percent}%`),
    ]),
  ])

  const barSvg = h('svg', { class: 'th-bar-svg', viewBox: '0 0 320 78', 'aria-hidden': 'true', focusable: 'false' }, [
    h('defs', [
      stripeDefs(barStripeId),
      h('clipPath', { id: barClipId }, [h('rect', { x: bar.innerX, y: bar.innerY, width: bar.innerW, height: bar.innerH, rx: 19 })]),
    ]),
    h('rect', { class: 'th-glass', x: bar.trackX, y: bar.trackY, width: bar.trackW, height: bar.trackH, rx: 23 }),
    h('g', { 'clip-path': `url(#${barClipId})` }, [
      bar.raisedW > 0 ? h('rect', { class: 'th-mercury', x: bar.innerX, y: bar.innerY, width: bar.raisedW, height: bar.innerH }) : null,
      bar.matchW > 0 ? h('rect', { x: bar.innerX + bar.raisedW, y: bar.innerY, width: bar.matchW, height: bar.innerH, fill: `url(#${barStripeId})` }) : null,
    ]),
    h('g', { class: 'th-badge' }, [
      h('rect', { class: 'th-badge-bg', x: bar.badgeX, y: bar.badgeY, width: bar.badgeW, height: bar.badgeH, rx: 13 }),
      h('text', { class: 'th-badge-text', x: bar.badgeTextX, y: bar.badgeTextY, 'text-anchor': 'middle' }, `${figures.percent}%`),
    ]),
  ])

  const countdown = clock.ended
    ? h('p', { class: 'th-ended' }, ENDED_TEXT)
    : h('div', { class: 'th-cd', 'data-end': String(p.endsAt ?? ''), 'data-ended-text': ENDED_TEXT }, [
        h('div', [h('b', String(clock.days)), h('span', 'days')]),
        h('div', [h('b', pad2(clock.hours)), h('span', 'hrs')]),
        h('div', [h('b', pad2(clock.minutes)), h('span', 'min')]),
        h('div', [h('b', pad2(clock.seconds)), h('span', 'sec')]),
      ])

  return wrapSection([
    p.eyebrow ? h('p', { class: 'eyebrow' }, String(p.eyebrow)) : null,
    p.heading ? h('h2', String(p.heading)) : null,
    p.intro ? h('p', { class: 'lede' }, String(p.intro)) : null,
    h('article', { class: 'th' }, [
      h('div', { class: 'th-hd' }, [
        h('span', { class: 'th-chip' }, [h('span', { class: 'th-dot', 'aria-hidden': 'true' }), chipText(currency, figures.matchCap)]),
        h('p', { class: 'th-big' }, money(currency, figures.total)),
        h('p', { class: 'th-bigl' }, [
          'total impact (gifts + match) of ',
          h('b', money(currency, figures.goal)),
          ' goal · ',
          h('b', `${figures.percent}%`),
          ' funded',
        ]),
      ]),
      h('div', { class: 'th-gauge' }, [
        h('div', { class: 'th-tubewrap' }, [tubeSvg]),
        h('div', { class: 'th-bar', role: 'img', 'aria-label': label }, [
          barSvg,
          h(
            'div',
            { class: 'th-scale' },
            ticks.map((tick) => h('span', tick.label)),
          ),
        ]),
        h('ul', { class: 'th-legend' }, [h('li', [swatch('d'), 'Donations']), h('li', [swatch('m'), 'Matched'])]),
      ]),
      h('div', { class: 'th-info' }, [
        h('dl', { class: 'th-stats' }, [
          h('div', [h('dt', [swatch('d'), 'Raised']), h('dd', money(currency, figures.raised))]),
          h('div', [h('dt', [swatch('m'), 'Matched']), h('dd', money(currency, figures.matched))]),
          h('div', [h('dt', 'Donors'), h('dd', groupNumber(figures.donors))]),
        ]),
        h('div', { class: 'th-mf' }, [
          h('div', { class: 'th-mf-h' }, [
            h('span', 'Match fund used'),
            h('span', [h('b', money(currency, figures.matchUsed)), ` of ${money(currency, figures.matchCap)}`]),
          ]),
          h('progress', { class: 'th-mf-bar', max: matchMax, value: matchValue }, `${figures.matchCap > 0 ? Math.round((figures.matchUsed / figures.matchCap) * 100) : 0}%`),
        ]),
        h('p', { class: 'th-cd-h' }, countdownHeading),
        countdown,
        endLabel ? h('p', { class: 'th-when' }, endLabel) : null,
        linkButton(asLink(p.cta), bag, 'btn'),
        p.note ? h('p', { class: 'th-note' }, String(p.note)) : null,
      ]),
    ]),
  ], p)
}

function r1Text(n: number): number {
  return Math.round(n * 10) / 10
}

function renderStoryBeforeAfter(p: Record<string, unknown>, site: SiteRenderContext, bag: Collector): VNode {
  return wrapSection([
    p.eyebrow ? h('p', { class: 'eyebrow' }, String(p.eyebrow)) : null,
    p.heading ? h('h2', String(p.heading)) : null,
    h('div', { class: 'prose' }, renderRichText(p.content as RichTextDoc, bag)),
    h('div', { class: 'before-after' }, [
      h('figure', [pictureVNode(p.before as ImageRef | undefined, site, bag, { slot: { width: 960, height: 720 }, sizes: HALF_SIZES }), h('figcaption', String(p.beforeCaption ?? 'Before'))]),
      h('figure', [pictureVNode(p.after as ImageRef | undefined, site, bag, { slot: { width: 960, height: 720 }, sizes: HALF_SIZES }), h('figcaption', String(p.afterCaption ?? 'After'))]),
    ]),
    p.quote ? h('blockquote', { class: 'quote' }, [h('p', String(p.quote)), p.attribution ? h('footer', String(p.attribution)) : null]) : null,
    linkButton(asLink(p.cta), bag),
  ], p)
}

interface TrustItem {
  name: string
  logo?: ImageRef
  note?: string
  href?: string
  badgeHtml?: string
  group?: string
}

function renderTrustStrip(p: Record<string, unknown>, site: SiteRenderContext, bag: Collector): VNode {
  const items = (p.items as TrustItem[] | undefined) ?? []
  const groups: { label: string; items: TrustItem[] }[] = []
  for (const item of items) {
    const label = item.group?.trim() ?? ''
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return wrapSection([
    p.eyebrow ? h('p', { class: 'eyebrow' }, String(p.eyebrow)) : null,
    p.heading ? h('h2', String(p.heading)) : null,
    p.intro ? h('p', { class: 'lede' }, String(p.intro)) : null,
    h(
      'div',
      { class: 'trust-groups' },
      groups.map((group) =>
        h('div', { class: 'trust-group' }, [
          group.label ? h('h3', { class: 'trust-group-label' }, group.label) : null,
          h(
            'ul',
            { class: 'trust-strip' },
            group.items.map((item) => {
              const badge = item.badgeHtml ? applyBadgeHtml(item.badgeHtml, bag) : ''
              const logo = pictureVNode(item.logo, site, bag, { class: 'trust-logo', sizes: TRUST_SIZES })
              const inner: Array<VNode | string | null> = [
                badge ? h('div', { class: 'trust-badge', innerHTML: badge }) : null,
                logo,
                h('span', { class: 'trust-name' }, item.name),
                item.note ? h('span', { class: 'trust-note' }, item.note) : null,
              ]
              const children = inner.filter(Boolean)
              return h('li', { class: 'trust-item' }, [
                item.href && !badge ? h('a', { href: resolvedHref(item.href, bag), class: 'trust-link' }, children) : children,
              ])
            }),
          ),
        ]),
      ),
    ),
  ], p)
}

function donateSymbol(config: Record<string, unknown>): string {
  const raw = config.currency
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > 4 || /[\s<>]/.test(raw)) return '$'
  return raw
}

function donatePreview(symbol: string): VNode {
  const money = (amount: number) => formatMoney(symbol, String(amount))
  const chips = [50, 100, 250, 500]
  return h('div', { class: 'donate-preview' }, [
    h('div', { class: 'dp-tabs', role: 'group', 'aria-label': 'How often' }, [
      h('span', { class: 'dp-tab is-on', 'aria-current': 'true' }, 'Give once'),
      h('span', { class: 'dp-tab' }, 'Monthly'),
    ]),
    h('p', { class: 'dp-amount' }, money(50)),
    h('div', { class: 'dp-chips' }, chips.map((amount, index) => h('span', { class: index === 0 ? 'dp-chip is-on' : 'dp-chip' }, money(amount)))),
    h('p', { class: 'dp-other' }, [h('span', 'Other amount'), h('span', money(50))]),
    h('p', { class: 'dp-total' }, [h('span', 'Total'), h('b', money(50))]),
    h('button', { type: 'button', disabled: true }, 'Continue'),
  ])
}

function renderEmbed(type: string, p: Record<string, unknown>, site: SiteRenderContext, bag: Collector): VNode {
  const id = String(p.embed ?? '')
  const embed = site.embeds[id]
  const heading = p.heading ? h('h2', String(p.heading)) : p.title ? h('h2', String(p.title)) : null
  const anchor = typeof p.anchor === 'string' ? p.anchor : undefined
  if (!embed) {
    return h('section', { class: (type === 'DonationEmbed' ? 'donate' : 'embed') + backgroundClass(p), id: anchor }, [
      h('div', { class: 'wrap' }, [heading, h('p', { class: 'embed-fallback' }, 'This form is not available.')]),
    ])
  }
  if (embed.provider === 'virtuous') {
    bag.needsEmbedJs = true
    bag.needsVirtuousEmbed = true
    bag.scriptSrcs.add(VIRTUOUS_SCRIPT)
    const formId = String(embed.config.formId ?? '')
    return h('section', { class: 'donate' + backgroundClass(p), id: anchor }, [
      h('div', { class: 'wrap' }, [
        heading,
        h('div', { class: 'donate-box', 'data-embed': 'virtuous', 'data-src': VIRTUOUS_SCRIPT, 'data-vform': formId }, [
          h('p', { class: 'donate-prefill-hint', hidden: true, 'data-donate-hint': 'true' }),
          donatePreview(typeof p.currency === 'string' && p.currency.trim() && !/[\s<>]/.test(p.currency) ? p.currency.trim() : donateSymbol(embed.config)),
        ]),
      ]),
    ])
  }
  const config: Record<string, string> = {}
  for (const [key, value] of Object.entries(embed.config)) if (typeof value === 'string') config[key] = value
  const resolved = resolveEmbed(embed.provider, config, site.embedPolicy ?? {})
  const src = resolved.ok ? resolved.view.src : null
  const title = resolved.ok && resolved.view.sandbox ? embed.name.trim() : embed.name || String(p.title ?? 'Embedded content')
  if (src) for (const origin of resolved.ok ? resolved.view.frameOrigins : []) bag.frameSrcs.add(origin)
  const frame =
    src && title
      ? h('iframe', {
          class: 'embed-frame',
          src,
          title,
          loading: 'lazy',
          referrerpolicy: resolved.ok ? resolved.view.referrerPolicy : 'no-referrer',
          ...(resolved.ok && resolved.view.sandbox ? { sandbox: resolved.view.sandbox } : {}),
          ...(resolved.ok && resolved.view.allow ? { allow: resolved.view.allow } : {}),
        })
      : h('p', { class: 'embed-fallback' }, 'This embed is not available.')
  return h('section', { class: 'embed' + backgroundClass(p), id: anchor }, [h('div', { class: 'wrap' }, [heading, frame])])
}

/** The header owns the menu look (one place to choose it; Spencer, 21 Nov 2026). The brand pack's old menuStyle is
 *  only used when there is no live header. */
function menuStyleOf(site: SiteRenderContext): HeaderDoc['style'] {
  return site.header?.doc.style ?? site.brand?.menuStyle ?? 'simple'
}

function headerClass(style: HeaderDoc['style'] | undefined, appearance?: HeaderDoc['appearance'], overHero = false, jsOver = false): string {
  const base =
    style === 'centred'
      ? 'site-header site-header-centred'
      : style === 'mega'
        ? 'site-header site-header-mega'
        : style === 'hamburger'
          ? 'site-header site-header-hamburger'
          : 'site-header'
  const withLook = appearance === 'dark' ? `${base} site-header-dark` : base
  const withOver = overHero ? `${withLook} site-header-over` : withLook
  return jsOver ? `${withOver} js-over` : withOver
}

/** A small heart for Donate buttons. Decorative: the button text carries the meaning. */
function heartIcon(): VNode {
  return h('svg', { class: 'ico-heart', viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true', focusable: 'false' }, [
    h('path', { fill: 'currentColor', d: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z' }),
  ])
}

function utilityLink(site: SiteRenderContext, bag: Collector, place?: 'bar' | 'drawer', tabIndex?: string): VNode | null {
  const utility = site.header?.doc.utility
  if (!utility) return null
  const link = resolveLink(utility.target, utility.label, site, bag)
  const className = place === 'bar' ? 'util util-bar' : place === 'drawer' ? 'util util-drawer' : 'util'
  return h('a', { class: className, href: link.href, tabindex: tabIndex }, utility.label)
}

const TILE_SIZES = '(max-width: 1023px) 45vw, 28rem'
/** Displayed logo box at a 16px root: 2.5rem tall, width capped at 14rem. Attributes stop a wide file from wrapping the bar. */
const LOGO_DISPLAY_H = 40
const LOGO_MAX_W = 224

function logoBox(width?: number | null, height?: number | null): { width: number; height: number } {
  if (!width || !height || width <= 0 || height <= 0) return { width: LOGO_MAX_W, height: LOGO_DISPLAY_H }
  const scaled = Math.round((LOGO_DISPLAY_H * width) / height)
  if (scaled <= LOGO_MAX_W) return { width: scaled, height: LOGO_DISPLAY_H }
  return { width: LOGO_MAX_W, height: Math.max(1, Math.round((LOGO_MAX_W * height) / width)) }
}

function navChevron(): VNode {
  return h('svg', { class: 'nav-chev', viewBox: '0 0 24 24', width: '14', height: '14', 'aria-hidden': 'true', focusable: 'false' }, [
    h('path', { d: 'M5 9l7 7 7-7', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  ])
}

function navArrow(): VNode {
  return h('svg', { class: 'nav-arw', viewBox: '0 0 24 24', width: '16', height: '16', 'aria-hidden': 'true', focusable: 'false' }, [
    h('path', { d: 'M9 5l7 7-7 7', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  ])
}

function burgerSummary(): VNode {
  return h('summary', { 'aria-label': 'Menu' }, [h('span'), h('span'), h('span')])
}

/** Banner message and a second Donate, phone drawer only. Desktop keeps the banner above the bar. */
function drawerTail(site: SiteRenderContext, bag: Collector): VNode[] {
  const nodes: VNode[] = []
  const banner = site.banner
  if (banner?.doc.enabled && banner.doc.message && banner.doc.link) {
    const link = resolveLink(banner.doc.link.target, banner.doc.link.label, site, bag)
    nodes.push(h('a', { class: 'nav-report', href: link.href }, banner.doc.message))
  }
  const cta = site.header?.doc.cta
  if (cta) {
    const headerCta = resolveLink(cta.target, cta.label, site, bag)
    const label = cta.icon === 'heart' ? [heartIcon(), h('span', headerCta.label)] : headerCta.label
    nodes.push(h('a', { class: 'cta-btn nav-donate-wide', href: headerCta.href }, label))
  }
  return nodes
}

/** One small WebP for a mega tile. Missing library photos are left out on a real publish, same as other pictures. */
function tileImage(image: ImageRef, label: string, site: SiteRenderContext, bag: Collector): VNode | null {
  const entry = site.media[image.media]
  if (!entry && site.preview) {
    return h('img', {
      src: previewPlaceholder(image.media),
      alt: image.alt ?? '',
      width: 640,
      height: 420,
      loading: 'lazy',
      decoding: 'async',
      'data-sample-photo': '',
    })
  }
  if (!entry && site.mediaComplete) return null
  if (entry?.kind === 'video' || entry?.kind === 'document' || entry?.kind === 'font') return null
  bag.media.add(image.media)
  const alt = image.decorative || entry?.decorative ? '' : (image.alt?.trim() || entry?.alt?.trim() || label)
  const width = entry?.width ?? 640
  const height = entry?.height ?? 420
  if (entry?.kind === 'svg' || entry?.mime === 'image/svg+xml') {
    return h('img', { src: `/media/${image.media}.svg`, alt, width, height, loading: 'lazy', decoding: 'async' })
  }
  const widths = widthsForMedia(entry)
  const srcW = widths.find((w) => w >= 640) ?? widths[widths.length - 1] ?? 640
  return h('img', {
    src: `/media/${image.media}-${srcW}.webp`,
    srcset: widths.map((w) => `/media/${image.media}-${w}.webp ${w}w`).join(', '),
    sizes: TILE_SIZES,
    alt,
    width,
    height,
    loading: 'lazy',
    decoding: 'async',
  })
}

/** Fresh vnodes each call. A vnode cannot sit in both the desktop bar and the phone menu. */
function menuItems(site: SiteRenderContext, bag: Collector): VNode[] {
  const key = site.header?.doc.menuKey ?? 'main'
  const menu = site.menus[key]
  if (!menu) return []
  const style = menuStyleOf(site)
  return menu.doc.items.map((item) => {
    const link = resolveLink(item.target, item.label, site, bag)
    if (!item.children.length) return h('a', { href: link.href }, item.label)
    const textLinks = item.children.map((child) => {
      const c = resolveLink(child.target, child.label, site, bag)
      return h('li', [h('a', { href: c.href }, child.label)])
    })
    const tiles = style === 'mega' ? item.children.filter((child) => child.featured).slice(0, 5) : []
    const summary = h('summary', [item.label, navChevron()])
    if (!tiles.length) {
      if (style !== 'mega') return h('details', [summary, h('ul', textLinks)])
      return h('details', [
        summary,
        h('div', { class: 'nav-drop' }, [
          h('div', { class: 'nav-drop-in' }, [
            h('a', { class: 'nav-group-title', href: link.href }, [item.label, navArrow()]),
            h('ul', { class: 'nav-mega-panel nav-mega-links' }, textLinks),
          ]),
        ]),
      ])
    }
    return h('details', [
      summary,
      h('div', { class: 'nav-drop' }, [
        h('div', { class: 'nav-drop-in nav-drop-grid' }, [
          h(
            'ul',
            { class: 'nav-mega-tiles' },
            tiles.map((child, index) => {
              const c = resolveLink(child.target, child.label, site, bag)
              const img = child.image ? tileImage(child.image, child.label, site, bag) : null
              const size = index < 2 ? 'tile-lg' : 'tile-sm'
              const className = img ? `tile ${size}` : `tile ${size} tile-text`
              return h('li', [
                h('a', { class: className, href: c.href }, img ? [img, h('span', [child.label, navArrow()])] : [h('span', [child.label, navArrow()])]),
              ])
            }),
          ),
          h('div', { class: 'nav-drop-side' }, [
            h('a', { class: 'nav-group-title', href: link.href }, [item.label, navArrow()]),
            h('ul', { class: 'nav-mega-links' }, textLinks),
          ]),
        ]),
      ]),
    ])
  })
}

function renderNav(site: SiteRenderContext, bag: Collector): VNode | null {
  const key = site.header?.doc.menuKey ?? 'main'
  const menu = site.menus[key]
  if (!menu) return null
  bag.siteParts.add(menu.id)
  const style = menuStyleOf(site)
  const items = menuItems(site, bag)
  if (style === 'hamburger') {
    const inMenu = utilityLink(site, bag, 'drawer')
    const panel = [...items, ...(inMenu ? [inMenu] : []), ...drawerTail(site, bag)]
    return h('details', { class: 'nav nav-hamburger', 'aria-label': 'Site' }, [
      burgerSummary(),
      h('div', { class: 'nav-panel' }, panel),
    ])
  }
  const utility = utilityLink(site, bag)
  return h('nav', { class: style === 'mega' ? 'nav nav-mega' : 'nav', 'aria-label': 'Site' }, utility ? [...items, utility] : items)
}

/** Phone menu for simple, centred, and mega. Hamburger already returns its one details from renderNav. */
function renderMobileNav(site: SiteRenderContext, bag: Collector): VNode | null {
  if (menuStyleOf(site) === 'hamburger') return null
  const key = site.header?.doc.menuKey ?? 'main'
  const menu = site.menus[key]
  if (!menu) return null
  const style = menuStyleOf(site)
  const items = menuItems(site, bag)
  const utility = utilityLink(site, bag)
  const className = style === 'mega' ? 'nav nav-hamburger nav-mega' : 'nav nav-hamburger'
  const panel = [...items, ...(utility ? [utility] : []), ...drawerTail(site, bag)]
  return h('details', { class: className, 'aria-label': 'Site' }, [
    burgerSummary(),
    h('div', { class: 'nav-panel' }, panel),
  ])
}

/** The site-relative URL a logo is served from: the SVG itself, or the widest raster rendition. */
function logoSrcPath(id: string, entry: MediaCatalogEntry): string {
  if (entry.kind === 'svg' || entry.mime === 'image/svg+xml') return `/media/${id}.svg`
  const widths = widthsForMedia(entry)
  return `/media/${id}-${widths[widths.length - 1] ?? 320}.webp`
}

function logoOrName(site: SiteRenderContext, bag: Collector, opts: { dark?: boolean } = {}): VNode | string {
  const dark = !!opts.dark
  const darkId = site.brand?.logoDarkMediaId
  const lightId = site.brand?.logoMediaId
  const id = dark && darkId ? darkId : lightId
  if (!id) return site.name
  const entry = site.media[id]
  if (!entry || entry.kind === 'video' || entry.kind === 'document' || entry.kind === 'font') return site.name
  bag.media.add(id)
  if (dark && darkId && darkId !== lightId) bag.media.add(darkId)
  if (lightId && lightId !== id) bag.media.add(lightId)
  const alt = entry.alt?.trim() || site.name
  const fallback = dark && !darkId
  const className = fallback ? 'site-logo site-logo-fallback-light' : 'site-logo'
  const box = logoBox(entry.width, entry.height)
  if (entry.kind === 'svg' || entry.mime === 'image/svg+xml') {
    return h('img', {
      class: className,
      src: logoSrcPath(id, entry),
      alt,
      width: box.width,
      height: box.height,
      decoding: 'async',
    })
  }
  const widths = widthsForMedia(entry)
  return h('img', {
    class: className,
    src: logoSrcPath(id, entry),
    srcset: widths.map((w) => `/media/${id}-${w}.webp ${w}w`).join(', '),
    sizes: '(max-width: 1023px) 134px, 224px',
    alt,
    width: box.width,
    height: box.height,
    decoding: 'async',
  })
}

/** Top-level labels only. Closed dropdowns are position absolute, so the panel markup is not needed for height,
 *  and a second details/summary would be a second menu. */
function reserveNav(site: SiteRenderContext, bag: Collector): VNode | null {
  if (menuStyleOf(site) === 'hamburger') return null
  const key = site.header?.doc.menuKey ?? 'main'
  const menu = site.menus[key]
  if (!menu) return null
  const style = menuStyleOf(site)
  const items = menu.doc.items.map((item) => {
    const link = resolveLink(item.target, item.label, site, bag)
    return h('a', { href: link.href, tabindex: '-1' }, item.label)
  })
  const utility = utilityLink(site, bag, undefined, '-1')
  return h('nav', { class: style === 'mega' ? 'nav nav-mega' : 'nav' }, utility ? [...items, utility] : items)
}

/** Inert copy of the closed bar. The phone panel is omitted. A span stands in for the Menu button, because that
 *  button is in the row on a phone and is the whole menu for a hamburger header. */
function reserveBar(site: SiteRenderContext, bag: Collector): VNode {
  const style = menuStyleOf(site)
  const hamburger = style === 'hamburger'
  const menuKey = site.header?.doc.menuKey ?? 'main'
  const hasMenu = !!site.menus[menuKey]
  const cta = site.header?.doc.cta
  const headerCta = cta ? resolveLink(cta.target, cta.label, site, bag) : null
  const ctaNode = headerCta
    ? h('a', { class: 'cta-btn', href: headerCta.href, tabindex: '-1' }, cta?.icon === 'heart' ? [heartIcon(), h('span', headerCta.label)] : headerCta.label)
    : null
  const standIn = hasMenu ? h('span', { class: 'reserve-menu' }, [h('span'), h('span'), h('span')]) : null
  const barUtility = hamburger && hasMenu ? utilityLink(site, bag, 'bar', '-1') : null
  return h(
    'div',
    {
      class: `hero-reserve ${headerClass(style, site.header?.doc.appearance, true, true)}`,
      'aria-hidden': 'true',
      inert: true,
    },
    [
      h('div', { class: 'site-header-inner' }, [
        h('a', { class: 'site-title', href: '/', tabindex: '-1' }, logoOrName(site, bag, { dark: site.header?.doc.appearance === 'dark' })),
        hamburger ? standIn : reserveNav(site, bag),
        barUtility,
        ctaNode,
        hamburger ? null : standIn,
      ]),
    ],
  )
}

function leadingOverHero(doc: PageDoc, overHero: boolean): boolean {
  if (!overHero) return false
  const type = doc.blocks[0]?.type
  return type === 'Hero' || type === 'VideoHero'
}

function faviconTags(site: SiteRenderContext): string {
  const id = site.brand?.logoMediaId
  if (!id || !site.media[id]) return ''
  return `<link rel="icon" href="/favicon.png" type="image/png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  `
}

/** The brand logo as an absolute URL for structured data. None without a site origin, the same as the page `url`. */
function brandLogoUrl(site: SiteRenderContext, bag: Collector): string | null {
  const origin = site.origin?.trim()
  const id = site.brand?.logoMediaId
  if (!origin || !id) return null
  const entry = site.media[id]
  if (!entry || entry.kind === 'video' || entry.kind === 'document' || entry.kind === 'font') return null
  bag.media.add(id)
  return publicUrl(origin, logoSrcPath(id, entry))
}

function organizationJsonLd(site: SiteRenderContext, bag: Collector): string {
  const name = (site.name ?? '').trim()
  const origin = site.origin?.trim() || null
  const url = origin ? publicUrl(origin, '/') : ''
  const logo = brandLogoUrl(site, bag) ?? ''
  if (!name && !url && !logo) return ''
  const data: Record<string, string> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
  }
  if (name) data.name = name
  if (url) data.url = url
  if (logo) data.logo = logo
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `<script type="application/ld+json">${json}</script>`
}

function renderShell(doc: PageDoc, site: SiteRenderContext, bag: Collector): VNode {
  const banner = site.banner
  if (banner) {
    bag.siteParts.add(banner.id)
  }
  const showBanner = banner && banner.doc.enabled && banner.doc.message
  const header = site.header
  if (header) bag.siteParts.add(header.id)
  const footer = site.footer
  if (footer) bag.siteParts.add(footer.id)

  const bannerLink = showBanner && banner.doc.link ? resolveLink(banner.doc.link.target, banner.doc.link.label, site, bag) : null
  const headerCta = header?.doc.cta ? resolveLink(header.doc.cta.target, header.doc.cta.label, site, bag) : null
  const overHero = !!header?.doc.overHero
  if (overHero) bag.needsHeaderJs = true
  const seeThrough = leadingOverHero(doc, overHero)
  const reserveForFirst = seeThrough && doc.blocks[0] && !heroCarouselActive(doc.blocks[0]) ? reserveBar(site, bag) : null
  let firstHero = true
  const menuKey = site.header?.doc.menuKey ?? 'main'
  // Two copies, one hidden by UTILITY_CSS: the drawer below 1024, the bar from 1024 up.
  const barUtility = menuStyleOf(site) === 'hamburger' && site.menus[menuKey] ? utilityLink(site, bag, 'bar') : null
  const mobileNav = renderMobileNav(site, bag)

  const headerNode = withPartGlass('SiteHeader', site, bag, h('header', { class: headerClass(menuStyleOf(site), site.header?.doc.appearance, overHero, seeThrough) }, [
    h('div', { class: 'site-header-inner' }, [
      h('a', { class: 'site-title', href: '/' }, logoOrName(site, bag, { dark: site.header?.doc.appearance === 'dark' })),
      renderNav(site, bag),
      ...(barUtility ? [barUtility] : []),
      headerCta
        ? h('a', { class: 'cta-btn', href: headerCta.href }, header?.doc.cta?.icon === 'heart' ? [heartIcon(), h('span', headerCta.label)] : headerCta.label)
        : null,
      ...(mobileNav ? [mobileNav] : []),
    ]),
  ]))
  const mainNode = h(
    'main',
    { id: 'main' },
    doc.blocks.map((block, index) => {
      const eager = firstHero && (block.type === 'Hero' || block.type === 'VideoHero')
      if (block.type === 'Hero' || block.type === 'VideoHero') firstHero = false
      const reserve = index === 0 ? reserveForFirst : null
      const drawn = () => renderBlock(block as StoredBlock, site, bag, eager, reserve)
      const vnode = site.preview ? previewBlock(block as StoredBlock, () => drawn() ?? missingPluginNote()) : drawn()
      if (!vnode) return null
      return withSectionCss(block as StoredBlock, withTypeCss(block as StoredBlock, site, withGlass(block as StoredBlock, site, bag, vnode)))
    }),
  )
  const framed = seeThrough ? h('div', { class: 'over-frame' }, [headerNode, mainNode]) : [headerNode, mainNode]

  return h('div', [
    h('a', { class: 'skip', href: '#main' }, 'Skip to content'),
    showBanner
      ? h('div', { class: `banner banner-${banner.doc.tone}`, role: banner.doc.tone === 'urgent' ? 'alert' : 'status' }, [
          banner.doc.message,
          bannerLink ? [' ', h('a', { href: bannerLink.href }, bannerLink.label)] : null,
        ])
      : null,
    ...(Array.isArray(framed) ? framed : [framed]),
    withPartGlass('SiteFooter', site, bag, renderFooter(site, bag, footer)),
  ])
}

const SOCIAL_LABELS: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', bluesky: 'Bluesky', threads: 'Threads' }

/** Simple line icons drawn for this theme. Decorative: the link carries an aria-label. */
function socialIcon(network: string): VNode {
  const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
  const children: VNode[] =
    network === 'facebook'
      ? [h('path', { ...stroke, d: 'M14 8h2V5h-2.2C11.6 5 10.5 6.3 10.5 8.2V10H8.5v3h2v7h3v-7H16l.5-3h-3V8.6c0-.4.2-.6.5-.6z' })]
      : network === 'instagram'
        ? [h('rect', { ...stroke, x: 4, y: 4, width: 16, height: 16, rx: 4.5 }), h('circle', { ...stroke, cx: 12, cy: 12, r: 3.5 }), h('circle', { cx: 16.8, cy: 7.2, r: 1, fill: 'currentColor' })]
        : network === 'youtube'
          ? [h('rect', { ...stroke, x: 3, y: 6, width: 18, height: 12, rx: 3.5 }), h('path', { d: 'M10.5 9.5v5l4-2.5z', fill: 'currentColor' })]
          : network === 'x'
            ? [h('path', { ...stroke, d: 'M5 5l14 14M19 5L5 19' })]
            : network === 'linkedin'
              ? [h('path', { ...stroke, d: 'M6.5 10v7M6.5 6.5v.01M10.5 17v-7M10.5 13c0-2 1.4-3 3-3s3 1 3 3v4' })]
              : [h('circle', { ...stroke, cx: 12, cy: 12, r: 8 })]
  return h('svg', { class: 'ico-social', viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true', focusable: 'false' }, children)
}

function arrowIcon(): VNode {
  return h('svg', { class: 'ico-arrow', viewBox: '0 0 24 24', width: 14, height: 14, 'aria-hidden': 'true', focusable: 'false' }, [
    h('path', { d: 'M9 5l7 7-7 7', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  ])
}

/** The richer footer: brand and tagline, a contact column, a links column with social icons, and a base line. */
function renderFooterColumns(site: SiteRenderContext, bag: Collector, doc: FooterDoc): VNode {
  const links = doc.linksMenuKey ? site.menus[doc.linksMenuKey] : null
  if (links) bag.siteParts.add(links.id)
  const legal = doc.legalMenuKey ? site.menus[doc.legalMenuKey] : null
  if (legal) bag.siteParts.add(legal.id)
  const contact = doc.contact
  const hasContact = !!(contact.email || contact.phone)
  return h('footer', { class: doc.appearance === 'dark' ? 'site-footer site-footer-cols site-footer-dark' : 'site-footer site-footer-cols' }, [
    h('div', { class: 'ft-wrap' }, [
      h('div', { class: 'ft-grid' }, [
        h('div', { class: 'ft-brand' }, [
          h('a', { class: 'ft-logo', href: '/' }, logoOrName(site, bag)),
          doc.tagline ? h('p', { class: 'ft-tag' }, [doc.tagline.lead, doc.tagline.accent ? [' ', h('em', doc.tagline.accent)] : null]) : null,
          doc.text ? h('div', { class: 'ft-about prose' }, renderRichText(doc.text, bag)) : null,
        ]),
        hasContact
          ? h('div', { class: 'ft-col' }, [
              h('h3', doc.contactTitle ?? 'Get in touch'),
              h('address', [
                contact.email ? h('div', [h('a', { href: `mailto:${contact.email}` }, contact.email)]) : null,
                contact.phone ? h('div', [h('a', { href: `tel:${contact.phone.replace(/ /g, '')}` }, contact.phone)]) : null,
              ]),
            ])
          : null,
        h('div', { class: 'ft-col' }, [
          links ? h('h3', doc.linksTitle ?? 'Find out more') : null,
          links
            ? h(
                'nav',
                { class: 'ft-links', 'aria-label': doc.linksTitle ?? 'Footer' },
                links.doc.items.map((item) => h('a', { href: resolveLink(item.target, item.label, site, bag).href }, [item.label, arrowIcon()])),
              )
            : null,
          doc.social.length
            ? h(
                'div',
                { class: 'footer-social ft-social' },
                doc.social.map((x) => h('a', { href: resolvedHref(x.url, bag), rel: 'me noopener', 'aria-label': SOCIAL_LABELS[x.network] ?? x.network }, [socialIcon(x.network)])),
              )
            : null,
        ]),
      ]),
      h('div', { class: 'ft-base' }, [
        contact.address ? h('p', contact.address) : h('p'),
        h('p', [
          doc.legalText ?? null,
          doc.charityNumber ? `${doc.legalText ? ' ' : ''}Charity number ${doc.charityNumber}.` : null,
          legal ? legal.doc.items.map((item) => [' ', h('a', { href: resolveLink(item.target, item.label, site, bag).href }, item.label)]) : null,
        ]),
      ]),
    ]),
  ])
}

function renderFooter(site: SiteRenderContext, bag: Collector, footer: SiteRenderContext['footer']): VNode {
  const doc = footer?.doc
  if (doc && doc.layout === 'columns') return renderFooterColumns(site, bag, doc)
  const legal = doc?.legalMenuKey ? site.menus[doc.legalMenuKey] : null
  if (legal) bag.siteParts.add(legal.id)
  return h('footer', { class: site.footer?.doc.appearance === 'dark' ? 'site-footer site-footer-dark' : 'site-footer' }, [
    h('div', { class: 'site-footer-inner' }, [
      doc?.text ? h('div', { class: 'prose' }, renderRichText(doc.text, bag)) : null,
      doc?.contact && (doc.contact.email || doc.contact.phone || doc.contact.address)
        ? h('address', [
            doc.contact.email ? h('div', [h('a', { href: `mailto:${doc.contact.email}` }, doc.contact.email)]) : null,
            doc.contact.phone ? h('div', [h('a', { href: `tel:${doc.contact.phone.replace(/ /g, '')}` }, doc.contact.phone)]) : null,
            doc.contact.address ? h('div', doc.contact.address) : null,
          ])
        : null,
      doc?.social.length
        ? h(
            'div',
            { class: 'footer-social' },
            doc.social.map((s) => {
              return h('a', { href: resolvedHref(s.url, bag), rel: 'me noopener' }, s.network)
            }),
          )
        : null,
      legal
        ? h(
            'nav',
            { 'aria-label': 'Legal' },
            legal.doc.items.map((item) => {
              const link = resolveLink(item.target, item.label, site, bag)
              return h('a', { href: link.href }, item.label)
            }),
          )
        : null,
      doc?.charityNumber ? h('p', `Charity number ${doc.charityNumber}`) : null,
    ]),
  ])
}

function collectCustomHtml(html: string, bag: Collector) {
  const found = customHtmlSources(html)
  for (const o of found.scripts) bag.scriptSrcs.add(o)
  for (const o of found.frames) bag.frameSrcs.add(o)
  for (const o of found.images) bag.imgSrcs.add(o)
  for (const o of [...found.styles, ...found.styleHashes]) bag.styleSrcs.add(o)
  for (const hash of found.scriptHashes) bag.scriptHashes.add(hash)
}

export function buildCsp(bag: Collector, tracking: SiteSettings['tracking'], css: string = THEME_CSS): string {
  const scripts = new Set<string>(["'self'", ...bag.scriptHashes])
  const styles = new Set<string>(["'self'", styleHash(css), ...bag.styleSrcs])
  const frames = new Set<string>(bag.frameSrcs)
  const connect = new Set<string>(["'self'", ...bag.connectSrcs])
  const images = new Set<string>(["'self'", 'data:', ...bag.imgSrcs])
  const fonts = new Set<string>(bag.fontSrcs)
  if (bag.needsVirtuousEmbed) {
    for (const origin of VIRTUOUS_SCRIPT_ORIGINS) scripts.add(origin)
    for (const origin of VIRTUOUS_STYLE_ORIGINS) styles.add(origin)
    for (const origin of VIRTUOUS_CONNECT_ORIGINS) connect.add(origin)
    for (const origin of VIRTUOUS_FRAME_ORIGINS) frames.add(origin)
    for (const origin of VIRTUOUS_FONT_ORIGINS) fonts.add(origin)
  }
  for (const src of bag.scriptSrcs) {
    try {
      const u = new URL(src)
      const origin = `${u.protocol}//${u.host}`
      scripts.add(origin)
      connect.add(origin)
    } catch {
      /* ignore */
    }
  }
  if (tracking.gtm || tracking.ga4) {
    scripts.add('https://www.googletagmanager.com')
    connect.add('https://www.googletagmanager.com')
    connect.add('https://www.google-analytics.com')
  }
  if (tracking.ga4) scripts.add('https://www.google-analytics.com')
  if (tracking.plausible) {
    scripts.add('https://plausible.io')
    connect.add('https://plausible.io')
  }
  if (tracking.cookiebot) {
    scripts.add('https://consent.cookiebot.com')
    frames.add('https://consent.cookiebot.com')
  }
  // Cloudflare Web Analytics: script from static.cloudflareinsights.com; beacon to cloudflareinsights.com (manual) or 'self' /cdn-cgi/rum (auto-inject). 'self' is already in connect-src.
  if (tracking.cloudflareWebAnalytics) {
    scripts.add('https://static.cloudflareinsights.com')
    connect.add('https://cloudflareinsights.com')
  }
  for (const extra of tracking.scripts ?? []) {
    try {
      const origin = new URL(extra.src).origin
      scripts.add(origin)
      connect.add(origin)
    } catch {
      /* validated on save */
    }
  }
  const parts = [
    `default-src 'self'`,
    `script-src ${[...scripts].join(' ')}`,
    `style-src ${[...styles].join(' ')}`,
    `img-src ${[...images].join(' ')}`,
    fonts.size ? `font-src 'self' ${[...fonts].join(' ')}` : `font-src 'self'`,
    `connect-src ${[...connect].join(' ')}`,
    `frame-src ${frames.size ? [...frames].join(' ') : "'none'"}`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `object-src 'none'`,
  ]
  return parts.join('; ') + ';'
}

/** Browsers ignore frame-ancestors in a meta CSP and log a warning. Use this form for the HTTP header and for csp.map. */
export function cspWithFrameAncestors(csp: string): string {
  if (/(?:^|;)\s*frame-ancestors\b/i.test(csp)) return csp
  return csp.replace(/;?\s*$/, '') + "; frame-ancestors 'none';"
}

function trackingNeedsScript(tracking: SiteSettings['tracking']): boolean {
  return !!(tracking.ga4 || tracking.gtm || tracking.plausible || tracking.cookiebot || tracking.scripts?.length)
}

export const CONSENT_STORAGE_KEY = 'skewstone-consent'
const CONSENT_DEFAULT_TEXT = 'We would like to use analytics cookies to see how this site is used. Is that OK?'

/**
 * The public analytics.js. Google Consent Mode v2 defaults to denied before any Google tag (ADR 0011).
 * With the built-in banner, Google tags wait for Accept unless tagsBeforeConsent is on. The choice is kept in localStorage.
 */
export function renderAnalyticsJs(tracking: SiteSettings['tracking']): string | null {
  if (!trackingNeedsScript(tracking)) return null
  const google = trackingUsesGoogle(tracking)
  const extras = tracking.scripts ?? []
  const gated = extras.filter((s) => s.consent !== 'necessary')
  const needsConsent = trackingNeedsConsent(tracking)
  const consentOn = needsConsent && (tracking.consent ?? 'banner') === 'banner'
  const banner = builtInConsentBanner(tracking)
  const lines: string[] = ['(function(){', 'var w=window,d=document;w.dataLayer=w.dataLayer||[];function gtag(){w.dataLayer.push(arguments);}w.gtag=w.gtag||gtag;']
  if (consentOn) {
    lines.push(
      'var DENIED={ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",analytics_storage:"denied"};',
      'var GRANTED={ad_storage:"granted",ad_user_data:"granted",ad_personalization:"granted",analytics_storage:"granted"};',
      'gtag("consent","default",Object.assign({wait_for_update:500},DENIED));',
    )
  }
  const tags: string[] = []
  if (tracking.gtm) {
    tags.push(
      `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({"gtm.start":Date.now(),event:"gtm.js"});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!="dataLayer"?"&l="+l:"";j.async=true;j.src="https://www.googletagmanager.com/gtm.js?id="+i+dl;f.parentNode.insertBefore(j,f);})(window,document,"script","dataLayer",${JSON.stringify(tracking.gtm)});`,
    )
  } else if (tracking.ga4) {
    tags.push(
      `var g=d.createElement("script");g.async=true;g.src="https://www.googletagmanager.com/gtag/js?id="+${JSON.stringify(tracking.ga4)};d.head.appendChild(g);gtag("js",new Date());gtag("config",${JSON.stringify(tracking.ga4)});`,
    )
  }
  const addScript = (src: string) => `(function(){var x=d.createElement("script");x.async=true;x.src=${JSON.stringify(src)};d.head.appendChild(x);})();`
  if (needsConsent) {
    lines.push(`var googleLoaded=false;function loadGoogle(){if(googleLoaded)return;googleLoaded=true;${tags.join('')}}`)
    lines.push(`var tagsLoaded=false;function loadTags(){if(tagsLoaded)return;tagsLoaded=true;loadGoogle();${gated.map((extra) => addScript(extra.src)).join('')}}`)
  }
  for (const extra of extras) if (extra.consent === 'necessary') lines.push(addScript(extra.src))
  if (tracking.cookiebot) {
    lines.push(
      `var s=d.createElement("script");s.id="Cookiebot";s.src="https://consent.cookiebot.com/uc.js";s.setAttribute("data-cbid",${JSON.stringify(tracking.cookiebot)});s.async=true;d.head.appendChild(s);`,
    )
  }
  if (needsConsent && !consentOn) lines.push('loadTags();')
  else if (google && tracking.tagsBeforeConsent) lines.push('loadGoogle();')
  if (consentOn && tracking.cookiebot) {
    // Cookiebot is the banner. Its own Consent Mode update covers granted state; this loads the tags when statistics are accepted.
    lines.push('function cb(){var c=w.Cookiebot&&w.Cookiebot.consent;if(c&&c.statistics){gtag("consent","update",GRANTED);loadTags();}}w.addEventListener("CookiebotOnConsentReady",cb);w.addEventListener("CookiebotOnAccept",cb);')
  }
  if (banner) {
    lines.push(
      `var K=${JSON.stringify(CONSENT_STORAGE_KEY)},TEXT=${JSON.stringify(tracking.bannerText?.trim() || CONSENT_DEFAULT_TEXT)},box=null;`,
      'function get(){try{return localStorage.getItem(K)}catch(e){return null}}',
      'function apply(v){if(v==="granted"){gtag("consent","update",GRANTED);loadTags();}else{gtag("consent","update",DENIED);}}',
      'function hide(){if(box)box.hidden=true;}',
      'function btn(label,v){var b=d.createElement("button");b.type="button";b.textContent=label;b.setAttribute("data-consent",v);b.addEventListener("click",function(){set(v);});return b;}',
      'function show(){if(!box){box=d.createElement("div");box.className="sk-consent";box.setAttribute("role","dialog");box.setAttribute("aria-label","Cookie consent");var p=d.createElement("p");p.textContent=TEXT;var r=d.createElement("div");r.className="sk-consent-actions";r.appendChild(btn("Reject","denied"));r.appendChild(btn("Accept","granted"));box.appendChild(p);box.appendChild(r);d.body.appendChild(box);}box.hidden=false;}',
      'function set(v){try{localStorage.setItem(K,v)}catch(e){}apply(v);hide();}',
      'w.skewstoneConsent={get:get,set:set,open:show};',
      'var saved=get();if(saved==="granted"||saved==="denied")apply(saved);else show();',
      'var f=d.querySelector("footer");if(f){var l=d.createElement("button");l.type="button";l.className="sk-consent-link";l.textContent="Cookie settings";l.addEventListener("click",show);var lp=d.createElement("p");lp.className="sk-consent-footer";lp.appendChild(l);f.appendChild(lp);}',
    )
  }
  if (tracking.plausible) {
    lines.push(
      `var p=d.createElement("script");p.defer=true;p.setAttribute("data-domain",${JSON.stringify(tracking.plausible)});p.src="https://plausible.io/js/script.js";d.head.appendChild(p);`,
    )
  }
  lines.push('})();')
  return lines.join('\n') + '\n'
}

/** Styles for the built-in consent banner. Only added to a page when the banner is on, so other pages stay byte-identical. */
export const CONSENT_CSS =
  '.sk-consent{position:fixed;left:1rem;right:1rem;bottom:1rem;z-index:1000;max-width:34rem;margin:0 auto;padding:1rem 1.25rem;background:#fff;color:#111;border:1px solid #d4d4d8;border-radius:.75rem;box-shadow:0 8px 30px rgba(0,0,0,.18);font:inherit;line-height:1.5}' +
  '.sk-consent[hidden]{display:none}.sk-consent p{margin:0 0 .75rem}.sk-consent-actions{display:flex;gap:.5rem;justify-content:flex-end;flex-wrap:wrap}' +
  '.sk-consent button{font:inherit;padding:.5rem 1rem;border-radius:.5rem;border:1px solid #111;background:#fff;color:#111;cursor:pointer}.sk-consent button[data-consent=granted]{background:#111;color:#fff}' +
  '.sk-consent button:focus-visible,.sk-consent-link:focus-visible{outline:3px solid #2563eb;outline-offset:2px}' +
  '.sk-consent-footer{margin:.5rem 0 0;text-align:center}.sk-consent-link{font:inherit;font-size:.875rem;background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer}'

/** CSS for optional shell parts. Empty when every option is left at its default, so the style tag stays byte-identical. */
export function shellOptionCss(site: SiteRenderContext): string {
  let extra = ''
  const columns = site.footer?.doc.layout === 'columns'
  const overHero = !!site.header?.doc.overHero
  if (site.header?.doc.cta?.icon === 'heart') extra += HEART_CSS
  if (site.header?.doc.utility) extra += UTILITY_CSS
  if (columns) extra += FOOTER_COLUMNS_CSS
  if (overHero) extra += OVER_HERO_CSS
  const banner = site.banner
  if (banner && banner.doc.enabled && banner.doc.message && banner.doc.tone === 'accent') extra += BANNER_ACCENT_CSS
  if (menuHasTiles(site)) extra += TILE_CSS
  extra += brandChromeCss(site.brand?.tokens, { columns, overHero })
  return extra
}

function menuHasTiles(site: SiteRenderContext): boolean {
  if (menuStyleOf(site) !== 'mega') return false
  const menu = site.menus[site.header?.doc.menuKey ?? 'main']
  return !!menu?.doc.items.some((item) => item.children.some((child) => child.featured))
}


function emitPluginCss(doc: PageDoc, site: SiteRenderContext): string {
  let css = ''
  const seen = new Set<string>()
  for (const block of doc.blocks) {
    if (seen.has(block.type)) continue
    const runtime = pluginBlockRuntime(site, block.type)
    if (!runtime?.css && !runtime?.siteCss) continue
    seen.add(block.type)
    if (runtime.css) css += sanitizeCss(runtime.css, { scope: 'plugin', pluginType: block.type, mode: 'emit' })
    if (runtime.siteCss) css += sanitizeCss(runtime.siteCss, { scope: 'plugin', pluginType: block.type, mode: 'emit' })
  }
  if (Buffer.byteLength(css, 'utf8') > PLUGIN_CSS_PAGE_MAX_BYTES) throw new CssRejected(1, 1, "This page's plugin CSS is over the limit.")
  return css
}

const HEAD_SETTING = /^\{\{settings\.([a-z][a-zA-Z0-9]{0,31})\}\}$/

function headText(value: string, settings: Record<string, unknown>): string {
  const match = HEAD_SETTING.exec(value)
  if (!match) return value
  const raw = settings[match[1] ?? '']
  return typeof raw === 'string' ? raw : ''
}

/** One defer tag per plugin on the page, in manifest order. Empty when the page has no plugin scripts, so the HTML stays the same. */
function pluginScriptTags(doc: PageDoc, site: SiteRenderContext): string {
  const tags: string[] = []
  const seen = new Set<string>()
  for (const block of doc.blocks) {
    const runtime = pluginBlockRuntime(site, block.type)
    if (!runtime || seen.has(runtime.pluginId)) continue
    seen.add(runtime.pluginId)
    for (const src of runtime.scripts ?? []) tags.push(`<script src="${escapeHtml(src)}" defer></script>`)
  }
  return tags.length ? '\n  ' + tags.join('\n  ') : ''
}

function emitPluginHead(doc: PageDoc, site: SiteRenderContext): string {
  let html = ''
  const seen = new Set<string>()
  for (const block of doc.blocks) {
    const runtime = pluginBlockRuntime(site, block.type)
    if (!runtime || seen.has(runtime.pluginId)) continue
    seen.add(runtime.pluginId)
    for (const tag of runtime.head) {
      if (tag.tag === 'meta') {
        const content = escapeHtml(headText(tag.content, runtime.settings))
        if (tag.name) html += `<meta name="${escapeHtml(tag.name)}" content="${content}">\n  `
        else if (tag.property) html += `<meta property="${escapeHtml(tag.property)}" content="${content}">\n  `
      } else {
        const href = escapeHtml(headText(tag.href, runtime.settings))
        const rel = tag.rel === 'preconnect' ? 'preconnect' : 'alternate'
        html += `<link rel="${rel}" href="${href}">\n  `
      }
    }
  }
  return html
}

export async function renderPageHtml(input: {
  doc: PageDoc
  pageId: string
  versionId: string
  path: string
  site: SiteRenderContext
  /** Clock for a server-rendered countdown. Defaults to the real time. Goldens pass a fixed instant. */
  now?: Date
}): Promise<RenderedPage> {
  const bag = newCollector(input.site, input.now ?? new Date())
  bag.pagePath = input.path
  const { doc, site } = input
  const carouselCss = doc.blocks.some((block) => heroCarouselActive(block as StoredBlock)) ? HERO_CAROUSEL_CSS : ''
  const videoHeroCss = doc.blocks.some((block) => videoHeroPlays(block as StoredBlock)) ? HERO_VIDEO_CSS : ''
  const thermometerCss = doc.blocks.some((block) => block.type === 'MatchThermometer') ? THERMOMETER_CSS : ''
  const pickerCss = doc.blocks.some((block) => block.type === 'ImpactTiers' && block.props.layout === 'picker') ? PICKER_CSS : ''
  const donateCss = doc.blocks.some((block) => block.type === 'DonationEmbed') ? DONATE_PREVIEW_CSS : ''
  const rhythmCss = doc.blocks.some((block) => block.props.background === 'card' || block.props.background === 'warm') ? RHYTHM_CSS : ''
  const pluginCss = emitPluginCss(doc, site) + emitComponentCss(doc, site)
  const heroSizeCss = doc.blocks.some((block) => block.type === 'Hero' && heroSizeClass(block.props as Record<string, unknown>)) ? HERO_SIZE_CSS : ''
  const app = createSSRApp(
    defineComponent({
      name: 'PublishedPage',
      setup: () => () => renderShell(doc, site, bag),
    }),
  )
  const body = await renderToString(app)
  // Built after the body so the photos actually drawn decide the focal-point rules.
  const css = (site.themeCss ?? THEME_CSS) + shellOptionCss(site) + carouselCss + videoHeroCss + thermometerCss + pickerCss + donateCss + rhythmCss + emitThemeCss(site.brand) + (bag.needsGlassJs ? GLASS_STEP_ASIDE_CSS : '') + heroSizeCss + emitSiteCss(site.brand) + pluginCss + [...bag.glassPlugins].map((type) => GLASS_PLUGIN_STEP_ASIDE_CSS[type] ?? '').join('') + doc.blocks.map((block) => emitSectionCss(block as StoredBlock, site)).join('') + focalCss(bag) + (builtInConsentBanner(site.tracking) ? CONSENT_CSS : '')
  if (css.toLowerCase().includes('</')) throw new CssRejected(1, 1, 'The generated CSS was rejected.')
  if (Buffer.byteLength(css, 'utf8') > STYLE_MAX_BYTES) throw new CssRejected(1, 1, `This page CSS is over the ${STYLE_MAX_BYTES.toLocaleString('en-GB')} byte limit.`)
  const headHtml = !site.preview && site.customCode?.headHtml?.trim() ? site.customCode.headHtml : ''
  if (headHtml) collectCustomHtml(headHtml, bag)
  const csp = buildCsp(bag, site.tracking, css)
  const pageTitle = doc.seo.title?.trim() || doc.title
  const title = applyTitlePattern(site.titlePattern, pageTitle, site.name)
  const description = doc.seo.description?.trim() || ''
  const noindex = doc.seo.noindex || !site.allowIndexing
  const canonical = doc.seo.canonical || (site.origin ? publicUrl(site.origin, input.path) : '')
  const wantedImage = doc.seo.image || site.defaultSocialImage
  const imageEntry = wantedImage ? site.media[wantedImage] : undefined
  // Leave out a share image that is not in the library, and use a width that exists for narrow photos.
  const imageId = wantedImage && (imageEntry || !site.mediaComplete) ? wantedImage : null
  if (imageId) bag.media.add(imageId)
  const ogWidths = imageEntry ? widthsForMedia(imageEntry) : [1280]
  const ogW = ogWidths.includes(1280) ? 1280 : ogWidths[ogWidths.length - 1]!
  const ogImage = imageId ? publicUrl(site.origin, `/media/${imageId}-${ogW}.webp`) : ''
  const analytics = trackingNeedsScript(site.tracking)
  const preload = doc.blocks[0]?.type === 'Hero' || doc.blocks[0]?.type === 'VideoHero' ? firstHeroPreload(doc.blocks[0] as StoredBlock, site) : ''
  const jsonLd = input.path === '/' ? organizationJsonLd(site, bag) : ''
  const pluginHead = emitPluginHead(doc, site)
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
  <title>${escapeHtml(title)}</title>
  ${faviconTags(site)}${description ? `<meta name="description" content="${escapeHtml(description)}">` : ''}
  ${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
  ${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ''}
  ${ogImage ? `<meta property="og:image" content="${escapeHtml(ogImage)}">` : ''}
  <meta property="og:title" content="${escapeHtml(title)}">
  ${description ? `<meta property="og:description" content="${escapeHtml(description)}">\n  ` : ''}<meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">
  ${jsonLd ? `${jsonLd}\n  ` : ''}${pluginHead}<style>${css}</style>
  ${headHtml ? headHtml + '\n  ' : ''}${preload}
</head>
<body>
  ${body}
  ${bag.needsEmbedJs ? '<script type="module" src="/embed.js"></script>' : ''}
  ${analytics ? '<script src="/analytics.js" defer></script>' : ''}${bag.needsHeaderJs ? '\n  <script src="/header.js" defer></script>' : ''}${bag.needsHeroJs ? '\n  <script src="/hero.js" defer></script>' : ''}${bag.needsThermometerJs ? '\n  <script src="/thermometer.js" defer></script>' : ''}${bag.needsGlassJs ? '\n  <script type="module" src="/glass.js"></script>' : ''}${pluginScriptTags(doc, site)}
</body>
</html>
`
  return {
    html,
    csp,
    cacheTags: [`page-${input.pageId}`, 'shell'],
    deps: {
      pageId: input.pageId,
      versionId: input.versionId,
      path: input.path,
      bundleId: BUNDLE_ID,
      siteParts: [...bag.siteParts],
      media: [...bag.media],
      links: [...bag.links],
      linkedPageIds: [...bag.linkedPageIds],
    },
  }
}

function firstHeroPreload(block: StoredBlock, site: SiteRenderContext): string {
  const props = block.props as { image?: ImageRef; poster?: ImageRef; mode?: unknown }
  let image = props.image ?? props.poster
  if (block.type === 'Hero' && props.mode === 'video') image = props.poster ?? props.image
  if (heroCarouselActive(block)) {
    const first = heroSlides(block.props)[0]
    image = (first?.image as ImageRef | undefined) ?? props.poster ?? props.image
  }
  if (!image) return ''
  const entry = site.media[image.media]
  if (!entry && (site.mediaComplete || site.preview)) return ''
  const ratio = '16:9'
  const useCrop = entry?.cropRatios.includes(ratio)
  const base = useCrop ? `${image.media}-${ratioKey(ratio)}` : image.media
  const widths = widthsForMedia(entry, useCrop ? ratio : null)
  const w = widths.includes(1280) ? 1280 : widths[widths.length - 1] ?? 1280
  const small = widths.includes(640) ? 640 : widths[0] ?? w
  return `<link rel="preload" as="image" href="/media/${base}-${small}.avif" type="image/avif" media="(max-width: 640px)">
  <link rel="preload" as="image" href="/media/${base}-${w}.avif" type="image/avif" media="(min-width: 641px)">`
}

/** Public origin for sitemaps, robots and canonical URLs. Falls back to PUBLIC_HOST when the site has no primary domain yet. */
export function siteOrigin(primaryDomain: string | null | undefined, publicHost = process.env.PUBLIC_HOST): string | null {
  const domain = primaryDomain?.trim()
  if (domain) return `https://${domain}`
  const host = publicHost?.trim()
  if (host && host !== '_') return `https://${host}`
  return null
}

/** Load the site shell, live pages, media and embeds needed to render a release. */
export function loadSiteRenderContext(ctx: ServiceCtx, manifest: ReleaseManifest, previous?: ReleaseManifest | null): SiteRenderContext {
  const siteRow = ctx.db.select().from(sites).where(eq(sites.id, ctx.siteId)).get()!
  const settings = readSettings(siteRow.settings)
  const origin = publicOriginOf(ctx)
  const pagesById: SiteRenderContext['pagesById'] = {}
  for (const [id, entry] of Object.entries(manifest.pages)) {
    const row = ctx.db.select({ title: pages.title, path: pages.path }).from(pages).where(eq(pages.id, id)).get()
    pagesById[id] = { path: entry.path, title: row?.title ?? entry.path }
  }
  const pathAliases = pathAliasesFor(ctx, manifest, previous)

  const header = loadPart<HeaderDoc>(ctx, manifest, 'header')
  const footer = loadPart<FooterDoc>(ctx, manifest, 'footer')
  const banner = loadPart<BannerDoc>(ctx, manifest, 'banner')
  const menus: SiteRenderContext['menus'] = {}
  for (const [id, versionId] of Object.entries(manifest.siteParts)) {
    const part = ctx.db.select().from(siteParts).where(eq(siteParts.id, id)).get()
    if (!part || part.kind !== 'menu') continue
    const raw = ctx.db.select({ doc: versions.doc }).from(versions).where(eq(versions.id, versionId)).get()?.doc
    const parsed = migrateSitePartDoc('menu', raw) as MenuDoc
    menus[part.key] = { id, doc: parsed }
  }

  const mediaRows = ctx.db.select().from(media).where(eq(media.siteId, ctx.siteId)).all()
  const cropRows = ctx.db.select().from(mediaCrops).where(eq(mediaCrops.siteId, ctx.siteId)).all()
  const cropsByMedia = new Map<string, string[]>()
  const cropWidthsByMedia = new Map<string, Record<string, number>>()
  // Renditions are named by ratio only, so the newest approved crop for a ratio is the one on disk ('all' first).
  const ordered = [...cropRows].sort((a, b) => (a.breakpoint === 'all' ? 1 : 0) - (b.breakpoint === 'all' ? 1 : 0) || String(a.approvedAt).localeCompare(String(b.approvedAt)))
  for (const crop of ordered) {
    const list = cropsByMedia.get(crop.mediaId) ?? []
    list.push(crop.ratio)
    cropsByMedia.set(crop.mediaId, list)
    cropWidthsByMedia.set(crop.mediaId, { ...cropWidthsByMedia.get(crop.mediaId), [crop.ratio]: crop.width })
  }
  const mediaCatalog: Record<string, MediaCatalogEntry> = {}
  for (const row of mediaRows) {
    mediaCatalog[row.id] = {
      id: row.id,
      width: row.width,
      height: row.height,
      alt: row.alt,
      decorative: row.decorative,
      status: row.status,
      kind: row.kind,
      mime: row.mime,
      cropRatios: [...new Set(cropsByMedia.get(row.id) ?? [])],
      cropWidths: cropWidthsByMedia.get(row.id) ?? {},
      focalX: row.focalX,
      focalY: row.focalY,
    }
  }

  const embedCatalog: Record<string, EmbedCatalogEntry> = {}
  for (const row of ctx.db.select().from(embeds).where(and(eq(embeds.siteId, ctx.siteId), isNull(embeds.archivedAt))).all()) {
    embedCatalog[row.id] = { id: row.id, provider: row.provider, name: row.name, config: row.config }
  }

  let brand: BrandDoc | null = null
  if (manifest.brandVersionId) {
    const raw = ctx.db.select({ doc: versions.doc }).from(versions).where(eq(versions.id, manifest.brandVersionId)).get()?.doc
    const parsed = validateBrandDoc(migrateBrandDoc(raw))
    if (parsed.ok) brand = parsed.doc
  }
  const themeCss = brand ? themeCssFromTokens(brand.tokens, brand.fonts) : undefined

  return {
    name: siteRow.name,
    origin,
    titlePattern: settings.titlePattern,
    allowIndexing: settings.seo.allowIndexing,
    robotsTxt: settings.seo.robotsTxt,
    defaultSocialImage: settings.seo.defaultSocialImage,
    tracking: settings.tracking,
    ...(settings.choices.customCode ? { customCode: { headHtml: settings.choices.headHtml ?? null } } : {}),
    header,
    footer,
    banner,
    brand,
    themeCss,
    menus,
    pagesById,
    pathAliases,
    media: mediaCatalog,
    mediaComplete: true,
    embeds: embedCatalog,
    embedPolicy: readEmbedChoices(settings.choices),
    pluginBlocks: pluginRuntimesFor(ctx.siteId),
    componentCss: manifest.componentCss ?? {},
    glass: glassRenderConfig(settings.glass?.enabled === true, manifest.componentGlass ?? {}),
  }
}

/** The kill switch (ADR 0027): SITEBUILDER_GLASS=off renders no hooks for any site at the next rebuild. */
export function glassRenderConfig(enabled: boolean, types: Record<string, ComponentGlass>): GlassRenderConfig | undefined {
  if (!enabled || process.env.SITEBUILDER_GLASS === 'off') return undefined
  return { enabled: true, types }
}

function loadPart<T>(ctx: ServiceCtx, manifest: ReleaseManifest, kind: SitePartKind): { id: string; doc: T } | null {
  const part = ctx.db.select().from(siteParts).where(eq(siteParts.siteId, ctx.siteId)).all().find((p) => p.kind === kind)
  if (!part) return null
  const versionId = manifest.siteParts[part.id]
  if (!versionId) return null
  const raw = ctx.db.select({ doc: versions.doc }).from(versions).where(eq(versions.id, versionId)).get()?.doc
  return { id: part.id, doc: migrateSitePartDoc(kind, raw) as T }
}

export function loadPageDoc(ctx: ServiceCtx, versionId: string): PageDoc {
  const row = ctx.db.select().from(versions).where(eq(versions.id, versionId)).get()
  if (!row) throw new Error(`Version ${versionId} is missing; cannot render the release.`)
  return migratePageDoc(row.doc, ctx.registry)
}

export async function renderManifestPage(ctx: ServiceCtx, manifest: ReleaseManifest, pageId: string, site?: SiteRenderContext): Promise<RenderedPage> {
  const entry = manifest.pages[pageId]
  if (!entry) throw new Error(`Page ${pageId} is not in this release.`)
  const doc = loadPageDoc(ctx, entry.versionId)
  const renderSite = site ?? loadSiteRenderContext(ctx, manifest)
  return renderPageHtml({ doc, pageId, versionId: entry.versionId, path: entry.path, site: renderSite })
}

export function sitemapXml(site: SiteRenderContext, manifest: ReleaseManifest, docs: Record<string, PageDoc>): string {
  if (!site.allowIndexing) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n`
  }
  const urls: string[] = []
  for (const [id, entry] of Object.entries(manifest.pages)) {
    const doc = docs[id]
    if (doc?.seo.noindex) continue
    const loc = escapeHtml(publicUrl(site.origin, entry.path))
    urls.push(`  <url><loc>${loc}</loc></url>`)
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
}

export function robotsTxt(site: SiteRenderContext): string {
  return renderRobotsTxt({ allowIndexing: site.allowIndexing, origin: site.origin, custom: site.robotsTxt })
}

/**
 * One nginx map include. `urlValues` (redirect targets) percent-encodes `$` to `%24`.
 * Other values (CSP, cache tags, status codes) are dropped when they contain `$`.
 * A newline or control character in a key or value drops that entry. Never throws:
 * an old bad row must not stop a publish.
 */
export function nginxMapLines(entries: { uri: string; value: string }[], options?: { urlValues?: boolean }): string {
  const urlValues = options?.urlValues === true
  const lines: string[] = []
  for (const entry of entries) {
    if (hasLineBreakOrControl(entry.uri)) {
      logDroppedMapEntry(entry.uri, 'unsafe_key')
      continue
    }
    const uri = entry.uri.replaceAll('$', '%24')
    let value = entry.value
    if (urlValues) {
      if (hasLineBreakOrControl(value)) {
        logDroppedMapEntry(entry.uri, 'unsafe_value')
        continue
      }
      value = value.replaceAll('$', '%24')
    } else if (value.includes('$') || hasLineBreakOrControl(value)) {
      logDroppedMapEntry(entry.uri, 'unsafe_value')
      continue
    }
    for (const u of uniqueUris(uri)) lines.push(`${nginxQuote(u)} ${nginxQuote(value)};`)
  }
  return lines.length ? `${lines.join('\n')}\n` : ''
}

function hasLineBreakOrControl(value: string): boolean {
  for (const ch of value) {
    const c = ch.codePointAt(0)!
    if (c < 0x20 || c === 0x7f || (c >= 0x80 && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true
  }
  return false
}

function logDroppedMapEntry(uri: string, reason: 'unsafe_key' | 'unsafe_value'): void {
  console.error(JSON.stringify({ level: 'error', msg: 'nginx_map_dropped', reason, uri }))
}

function uniqueUris(path: string): string[] {
  if (path === '/') return ['/', '/index.html']
  const clean = path.replace(/\/+$/, '')
  return [clean, `${clean}/`, `${clean}/index.html`]
}

function nginxQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export function redirectsMap(rows: { fromPath: string; toPath: string; statusCode: number }[]): { uri: string; status: string } {
  const dest = rows.map((r) => ({ uri: r.fromPath, value: r.toPath }))
  const status = rows.map((r) => ({ uri: r.fromPath, value: String(r.statusCode) }))
  return { uri: nginxMapLines(dest, { urlValues: true }), status: nginxMapLines(status) }
}


function pathAliasesFor(ctx: ServiceCtx, manifest: ReleaseManifest, previous?: ReleaseManifest | null): Map<string, string> {
  const aliases = new Map<string, string>()
  const liveByPath = new Map(Object.entries(manifest.pages).map(([id, entry]) => [entry.path, id]))
  if (previous) {
    for (const [id, prev] of Object.entries(previous.pages)) {
      if (manifest.pages[id] && prev.path !== manifest.pages[id]!.path) aliases.set(prev.path, id)
    }
  }
  for (const [from, id] of aliasesFromRedirects(
    ctx.db.select({ fromPath: redirects.fromPath, toPath: redirects.toPath }).from(redirects).where(eq(redirects.siteId, ctx.siteId)).all(),
    liveByPath,
  )) {
    if (!aliases.has(from)) aliases.set(from, id)
  }
  return aliases
}
