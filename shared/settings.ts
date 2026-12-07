// Site settings stored on the sites row. One schema so reads, writes and the GUI agree.
// See docs/04-gui.md (Settings) and ADR 0011 (named tracking integrations).
import { z } from 'zod'
import { DEFAULT_XAI_MODEL, normaliseAiSettings } from './ai-models'
import { cloneDraft } from './clone'
import { SOUL_RAW_MAX } from './soul'
import { choicesSchema } from './choices'

const id = (re: RegExp, example: string) => z.string().trim().regex(re, `Should look like ${example}.`)

export const EMBED_PROVIDER_KEYS = ['virtuous', 'youtube', 'tally', 'google_forms', 'vimeo', 'google_maps', 'calendly', 'mailchimp', 'eventbrite', 'iframe'] as const

export const trackingSchema = z
  .object({
    ga4: id(/^G-[A-Z0-9]{4,12}$/, 'G-ABC123XYZ').nullable().default(null),
    gtm: id(/^GTM-[A-Z0-9]{4,10}$/, 'GTM-ABC1234').nullable().default(null),
    plausible: id(/^[a-z0-9.-]{3,253}$/, 'example.org').nullable().default(null),
    cookiebot: id(/^[0-9a-f-]{36}$/, 'a Cookiebot domain group id (36 characters)').nullable().default(null),
    /** Allow Cloudflare Web Analytics origins in the published-page CSP. Unset means off. Does not inject the script (Cloudflare does that). */
    cloudflareWebAnalytics: z.boolean().optional(),
    /** How visitors are asked before Google tags run (ADR 0011). Unset means 'banner'. 'none' leaves Consent Mode out entirely: your call, for sites outside cookie-law areas. */
    consent: z.enum(['banner', 'none']).optional(),
    /** Load Google tags straight away with consent denied (Consent Mode "advanced": cookieless pings). Unset means off: tags wait for Accept. */
    tagsBeforeConsent: z.boolean().optional(),
    /** Your own wording for the built-in banner. Blank uses the default sentence. */
    bannerText: z.string().trim().max(300).nullable().optional(),
    /** No-nanny G5: any other tracking script by https URL. 'necessary' loads straight away; the others wait for consent like Google tags. */
    scripts: z
      .array(
        z
          .object({
            src: z.string().trim().max(500).url().refine((v) => v.startsWith('https://'), { message: 'Use an https address.' }),
            consent: z.enum(['necessary', 'analytics', 'marketing']).default('analytics'),
          })
          .strict(),
      )
      .max(10)
      .optional(),
  })
  .strict()

export type TrackingSettings = z.infer<typeof trackingSchema>

/** True when Google tags (GA4 or Tag Manager) are set, so consent matters. Plausible is cookieless and needs no banner. */
export function trackingUsesGoogle(tracking: Pick<TrackingSettings, 'ga4' | 'gtm'>): boolean {
  return !!(tracking.ga4 || tracking.gtm)
}

/** True when something on the site needs consent: Google tags, or a custom script that isn't marked necessary. */
export function trackingNeedsConsent(tracking: TrackingSettings): boolean {
  return trackingUsesGoogle(tracking) || !!tracking.scripts?.some((s) => s.consent !== 'necessary')
}

/** True when the public site shows Skewstone's own consent banner: something needs consent, consent on, and no Cookiebot (Cookiebot brings its own). */
export function builtInConsentBanner(tracking: TrackingSettings): boolean {
  return trackingNeedsConsent(tracking) && (tracking.consent ?? 'banner') === 'banner' && !tracking.cookiebot
}

/** True when both ids are set. The public script then loads Tag Manager and leaves out the separate GA4 tag. */
export function ga4SkippedBecauseGtm(tracking: { ga4?: string | null; gtm?: string | null }): boolean {
  const filled = (value: string | null | undefined) => !!value?.trim()
  return filled(tracking.ga4) && filled(tracking.gtm)
}

