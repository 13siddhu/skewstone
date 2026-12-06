// Liquid Glass on published sites (ADR 0027). Glass is an enhancement layer: themes keep the look, the
// renderer adds data-glass hooks only when the site toggle is on, and glass.js draws a surface behind.
import { z } from 'zod'

export type GlassKind = 'button' | 'card'

/** The closed list of hookable section types (ADR 0027, section 8). A new one needs an ADR addendum. */
export const GLASS_TYPES = {
  Hero: 'button',
  VideoHero: 'button',
  CallToAction: 'button',
  CardGrid: 'card',
} as const satisfies Record<string, GlassKind>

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

/** The element in a section type's markup that carries the hook, by class token. */
export const GLASS_HOOK_CLASS: Record<GlassKind, string> = { button: 'btn', card: 'card' }

/**
 * The theme's step-aside rules (slot 2 in renderPageHtml, after the theme layer and before site CSS).
 * Each mirrors a theme rule from shared/theme-css.ts with :where([data-glass-ready]) added, so it has the
 * same specificity as the rule it neutralises and loses every tie to the site's, a type's or a section's CSS,
 * which all come later. No !important. Only the theme's default surface steps aside; a user rule that paints
 * the surface wins, and glass.js then yields.
 */
export const GLASS_STEP_ASIDE_CSS =
  '.btn:where([data-glass-ready]){background:transparent;border-color:transparent;box-shadow:none}' +
  '.btn:where([data-glass-ready]):hover{background:transparent}' +
  '.cta-band.tone-accent a.btn:where([data-glass-ready]){background:transparent;box-shadow:none}' +
  '.card:where([data-glass-ready]){background:transparent;border-color:transparent;box-shadow:none}'
