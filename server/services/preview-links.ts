// Preview links (G12, design approved by Spencer 3 Dec 2026; docs/15-security.md#preview-links).
// A builder user makes a read-only link that shows pinned draft versions to someone with no sign-in.
// - Only people make links (no agent tokens, no assistant). Pages: whoever can edit the page. Agent changes: admins.
// - The secret is 32 random bytes, shown once; only its SHA-256 is stored.
// - The draft versions are pinned (the draft head is sealed), so later edits never leak through an old link.
// - Every view re-checks: feature on, not revoked or expired, creator still active with the same right, and the
//   subject still a draft (published, discarded or undone ends the link).
import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { newId } from '../../shared/ids'
import { can } from '../../shared/roles'
import { readSettings } from '../../shared/settings'
import { pages, previewLinks, siteParts, sites, users, versions, type PreviewLinkPin, type PreviewLinkSubject } from '../db/schema'
import { audit } from './audit'
import { inTx, iso, type ActingAs, type ServiceCtx } from './context'
import { AppError, forbidden, notFound } from './errors'
import { changeTargets, refreshChange, requireChange } from './agent/changes'
import { requirePage } from './pages'
import { requireSitePart } from './site-parts'
import { actorFor } from './multisite/principal'

export const PREVIEW_LINK_DEFAULT_DAYS = 7
export const PREVIEW_LINK_MAX_DAYS = 30
export const PREVIEW_LINK_LABEL_MAX = 80
const DAY_MS = 86_400_000

export type PreviewLinkRow = typeof previewLinks.$inferSelect

/** The env kill switch wins over the site setting. */
export function previewLinksEnabled(ctx: ServiceCtx): boolean {
  if (process.env.SITEBUILDER_PREVIEW_LINKS === '0') return false
  const site = ctx.db.select({ settings: sites.settings }).from(sites).where(eq(sites.id, ctx.siteId)).get()
  return readSettings(site?.settings).previewLinks.enabled
}

/** For the builder: is the feature on, switched off on the server, and is the preview address set? */
export function previewLinksStatus(ctx: ServiceCtx): { enabled: boolean; serverOff: boolean; configured: boolean } {
  return { enabled: previewLinksEnabled(ctx), serverOff: process.env.SITEBUILDER_PREVIEW_LINKS === '0', configured: !!previewOrigin() }
}

/** Where links point, e.g. https://preview.example.org. A separate host from the builder (design D1). */
export function previewOrigin(): string | null {
  const raw = (process.env.SITEBUILDER_PREVIEW_ORIGIN ?? '').trim().replace(/\/+$/, '')
  if (!raw) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch {
    return null
  }
}

export function hashPreviewSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/** Only people make links (design D3). */
function requirePerson(actor: ActingAs) {
  if (actor.agent) throw forbidden('A token cannot make or manage preview links. Ask the person to share it from the builder.')
  if (actor.aiSessionId) throw forbidden('The assistant cannot make or manage preview links.')
}

function canShareSubject(actor: Pick<ActingAs, 'role' | 'isOperator'>, type: PreviewLinkSubject): boolean {
  // Agent change previews stay admin-only (design D5); a page draft goes to whoever can edit the page.
  return type === 'change' ? can(actor, 'settings.manage') : can(actor, 'preview.share')
}

/** Seal the draft head so later autosaves start a new version and the pinned one never changes. */
function pinVersion(ctx: ServiceCtx, versionId: string) {
  ctx.db.update(versions).set({ sealed: true }).where(and(eq(versions.id, versionId), eq(versions.sealed, false))).run()
}