export const siteSettingsSchema = z
  .object({
    titlePattern: z.string().trim().max(80).default('{page} | {site}'),
    // selfApproval is ignored (removed 2 Dec 2026). Kept in the schema so old stored settings and old PATCH bodies still parse.
    workflow: z.object({ selfApproval: z.boolean().optional() }).strict().default({}),
    allowedEmbedProviders: z.array(z.enum(EMBED_PROVIDER_KEYS)).optional(),
    tracking: trackingSchema.default({ ga4: null, gtm: null, plausible: null, cookiebot: null }),
    /** Owner choices that used to be hard rules (shared/choices.ts). */
    choices: choicesSchema.default({}),
    /** Kill switch for every agent token at once (ADR 0018). Changed through /api/v1/agent/pause, not PATCH /settings. */
    agent: z
      .object({
        paused: z.boolean().default(false),
        /** Optional alert to an address you choose when an agent publishes, asks for review, is blocked or is paused (ADR 0018). Changed through /api/v1/agent/webhook. The signing secret is stored encrypted, not here. */
        webhook: z
          .object({ url: z.string().max(500).nullable().default(null), events: z.array(z.enum(['published', 'review_requested', 'blocked', 'token_paused'])).max(4).default(['published', 'blocked', 'token_paused']) })
          .strict()
          .default({ url: null, events: ['published', 'blocked', 'token_paused'] }),
      })
      .strict()
      .default({ paused: false, webhook: { url: null, events: ['published', 'blocked', 'token_paused'] } }),
    /** Read-only preview links for people with no sign-in (G12). Off until an admin turns it on; SITEBUILDER_PREVIEW_LINKS=0 overrides. */
    previewLinks: z.object({ enabled: z.boolean().default(false) }).strict().default({ enabled: false }),
    /** Liquid Glass on the published site (ADR 0027). Off until an admin turns it on; SITEBUILDER_GLASS=off overrides. */
    glass: z.object({ enabled: z.boolean().default(false) }).strict().default({ enabled: false }),
    seo: z.object({ defaultSocialImage: z.string().max(64).nullable().default(null), allowIndexing: z.boolean().default(true), robotsTxt: z.string().max(8000).nullable().default(null) }).strict().default({ defaultSocialImage: null, allowIndexing: true, robotsTxt: null }),
    ai: z
      .object({
        enabled: z.boolean().default(false),
        /** openai, xai, anthropic or custom — all talk the OpenAI-compatible chat API. */
        provider: z.enum(['openai', 'xai', 'anthropic', 'custom']).default('xai'),
        /** Override the provider's default base URL (required for custom). */
        baseUrl: z.string().trim().url().max(300).nullable().default(null),
        model: z.string().trim().min(1).max(120).default(DEFAULT_XAI_MODEL),
        /** Optional cheaper model for small jobs such as alt text. */
        smallModel: z.string().trim().min(1).max(120).nullable().default(null),
        monthlyCapPence: z.number().int().min(0).max(1_000_000).default(2000),
        sessionCapPence: z.number().int().min(0).max(1_000_000).default(200),
        requestCapPence: z.number().int().min(0).max(1_000_000).default(50),
      })
      .strict()
      .default({
        enabled: false,
        provider: 'xai',
        baseUrl: null,
        model: DEFAULT_XAI_MODEL,
        smallModel: null,
        monthlyCapPence: 2000,
        sessionCapPence: 200,
        requestCapPence: 50,
      }),
    /** Assistant personality. Null means the shipped default. Changed through PUT /settings/soul, not PATCH /settings. */
    soul: z.string().max(SOUL_RAW_MAX).nullable().default(null),
    mail: z
      .object({
        from: z.string().trim().toLowerCase().max(254).nullable().default(null),
        googleClientId: z.string().trim().max(200).nullable().default(null),
        /** Set only by the Google OAuth callback, not by PATCH. */
        googleAccount: z.string().trim().toLowerCase().max(254).nullable().default(null),
      })
      .strict()
      .default({ from: null, googleClientId: null, googleAccount: null }),
  })
  .strict()

export type SiteSettings = z.infer<typeof siteSettingsSchema>

/** What PATCH /settings accepts: any subset, one level of nesting merged. */
export const settingsPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    primaryDomain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]{3,253}$/, 'Just the domain, like example.org.').nullable().optional(),
    titlePattern: z.string().trim().max(80).optional(),
    workflow: z.object({ selfApproval: z.boolean().optional() }).strict().optional(),
    allowedEmbedProviders: z.array(z.enum(EMBED_PROVIDER_KEYS)).optional(),
    tracking: trackingSchema.partial().optional(),
    choices: choicesSchema.optional(),
    previewLinks: z.object({ enabled: z.boolean() }).strict().optional(),
    glass: z.object({ enabled: z.boolean() }).strict().optional(),
    seo: z.object({ defaultSocialImage: z.string().max(64).nullable(), allowIndexing: z.boolean(), robotsTxt: z.string().max(8000).nullable() }).partial().strict().optional(),
    ai: z
      .object({
        enabled: z.boolean(),
        provider: z.enum(['openai', 'xai', 'anthropic', 'custom']),
        baseUrl: z.string().trim().url().max(300).nullable(),
        model: z.string().trim().min(1).max(120),
        smallModel: z.string().trim().min(1).max(120).nullable(),
        monthlyCapPence: z.number().int().min(0).max(1_000_000),
        sessionCapPence: z.number().int().min(0).max(1_000_000),
        requestCapPence: z.number().int().min(0).max(1_000_000),
      })
      .partial()
      .strict()
      .optional(),
    mail: z
      .object({
        from: z
          .string()
          .trim()
          .toLowerCase()
          .max(254)
          .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Use a full email address, like noreply@example.org.')
          .nullable(),
        googleClientId: z.string().trim().max(200).nullable(),
      })
      .partial()
      .strict()
      .optional(),
  })
  .strict()

export type SettingsPatch = z.infer<typeof settingsPatchSchema>

/** Read stored settings leniently: unknown or broken values fall back to defaults rather than failing. */
export function readSettings(raw: unknown): SiteSettings {
  const parsed = siteSettingsSchema.safeParse(raw ?? {})
  if (parsed.success) return normaliseSettings(parsed.data)
  const base = siteSettingsSchema.parse({})
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const one = siteSettingsSchema.shape[key as keyof SiteSettings]?.safeParse(value)
      if (one?.success) (base as Record<string, unknown>)[key] = one.data
    }
  }
  return normaliseSettings(base)
}

export function mergeSettings(current: SiteSettings, patch: Omit<SettingsPatch, 'name' | 'primaryDomain'>): SiteSettings {
  const next: Record<string, unknown> = cloneDraft(current)
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const cur = next[key]
    next[key] = value && typeof value === 'object' && !Array.isArray(value) && cur && typeof cur === 'object' ? { ...cur, ...value } : value
  }
  return normaliseSettings(siteSettingsSchema.parse(next))
}

function normaliseSettings(settings: SiteSettings): SiteSettings {
  // Drop the retired self-approval flag so it is not written back to old databases.
  return { ...settings, workflow: {}, ai: normaliseAiSettings(settings.ai) }
}
