// Site setup helpers (one site per install, ADR 0007), embeds and site parts.
import { and, eq, isNull } from 'drizzle-orm'
import { readEmbedChoices } from '../../shared/choices-embeds'
import { resolveEmbed } from '../../shared/embeds'
import { newId } from '../../shared/ids'
import { can } from '../../shared/roles'
import { EMBED_PROVIDER_KEYS, readSettings } from '../../shared/settings'
import { embeds, siteParts, sites } from '../db/schema'
import { audit } from './audit'
import { iso, type ActingAs, type ServiceCtx } from './context'
import { AppError, forbidden, notFound } from './errors'

export function createSite(ctx: Omit<ServiceCtx, 'siteId'>, input: { name: string; primaryDomain?: string; settings?: Record<string, unknown>; id?: string }): string {
  // One site per database file (ADR 0021): a second site gets its own file, never a second row here.
  const existing = ctx.db.select({ id: sites.id }).from(sites).get()
  if (existing) throw new Error('This database already has a site. Each site has its own database file.')
  const id = input.id ?? newId('site', ctx.now().getTime())
  ctx.db.insert(sites).values({ id, name: input.name, primaryDomain: input.primaryDomain ?? null, settings: input.settings ?? {}, createdAt: ctx.now().toISOString() }).run()
  return id
}

export function listEmbeds(ctx: ServiceCtx) {
  return ctx.db.select().from(embeds).where(and(eq(embeds.siteId, ctx.siteId), isNull(embeds.archivedAt))).all()
}

function siteEmbedSettings(ctx: ServiceCtx) {
  const raw = ctx.db.select({ s: sites.settings }).from(sites).where(eq(sites.id, ctx.siteId)).get()?.s
  return readSettings(raw)
}

/** What the Forms screen needs without opening the rest of Settings. */
export function embedScreen(ctx: ServiceCtx) {
  const settings = siteEmbedSettings(ctx)
  const policy = readEmbedChoices(settings.choices)
  const allowed = settings.allowedEmbedProviders
  return {
    items: listEmbeds(ctx),
    allowedProviders: allowed ? EMBED_PROVIDER_KEYS.filter((key) => allowed.includes(key)) : [...EMBED_PROVIDER_KEYS],
    embedHosts: policy.embedHosts,
    embedAnyHost: policy.embedAnyHost,
  }
}

export function createEmbed(ctx: ServiceCtx, actor: ActingAs, input: { provider: string; name: string; config: Record<string, string> }) {
  if (!can(actor, 'embed.manage')) throw forbidden()
  const name = input.name.trim()
  if (!name || name.length > 100) throw new AppError('validation_failed', 'Add a name.', [{ path: 'name', message: 'Add a name.' }])
  const settings = siteEmbedSettings(ctx)
  const resolved = resolveEmbed(input.provider, input.config, readEmbedChoices(settings.choices))
  if (!resolved.ok) throw new AppError('validation_failed', resolved.error, [{ path: resolved.path, message: resolved.error }])
  const allowed = settings.allowedEmbedProviders
  if (allowed && !allowed.includes(input.provider as (typeof EMBED_PROVIDER_KEYS)[number])) {
    throw forbidden('An admin needs to allow this provider in Settings > Security first.')
  }
  const id = newId('embed', ctx.now().getTime())
  ctx.db.insert(embeds).values({ id, siteId: ctx.siteId, provider: input.provider, name, config: resolved.view.config, createdBy: actor.id, createdAt: iso(ctx) }).run()
  audit(ctx, actor, 'embed.created', { type: 'embed', id }, { provider: input.provider })
  return { id }
}

export function archiveEmbed(ctx: ServiceCtx, actor: ActingAs, id: string) {
  if (!can(actor, 'embed.manage')) throw forbidden()
  const row = ctx.db.select().from(embeds).where(and(eq(embeds.id, id), eq(embeds.siteId, ctx.siteId), isNull(embeds.archivedAt))).get()
  if (!row) throw notFound('Embed')
  ctx.db.update(embeds).set({ archivedAt: iso(ctx) }).where(eq(embeds.id, id)).run()
  audit(ctx, actor, 'embed.archived', { type: 'embed', id }, { provider: row.provider })
  return { ok: true }
}