function pinsFor(ctx: ServiceCtx, type: PreviewLinkSubject, id: string): PreviewLinkPin[] {
  if (type === 'page') {
    const page = requirePage(ctx, id)
    if (!page.draftVersionId || page.draftVersionId === page.publishedVersionId) throw new AppError('invalid_state', 'This page has no unpublished changes. Share the live page instead.')
    return [{ type: 'page', id: page.id, versionId: page.draftVersionId, publishedVersionId: page.publishedVersionId }]
  }
  const change = refreshChange(ctx, requireChange(ctx, id))
  if (change.status !== 'open') throw new AppError('invalid_state', 'Only a change that is still a draft can be shared. This one is ' + change.status + '.')
  const pins: PreviewLinkPin[] = []
  for (const t of changeTargets(change)) {
    if (t.type === 'page') {
      const page = requirePage(ctx, t.id)
      if (page.draftVersionId) pins.push({ type: 'page', id: page.id, versionId: page.draftVersionId, publishedVersionId: page.publishedVersionId })
    } else {
      const part = requireSitePart(ctx, t.id)
      if (part.draftVersionId) pins.push({ type: 'site_part', id: part.id, versionId: part.draftVersionId, publishedVersionId: part.publishedVersionId })
    }
  }
  if (!pins.length) throw new AppError('invalid_state', 'This change has nothing to show yet.')
  return pins
}

export interface CreatePreviewLinkInput {
  subject: { type: PreviewLinkSubject; id: string }
  days?: number
  label?: string | null
}

/** Make a link. The secret is returned once, here, and never again. */
export function createPreviewLink(ctx: ServiceCtx, actor: ActingAs, input: CreatePreviewLinkInput) {
  requirePerson(actor)
  if (!canShareSubject(actor, input.subject.type)) throw forbidden(input.subject.type === 'change' ? 'Only admins can share an agent change.' : "You can't share this page.")
  if (!previewLinksEnabled(ctx)) throw new AppError('invalid_state', 'Preview links are switched off. An admin can turn them on in Settings.')
  const origin = previewOrigin()
  if (!origin) throw new AppError('not_set_up', 'Preview links need a preview address (SITEBUILDER_PREVIEW_ORIGIN) set on the server.')
  const days = input.days ?? PREVIEW_LINK_DEFAULT_DAYS
  if (!Number.isInteger(days) || days < 1 || days > PREVIEW_LINK_MAX_DAYS) {
    throw new AppError('validation_failed', `A link can last from 1 to ${PREVIEW_LINK_MAX_DAYS} days.`, [{ path: 'days', message: 'Out of range.' }])
  }
  const label = input.label?.trim() ? input.label.trim().slice(0, PREVIEW_LINK_LABEL_MAX) : null
  return inTx(ctx, () => {
    const pinned = pinsFor(ctx, input.subject.type, input.subject.id)
    for (const pin of pinned) pinVersion(ctx, pin.versionId)
    const secret = randomBytes(32).toString('base64url')
    const id = newId('previewLink', ctx.now().getTime())
    const now = ctx.now()
    const expiresAt = new Date(now.getTime() + days * DAY_MS).toISOString()
    ctx.db
      .insert(previewLinks)
      .values({ id, siteId: ctx.siteId, secretHash: hashPreviewSecret(secret), prefix: secret.slice(0, 8), subjectType: input.subject.type, subjectId: input.subject.id, pinned, label, createdBy: actor.id, createdAt: now.toISOString(), expiresAt })
      .run()
    audit(ctx, actor, 'preview_link.created', { type: input.subject.type === 'change' ? 'agent_change' : 'page', id: input.subject.id }, { linkId: id, prefix: secret.slice(0, 8), expiresAt, label, pages: pinned.length })
    const row = ctx.db.select().from(previewLinks).where(eq(previewLinks.id, id)).get()!
    return { link: linkView(ctx, row), url: `${origin}/s/${secret}` }
  })
}

export type PreviewLinkState = 'active' | 'expired' | 'revoked' | 'ended' | 'live'

export interface PreviewLinkView {
  id: string
  prefix: string
  label: string | null
  subject: { type: PreviewLinkSubject; id: string }
  createdBy: { id: string; name: string }
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  lastViewedAt: string | null
  viewCount: number
  state: PreviewLinkState
  newerDraft: boolean
}

