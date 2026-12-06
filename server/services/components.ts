// Per-type site settings (Spencer, 3 Dec 2026): for every section type, core or plugin, the site keeps CSS scoped to
// all sections of that type and default props used when a section of that type is newly placed. Existing sections
// keep their props. Saving CSS re-renders the live site; each release pins the CSS it was drawn with.
import { and, eq } from 'drizzle-orm'
import { can } from '../../shared/roles'
import { componentCss, isComponentType } from '../../shared/css/component'
import { COMPONENT_CSS_MAX_BYTES, CssRejected, cssIssueMessage } from '../../shared/css/sanitize'
import { zodIssues } from '../../shared/issues'
import { cleanComponentGlass, componentGlassSchema, GLASS_TYPES, isGlassType, type ComponentGlass, type GlassKind } from '../../shared/glass'
import { componentSettings, type ReleaseManifest } from '../db/schema'
import { inTx, iso, type ActingAs, type ServiceCtx } from './context'
import { audit } from './audit'
import { AppError, forbidden, notFound } from './errors'
import { enqueueJob } from './jobs'

export interface ComponentItem {
  type: string
  label: string
  category: string
  /** Plugin id for a plugin type; missing for core types. */
  plugin?: string
  css: string
  defaults: Record<string, unknown>
  /** The type's own sample props: what a new section starts with before the site's defaults. */
  sample: Record<string, unknown>
  /** Liquid Glass (ADR 0027): set for the hookable types only. `glass` is null when on with the theme's colour. */
  glassKind?: GlassKind
  glass?: ComponentGlass | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function rows(ctx: ServiceCtx) {
  return ctx.db.select().from(componentSettings).where(eq(componentSettings.siteId, ctx.siteId)).all()
}

/** Every registered section type with the site's CSS and defaults. Editor and up, like plugin CSS and page types. */
export function listComponents(ctx: ServiceCtx, actor: ActingAs): ComponentItem[] {
  if (!can(actor, 'template.edit')) throw forbidden()
  const saved = new Map(rows(ctx).map((row) => [row.type, row]))
  return ctx.registry
    .list()
    .map((def) => {
      const row = saved.get(def.type)
      const item: ComponentItem = { type: def.type, label: def.label, category: def.category, css: row?.css ?? '', defaults: isRecord(row?.defaults) ? row.defaults : {}, sample: def.sample as Record<string, unknown> }
      if (def.plugin) item.plugin = def.plugin.id
      if (isGlassType(def.type)) {
        item.glassKind = GLASS_TYPES[def.type]
        item.glass = cleanComponentGlass(row?.glass)
      }
      return item
    })
    .sort((a, b) => Number(!!a.plugin) - Number(!!b.plugin) || a.category.localeCompare(b.category) || a.label.localeCompare(b.label))
}

/** Check a type's CSS; returns the trimmed text or throws validation_failed with the line and column. */
export function checkComponentCss(type: string, css: string): string {
  const text = css.trim()
  if (!text) return ''
  try {
    if (Buffer.byteLength(text, 'utf8') > COMPONENT_CSS_MAX_BYTES) throw new CssRejected(1, 1, `CSS for one section type is limited to ${COMPONENT_CSS_MAX_BYTES.toLocaleString('en-GB')} bytes.`)
    componentCss(type, text, 'emit')
  } catch (error) {
    if (error instanceof CssRejected) {
      const message = cssIssueMessage(error)
      throw new AppError('validation_failed', message, [{ path: 'css', message }])
    }
    throw error
  }
  return text
}

/** Defaults must name the type's own props and, laid over its sample, pass its schema. Returns the parsed subset. */
export function checkComponentDefaults(ctx: ServiceCtx, type: string, defaults: Record<string, unknown>): Record<string, unknown> {
  const def = ctx.registry.get(type)
  if (!def) throw notFound('That section type')
  const shape = def.props.shape as Record<string, unknown>
  const unknown = Object.keys(defaults).filter((key) => !(key in shape))
  if (unknown.length) throw new AppError('validation_failed', `${def.label} has no ${unknown.join(', ')} field.`, unknown.map((key) => ({ path: `defaults.${key}`, message: 'Not a field of this section.' })))
  const parsed = def.props.safeParse({ ...(def.sample as Record<string, unknown>), ...defaults })
  if (!parsed.success) {
    const issues = zodIssues(parsed.error, 'defaults')
    throw new AppError('validation_failed', issues[0]?.message ?? 'These defaults do not fit this section.', issues)
  }
  const data = parsed.data as Record<string, unknown>
  return Object.fromEntries(Object.keys(defaults).filter((key) => data[key] !== undefined).map((key) => [key, data[key]]))
}

/** Save a type's CSS and/or defaults. CSS changes re-render the live site; defaults only affect new sections. */
export function saveComponentSettings(ctx: ServiceCtx, actor: ActingAs, type: string, input: { css?: string; defaults?: Record<string, unknown>; glass?: ComponentGlass | null }) {
  if (!can(actor, 'template.edit')) throw forbidden()
  if (!isComponentType(type) || !ctx.registry.has(type)) throw notFound('That section type')
  const where = and(eq(componentSettings.siteId, ctx.siteId), eq(componentSettings.type, type))
  const existing = ctx.db.select().from(componentSettings).where(where).get()
  const css = input.css === undefined ? (existing?.css ?? '') : checkComponentCss(type, input.css)
  const defaults = input.defaults === undefined ? (isRecord(existing?.defaults) ? existing.defaults : {}) : checkComponentDefaults(ctx, type, input.defaults)
  const before = cleanComponentGlass(existing?.glass)
  const glass = input.glass === undefined ? before : checkComponentGlass(type, input.glass)
  const glassChanged = JSON.stringify(before) !== JSON.stringify(glass)
  // Turning glass on, off or retinting it is an admin's call (Spencer, 6 Dec 2026), like the site toggle.
  if (glassChanged && !can(actor, 'glass.manage')) throw forbidden('Only an admin can change Liquid Glass.')
  const cssChanged = (existing?.css ?? '') !== css
  inTx(ctx, () => {
    if (existing) ctx.db.update(componentSettings).set({ css: css || null, defaults, glass, updatedAt: iso(ctx), updatedBy: actor.id }).where(where).run()
    else ctx.db.insert(componentSettings).values({ siteId: ctx.siteId, type, css: css || null, defaults, glass, updatedAt: iso(ctx), updatedBy: actor.id }).run()
    audit(ctx, actor, 'component.saved', { type: 'component', id: type }, { cssBytes: Buffer.byteLength(css, 'utf8'), defaults: Object.keys(defaults), ...(glassChanged ? { glass } : {}) })
  })
  const rebuilding = cssChanged || glassChanged ? queueComponentRebuild(ctx, actor) : false
  const out: { type: string; css: string; defaults: Record<string, unknown>; rebuilding: boolean; glass?: ComponentGlass | null } = { type, css, defaults, rebuilding }
  if (isGlassType(type)) out.glass = glass
  return out
}

/** Glass settings for a type: only the hookable ones, checked and normalised (defaults dropped). */
export function checkComponentGlass(type: string, value: unknown): ComponentGlass | null {
  if (value === null) return null
  if (!isGlassType(type)) throw new AppError('validation_failed', 'Liquid Glass is not available for this section type.', [{ path: 'glass', message: 'Not available for this section type.' }])
  const parsed = componentGlassSchema.safeParse(value)
  if (!parsed.success) {
    const issues = zodIssues(parsed.error, 'glass')
    throw new AppError('validation_failed', issues[0]?.message ?? 'These glass settings are not valid.', issues)
  }
  return cleanComponentGlass(parsed.data)
}

/** type -> glass settings, set ones only. What a release pins and renders with. */
export function readComponentGlass(ctx: ServiceCtx): Record<string, ComponentGlass> {
  const out: Record<string, ComponentGlass> = {}
  for (const row of rows(ctx).sort((a, b) => a.type.localeCompare(b.type))) {
    const glass = isGlassType(row.type) ? cleanComponentGlass(row.glass) : null
    if (glass) out[row.type] = glass
  }
  return out
}

/** One queued re-render is enough: the job reads the latest CSS when it runs. */
function queueComponentRebuild(ctx: ServiceCtx, actor: ActingAs): boolean {
  enqueueJob(ctx, 'publish', { rebuild: 'components' }, { createdBy: actor.id })
  return true
}

/** type -> CSS, non-empty only. What a release pins and a preview draws with. */
export function readComponentCss(ctx: ServiceCtx): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of rows(ctx).sort((a, b) => a.type.localeCompare(b.type))) if (row.css) out[row.type] = row.css
  return out
}

