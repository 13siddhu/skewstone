// Liquid Glass on published sites (ADR 0027). Glass is an enhancement layer: themes keep the look, the
// renderer adds data-glass hooks only when the site toggle is on, and glass.js draws a surface behind.
import { z } from 'zod'

export type GlassKind = 'button' | 'card' | 'lens'

/**
 * Where a type's hook goes, matched on the rendered markup: an element with a class token (`cls`), or an
 * element of a tag (`tag`) whose direct parent (`parent`) or any ancestor in the section (`within`) has a class
 * token. First match wins per element;
 * nothing inside a card or a lens is hooked (no glass inside glass).
 */
export interface GlassHookRule {
  kind: GlassKind
  cls?: string
  tag?: string
  parent?: string
  within?: string
}

/**
 * The closed list of hookable types (ADR 0027 section 8; the 6 Dec 2026 addendum added the header button,
 * Numbers, the donation box, the gallery and the Testimonials plugin; the second addendum the rest of the site).
 * `SiteHeader` and `SiteFooter` are site parts, not section types.
 */
export const GLASS_HOOKS = {
  Hero: [{ kind: 'button', cls: 'btn' }],
  VideoHero: [{ kind: 'button', cls: 'btn' }],
  CallToAction: [{ kind: 'button', cls: 'btn' }],
  CardGrid: [{ kind: 'card', cls: 'card' }],
  Stats: [{ kind: 'card', cls: 'stats' }],
  DonationEmbed: [{ kind: 'card', cls: 'donate-box' }],
  Gallery: [{ kind: 'lens', tag: 'picture', parent: 'gallery' }],
  TextAndImage: [{ kind: 'lens', tag: 'picture', within: 'split' }],
  StoryBeforeAfter: [{ kind: 'lens', tag: 'picture', within: 'before-after' }],
  FAQ: [{ kind: 'card', tag: 'details', parent: 'faq' }],
  'gift-tiers/Tiers': [{ kind: 'card', tag: 'li', within: 'gift-wrap' }],
  'testimonials/Testimonials': [{ kind: 'card', tag: 'li', within: 'testimonials' }],
  SiteHeader: [
    { kind: 'button', cls: 'cta-btn' },
    { kind: 'button', cls: 'site-title' },
    { kind: 'button', tag: 'summary', parent: 'nav-hamburger' },
    { kind: 'card', cls: 'nav-panel' },
  ],
  SiteFooter: [
    { kind: 'button', cls: 'ft-logo' },
    { kind: 'button', tag: 'a', parent: 'ft-social' },
  ],
} as const satisfies Record<string, readonly GlassHookRule[]>

/** Type -> the kind its settings talk about (Settings > Sections shows "buttons", "cards" or "photos"). */
export const GLASS_TYPES = Object.fromEntries(Object.entries(GLASS_HOOKS).map(([type, rules]) => [type, rules[0]!.kind])) as {
  [K in keyof typeof GLASS_HOOKS]: (typeof GLASS_HOOKS)[K][0]['kind']
}

export type GlassType = keyof typeof GLASS_TYPES

export function isGlassType(type: string): type is GlassType {
  return Object.prototype.hasOwnProperty.call(GLASS_TYPES, type)
}

export const GLASS_TINT = /^#[0-9a-fA-F]{6}$/

/** Per section type, in Settings > Sections: off, and a tint. Missing means on, with the theme's colour. */
export const componentGlassSchema = z
  .object({
    off: z.boolean().optional(),
    tint: z.string().regex(GLASS_TINT, 'Use a colour like #1f6feb.').optional(),
  })
  .strict()

export type ComponentGlass = z.infer<typeof componentGlassSchema>

/** Normalise: drop defaults, so "on, theme colour" is stored as null and pages stay byte-identical. */
export function cleanComponentGlass(value: ComponentGlass | null | undefined): ComponentGlass | null {
  if (!value) return null
  const out: ComponentGlass = {}
  if (value.off) out.off = true
  if (value.tint) out.tint = value.tint.toLowerCase()
  return Object.keys(out).length ? out : null
}

/** What the renderer needs: the site toggle and the per-type settings, or nothing when glass is off. */
export interface GlassRenderConfig {
  enabled: boolean
  types: Record<string, ComponentGlass>
}


/**
 * The theme's step-aside rules (slot 2 in renderPageHtml, after the theme layer and before site CSS).
 * Each mirrors a theme rule from shared/theme-css.ts with :where([data-glass-ready]) added, so it has the
 * same specificity as the rule it neutralises and loses every tie to the site's, a type's or a section's CSS,
 * which all come later. No !important. Only the theme's default surface steps aside; a user rule that paints
 * the surface wins, and glass.js then yields.
 */
export const GLASS_STEP_ASIDE_CSS =
  '.btn:where([data-glass-ready]),.cta-btn:where([data-glass-ready]){background:transparent;border-color:transparent;box-shadow:none}' +
  '.btn:where([data-glass-ready]):hover,.cta-btn:where([data-glass-ready]):hover{background:transparent}' +
  '.cta-band.tone-accent a.btn:where([data-glass-ready]){background:transparent;box-shadow:none}' +
  '.card:where([data-glass-ready]),.donate-box:where([data-glass-ready]){background:transparent}' +
  '.donate-box:has(.donate-preview):where([data-glass-ready]){background:transparent}' +
  '.faq details:where([data-glass-ready]){background:transparent}'

/**
 * Plugin surfaces step aside right after the plugin CSS they mirror (same specificity, emitted next), and only
 * on pages that hook that plugin. A site rule that beats the plugin's rule also beats this one.
 */
export const GLASS_PLUGIN_STEP_ASIDE_CSS: Record<string, string> = {
  'testimonials/Testimonials': '[data-sb-plugin="testimonials/Testimonials"] .testimonials li:where([data-glass-ready]){background:transparent}',
  'gift-tiers/Tiers': '[data-sb-plugin="gift-tiers/Tiers"] .gift-wrap li:where([data-glass-ready]){background:transparent}',
}