function linkView(ctx: ServiceCtx, row: PreviewLinkRow): PreviewLinkView {
  const creator = ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, row.createdBy)).get()
  const check = checkLink(ctx, row)
  return {
    id: row.id,
    prefix: row.prefix,
    label: row.label,
    subject: { type: row.subjectType, id: row.subjectId },
    createdBy: { id: row.createdBy, name: creator?.name ?? 'Removed user' },
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastViewedAt: row.lastViewedAt,
    viewCount: row.viewCount,
    state: check.ok ? 'active' : check.state,
    newerDraft: check.ok ? check.newerDraft : false,
  }
}

export type LinkCheck =
  | { ok: true; newerDraft: boolean }
  | { ok: false; state: Exclude<PreviewLinkState, 'active'>; livePath?: string | null }

/** Is this link still good right now? The same checks run on every view. */
export function checkLink(ctx: ServiceCtx, row: PreviewLinkRow): LinkCheck {
  if (row.siteId !== ctx.siteId) return { ok: false, state: 'ended' }
  if (row.revokedAt) return { ok: false, state: 'revoked' }
  if (Date.parse(row.expiresAt) <= ctx.now().getTime()) return { ok: false, state: 'expired' }
  const creator = ctx.db.select().from(users).where(eq(users.id, row.createdBy)).get()
  const creatorActor = creator && creator.status === 'active' ? actorFor(ctx, creator.id) : null
  if (!creatorActor || !canShareSubject(creatorActor, row.subjectType)) return { ok: false, state: 'ended' }

  if (row.subjectType === 'change') {
    let change
    try {
      change = refreshChange(ctx, requireChange(ctx, row.subjectId))
    } catch {
      return { ok: false, state: 'ended' }
    }
    if (change.status === 'published') {
      const firstPage = row.pinned.find((p) => p.type === 'page')
      const livePath = firstPage ? (ctx.db.select({ path: pages.publishedPath }).from(pages).where(eq(pages.id, firstPage.id)).get()?.path ?? null) : '/'
      return { ok: false, state: 'live', livePath }
    }
    if (change.status !== 'open') return { ok: false, state: 'ended' }
  }

  let newerDraft = false
  for (const pin of row.pinned) {
    const head = pinHead(ctx, pin)
    if (!head || head.deleted) return { ok: false, state: 'ended' }
    if (head.published !== pin.publishedVersionId) {
      // The page went live since the link was made (publishing seals the draft into a new version), so point at it.
      // Taken offline, or a site part changed underneath a change: the link just ends.
      if (head.published && row.subjectType === 'page') return { ok: false, state: 'live', livePath: head.publishedPath }
      return { ok: false, state: 'ended' }
    }
    // A page whose draft was thrown away (draft back to the live version) has nothing left to preview.
    if (row.subjectType === 'page' && head.published && head.draft === head.published) return { ok: false, state: 'ended' }
    if (head.draft !== pin.versionId) newerDraft = true
  }
  return { ok: true, newerDraft }
}

function pinHead(ctx: ServiceCtx, pin: PreviewLinkPin): { draft: string | null; published: string | null; deleted: boolean; publishedPath: string | null } | null {
  if (pin.type === 'page') {
    const p = ctx.db.select().from(pages).where(and(eq(pages.id, pin.id), eq(pages.siteId, ctx.siteId))).get()
    return p ? { draft: p.draftVersionId, published: p.publishedVersionId, deleted: !!p.deletedAt, publishedPath: p.publishedPath } : null
  }
  const part = ctx.db.select().from(siteParts).where(and(eq(siteParts.id, pin.id), eq(siteParts.siteId, ctx.siteId))).get()
  return part ? { draft: part.draftVersionId, published: part.publishedVersionId, deleted: false, publishedPath: null } : null
}