/** type -> defaults, non-empty only. Sent with the block catalog so the editor fills new sections. */
export function readComponentDefaults(ctx: ServiceCtx): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const row of rows(ctx)) if (isRecord(row.defaults) && Object.keys(row.defaults).length) out[row.type] = row.defaults
  return out
}

/** Props for a newly placed section: the site's defaults for the type, then whatever the caller gave. */
export function withComponentDefaults(ctx: ServiceCtx, type: string, props: Record<string, unknown> | undefined): Record<string, unknown> {
  const row = ctx.db.select({ defaults: componentSettings.defaults }).from(componentSettings).where(and(eq(componentSettings.siteId, ctx.siteId), eq(componentSettings.type, type))).get()
  const defaults = isRecord(row?.defaults) ? row.defaults : {}
  return { ...structuredClone(defaults), ...(props ?? {}) }
}

/** Pin the CSS on a release. True when it differs from the previous pin (a missing pin counts as unchanged). */
export function stampComponentCss(ctx: ServiceCtx, manifest: ReleaseManifest): boolean {
  const next = readComponentCss(ctx)
  const prev = manifest.componentCss
  manifest.componentCss = next
  const cssChanged = prev !== undefined && JSON.stringify(prev) !== JSON.stringify(next)
  // Glass per type (ADR 0027): pinned only once set, so releases of sites that never use it are unchanged.
  const glass = readComponentGlass(ctx)
  const prevGlass = manifest.componentGlass ?? {}
  if (Object.keys(glass).length) manifest.componentGlass = glass
  else delete manifest.componentGlass
  return cssChanged || JSON.stringify(prevGlass) !== JSON.stringify(glass)
}

