// Owner choices that used to be hard rules (no-nanny, 7 Dec 2026). Sensible defaults; the admin decides.
// See docs/04-gui.md (Settings › Choices).
import { z } from 'zod'
import { embedChoicesSchema } from './choices-embeds'
import { mediaChoicesSchema } from './choices-media'
import { pluginChoicesSchema } from './choices-plugins'

export const CHECK_LEVELS = ['block', 'warn', 'off'] as const
export type CheckLevel = (typeof CHECK_LEVELS)[number]

/** Publish checks (G1, G2). 'block' stops a publish unless someone publishes anyway with a reason; 'warn' shows it; 'off' hides it. */
export const checkLevelsSchema = z
  .object({
    altText: z.enum(CHECK_LEVELS),
    emptyHeadings: z.enum(CHECK_LEVELS),
    headingOrder: z.enum(CHECK_LEVELS),
    placeholders: z.enum(CHECK_LEVELS),
    /** Page-type rules (allowed and required sections). 'warn' lets any section go on any page. */
    pageTypeRules: z.enum(['block', 'warn']),
  })
  .partial()
  .strict()

export type CheckLevels = Required<z.infer<typeof checkLevelsSchema>>

export const DEFAULT_CHECK_LEVELS: CheckLevels = {
  altText: 'block',
  emptyHeadings: 'block',
  headingOrder: 'warn',
  placeholders: 'block',
  pageTypeRules: 'block',
}

export const CUSTOM_HTML_MAX = 20_000

export const choicesSchema = z
  .object({
    checks: checkLevelsSchema,
    /** G3: the Custom HTML section and the head snippet. Off until an admin turns it on. */
    customCode: z.boolean(),
    /** G3: HTML added to the <head> of every published page when customCode is on. */
    headHtml: z.string().max(CUSTOM_HTML_MAX).nullable(),
    /** G11: upload limits (shared/choices-media.ts); defaults applied when the limit is read. */
    ...mediaChoicesSchema.shape,
    /** G9: plugin install choices (shared/choices-plugins.ts). */
    plugins: pluginChoicesSchema,
    /** G4: generic iframe hosts (shared/choices-embeds.ts). Defaults applied when the policy is read. */
    ...embedChoicesSchema.shape,
  })
  .partial()
  .strict()

export type Choices = z.infer<typeof choicesSchema>

export function checkLevels(choices: Choices | undefined): CheckLevels {
  return { ...DEFAULT_CHECK_LEVELS, ...(choices?.checks ?? {}) }
}