export type ResolvedPreviewLink = { ok: true; link: PreviewLinkRow; newerDraft: boolean; creatorName: string } | { ok: false; state: Exclude<PreviewLinkState, 'active'>; livePath?: string | null }

/** Look a secret up for a view. Unknown secrets and dead links look the same to the caller apart from "live". */
export function resolvePreviewLink(ctx: ServiceCtx, secret: string): ResolvedPreviewLink {
  if (!previewLinksEnabled(ctx)) return { ok: false, state: 'ended' }
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) return { ok: false, state: 'ended' }
  const row = ctx.db.select().from(previewLinks).where(and(eq(previewLinks.secretHash, hashPreviewSecret(secret)), eq(previewLinks.siteId, ctx.siteId))).get()
  if (!row) return { ok: false, state: 'ended' }
  const check = checkLink(ctx, row)
  if (!check.ok) return check
  const creatorName = ctx.db.select({ name: users.name }).from(users).where(eq(users.id, row.createdBy)).get()?.name ?? ''
  return { ok: true, link: row, newerDraft: check.newerDraft, creatorName }
}

/** Count a view. The first one goes in the audit log. No visitor address is stored. */
export function recordPreviewView(ctx: ServiceCtx, row: PreviewLinkRow) {
  ctx.db.update(previewLinks).set({ viewCount: row.viewCount + 1, lastViewedAt: iso(ctx) }).where(eq(previewLinks.id, row.id)).run()
  if (row.viewCount === 0) audit(ctx, 'system', 'preview_link.first_view', { type: 'preview_link', id: row.id }, { prefix: row.prefix })
}

/** Links made for one page or change, newest first. Anyone who could share it sees all of them. */
export function listPreviewLinks(ctx: ServiceCtx, actor: ActingAs, subject: { type: PreviewLinkSubject; id: string }): PreviewLinkView[] {
  requirePerson(actor)
  if (!canShareSubject(actor, subject.type)) throw forbidden()
  return ctx.db
    .select()
    .from(previewLinks)
    .where(and(eq(previewLinks.siteId, ctx.siteId), eq(previewLinks.subjectType, subject.type), eq(previewLinks.subjectId, subject.id)))
    .orderBy(desc(previewLinks.createdAt))
    .all()
    .map((row) => linkView(ctx, row))
}

/** The person who made a link, or an admin, can end it. */
export function revokePreviewLink(ctx: ServiceCtx, actor: ActingAs, id: string): PreviewLinkView {
  requirePerson(actor)
  const row = ctx.db.select().from(previewLinks).where(and(eq(previewLinks.id, id), eq(previewLinks.siteId, ctx.siteId))).get()
  if (!row) throw notFound('That preview link')
  if (row.createdBy !== actor.id && !can(actor, 'settings.manage')) throw forbidden('Only the person who made this link, or an admin, can end it.')
  if (!row.revokedAt) {
    ctx.db.update(previewLinks).set({ revokedAt: iso(ctx), revokedBy: actor.id }).where(eq(previewLinks.id, id)).run()
    audit(ctx, actor, 'preview_link.revoked', { type: 'preview_link', id }, { prefix: row.prefix })
  }
  return linkView(ctx, ctx.db.select().from(previewLinks).where(eq(previewLinks.id, id)).get()!)
}

/** Admins: end every link on the site at once. Returns how many were ended. */
export function revokeAllPreviewLinks(ctx: ServiceCtx, actor: ActingAs): { revoked: number } {
  requirePerson(actor)
  if (!can(actor, 'settings.manage')) throw forbidden()
  const result = ctx.db.update(previewLinks).set({ revokedAt: iso(ctx), revokedBy: actor.id }).where(and(eq(previewLinks.siteId, ctx.siteId), isNull(previewLinks.revokedAt))).run()
  audit(ctx, actor, 'preview_link.revoked_all', { type: 'site', id: ctx.siteId }, { count: result.changes })
  return { revoked: result.changes }
}