/** Put the CSS back to a release's pin (the pin lists every type that had CSS). Defaults are left alone. In a transaction. */
/** Put the per-type glass back to a release's pin (missing pin: none set). In a transaction. */
export function restoreComponentGlass(ctx: ServiceCtx, actor: ActingAs, pin: Record<string, ComponentGlass>): void {
  const saved = new Map(rows(ctx).map((row) => [row.type, row]))
  for (const [type, row] of saved) {
    const want = isGlassType(type) ? cleanComponentGlass(pin[type]) : null
    if (JSON.stringify(cleanComponentGlass(row.glass)) === JSON.stringify(want)) continue
    ctx.db.update(componentSettings).set({ glass: want, updatedAt: iso(ctx), updatedBy: actor.id }).where(and(eq(componentSettings.siteId, ctx.siteId), eq(componentSettings.type, type))).run()
  }
  for (const [type, glass] of Object.entries(pin)) {
    if (saved.has(type) || !isGlassType(type)) continue
    ctx.db.insert(componentSettings).values({ siteId: ctx.siteId, type, css: null, defaults: {}, glass: cleanComponentGlass(glass), updatedAt: iso(ctx), updatedBy: actor.id }).run()
  }
}

export function restoreComponentCss(ctx: ServiceCtx, actor: ActingAs, pin: Record<string, string>): void {
  const saved = new Map(rows(ctx).map((row) => [row.type, row]))
  for (const [type, row] of saved) {
    const want = pin[type] ?? null
    if ((row.css || null) === want) continue
    ctx.db.update(componentSettings).set({ css: want, updatedAt: iso(ctx), updatedBy: actor.id }).where(and(eq(componentSettings.siteId, ctx.siteId), eq(componentSettings.type, type))).run()
  }
  for (const [type, css] of Object.entries(pin)) {
    if (saved.has(type)) continue
    ctx.db.insert(componentSettings).values({ siteId: ctx.siteId, type, css, defaults: {}, updatedAt: iso(ctx), updatedBy: actor.id }).run()
  }
}
