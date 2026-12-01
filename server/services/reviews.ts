// Publishing records. Since 2 Dec 2026 ("can or can't", Spencer) nobody approves anybody: whoever can edit a thing
// publishes it. A row in `reviews` is now only the record of one publish, pinned to the sealed version the publish job
// puts live. It is created already approved (never pending), then marked published or failed by the job.
import { and, eq } from 'drizzle-orm'
import { runChecks } from '../../shared/checks'
import { missingMediaIssues } from './media'
import { diffPages, type PageDiff } from '../../shared/diff'
import { newId } from '../../shared/ids'
import { validatePageDoc, type PageDoc } from '../../shared/page'
import { atLeast } from '../../shared/roles'
import { readSettings } from '../../shared/settings'
import { canPublish, type WorkflowState } from '../../shared/workflow'
import { brandPacks, pages, reviews, siteParts, sites, templates } from '../db/schema'
import { audit } from './audit'
import { inTx, iso, type ActingAs, type ServiceCtx } from './context'
import { AppError, forbidden, notFound } from './errors'
import { enqueueJob } from './jobs'
import { readDoc, requirePage, sealDraft } from './pages'
import { getOrCreateBrand, readBrandDoc } from './brand'
import { readSitePartDoc, requireSitePart, sitePartChecks } from './site-parts'
import { brandContrastChecks } from '../../shared/brand'
import { assertPublicUrl } from './address'
import { getTemplateRules, readTemplateDoc, requireTemplate } from './templates'
import { templateChecks } from '../../shared/templates'

export type ReviewRow = typeof reviews.$inferSelect

export function siteSettings(ctx: ServiceCtx) {
  return readSettings(ctx.db.select({ settings: sites.settings }).from(sites).where(eq(sites.id, ctx.siteId)).get()?.settings)
}

/** What a review is about: a page or a site part. Both have the same draft and published pointers. */
export interface ReviewTarget {
  type: 'page' | 'site_part' | 'brand' | 'template'
  id: string
  title: string
  workflowState: WorkflowState
  publishedVersionId: string | null
  wasUnpublished: boolean
  draftVersionId: string | null
}

export function loadReviewTarget(ctx: ServiceCtx, type: ReviewRow['targetType'], id: string): ReviewTarget {
  if (type === 'page') {
    const p = requirePage(ctx, id)
    return { type, id, title: p.title, workflowState: p.workflowState, publishedVersionId: p.publishedVersionId, wasUnpublished: p.wasUnpublished, draftVersionId: p.draftVersionId }
  }
  if (type === 'site_part') {
    const p = requireSitePart(ctx, id)
    return { type, id, title: p.label, workflowState: p.workflowState, publishedVersionId: p.publishedVersionId, wasUnpublished: p.wasUnpublished, draftVersionId: p.draftVersionId }
  }
  if (type === 'brand') {
    const pack = getOrCreateBrand(ctx)
    if (pack.id !== id) throw notFound('That brand pack')
    return { type, id, title: 'Brand and Design', workflowState: pack.workflowState, publishedVersionId: pack.publishedVersionId, wasUnpublished: pack.wasUnpublished, draftVersionId: pack.draftVersionId }
  }
  if (type === 'template') {
    const pack = requireTemplate(ctx, id)
    return { type, id, title: pack.label, workflowState: pack.workflowState, publishedVersionId: pack.publishedVersionId, wasUnpublished: pack.wasUnpublished, draftVersionId: pack.draftVersionId }
  }
  throw new AppError('invalid_state', 'Reviews for this kind of change are not built yet.')
}

export function setTargetState(ctx: ServiceCtx, t: Pick<ReviewTarget, 'type' | 'id'>, workflowState: WorkflowState) {
  const table = t.type === 'page' ? pages : t.type === 'brand' ? brandPacks : t.type === 'template' ? templates : siteParts
  ctx.db.update(table).set({ workflowState, updatedAt: iso(ctx) }).where(eq(table.id, t.id)).run()
}

function targetChecks(ctx: ServiceCtx, t: ReviewTarget, versionId: string) {
  if (t.type === 'page') {
    const page = requirePage(ctx, t.id)
    return checksFor(ctx, page.template, readDoc(ctx, versionId))
  }
  if (t.type === 'site_part') {
    const part = requireSitePart(ctx, t.id)
    return sitePartChecks(ctx, part.kind, readSitePartDoc(ctx, part, versionId))
  }
  if (t.type === 'brand') {
    const pack = getOrCreateBrand(ctx)
    return brandContrastChecks(readBrandDoc(ctx, pack, versionId))
  }
  const pack = requireTemplate(ctx, t.id)
  return templateChecks(readTemplateDoc(ctx, pack, versionId))
}

export function requireReview(ctx: ServiceCtx, id: string): ReviewRow {
  const r = ctx.db.select().from(reviews).where(and(eq(reviews.id, id), eq(reviews.siteId, ctx.siteId))).get()
  if (!r) throw notFound('That review')
  return r
}

export function summariseDiff(diff: PageDiff, type: (t: string) => string): string {
  const parts: string[] = []
  for (const c of diff.blocks) {
    if (c.kind === 'added') parts.push(`added ${type(c.type)}`)
    if (c.kind === 'removed') parts.push(`removed ${type(c.type)}`)
    if (c.kind === 'changed') parts.push(c.fields.length === 1 && c.fields[0] === 'css' ? 'changed custom CSS' : `changed ${type(c.type)}`)
    if (c.kind === 'moved') parts.push(`moved ${type(c.type)}`)
  }
  if (diff.meta.includes('title')) parts.push('changed the title')
  if (diff.meta.some((m) => m.startsWith('seo.'))) parts.push('changed search settings')
  if (!parts.length) return 'No changes'
  const s = parts.join(', ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function checksFor(ctx: ServiceCtx, template: string, doc: PageDoc) {
  const rules = getTemplateRules(ctx, template)
  const valid = validatePageDoc(doc, ctx.registry, rules, { enforceRequired: false })
  const checks = runChecks(doc, ctx.registry, rules)
  checks.blocking.push(...missingMediaIssues(ctx, doc))
  if (!valid.ok) checks.blocking.unshift(...valid.issues)
  return checks
}

export function sealPageForPublish(ctx: ServiceCtx, actor: ActingAs, pageId: string, input: { overrideReason?: string } = {}) {
  const page = requirePage(ctx, pageId)
  if (!canPublish(page.workflowState)) throw new AppError('invalid_state', 'This page is being published. Try again in a moment.')
  if (page.draftVersionId === page.publishedVersionId) throw new AppError('invalid_state', 'There are no changes to publish.')
  const doc = readDoc(ctx, page.draftVersionId!)
  const checks = checksFor(ctx, page.template, doc)
  if (checks.blocking.length) {
    if (!input.overrideReason) throw new AppError('validation_failed', 'Fix these before publishing.', checks.blocking, { warnings: checks.warnings })
    if (!atLeast(actor.role, 'approver')) throw forbidden('Only approvers and admins can publish with problems left in.')
  }
  const live = page.publishedVersionId ? readDoc(ctx, page.publishedVersionId) : null
  const changes = summariseDiff(diffPages(live, doc), (t) => ctx.registry.get(t)?.label.toLowerCase() ?? t)
  const summary = live ? changes : `New page. ${changes}`
  const versionId = sealDraft(ctx, pageId, actor, 'submitted', summary)
  return { versionId, summary, warnings: checks.warnings }
}

/** Which client asked (for the audit log only): the builder, the agent API (the same user through a token), or an admin undo. */
export type PublishVia = 'person' | 'agent' | 'admin_undo'

/**
 * Queue the publish of a sealed version as this person. One step: the record is created approved, the target goes to
 * "publishing", and the publish job puts it live. No pending state, nobody else involved. Pages must have a public URL.
 */
export function queuePublish(
  ctx: ServiceCtx,
  actor: ActingAs,
  input: { type: ReviewTarget['type']; id: string; versionId: string; summary: string; note?: string; overrideReason?: string; basis?: string; via: PublishVia },
) {
  return inTx(ctx, () => {
    const target = loadReviewTarget(ctx, input.type, input.id)
    if (input.type === 'page') assertPublicUrl(ctx, requirePage(ctx, input.id).path, `"${target.title}"`)
    const checks = targetChecks(ctx, target, input.versionId)
    if (checks.blocking.length && !input.overrideReason) throw new AppError('validation_failed', 'There are problems to fix first.', checks.blocking)
    const id = newId('review', ctx.now().getTime())
    const jobId = enqueueJob(ctx, 'publish', { reviewId: id }, { createdBy: actor.id })
    const by = actor.agent ? `agent:${actor.agent.tokenId}` : actor.id
    ctx.db
      .insert(reviews)
      .values({ id, siteId: ctx.siteId, targetType: input.type, targetId: input.id, versionId: input.versionId, state: 'approved', note: input.note ?? null, changeSummary: input.summary, submittedBy: actor.id, decidedBy: by, decidedAt: iso(ctx), selfApproved: false, decisionComment: input.basis ?? null, overrideReason: input.overrideReason ?? null, jobId, createdAt: iso(ctx) })
      .run()
    setTargetState(ctx, target, 'approved')
    audit(ctx, actor, 'publish.requested', { type: target.type, id: target.id }, { publishId: id, versionId: input.versionId, via: input.via, basis: input.basis ?? null, overrideReason: input.overrideReason ?? null })
    return { publishId: id, reviewId: id, versionId: input.versionId, jobId, summary: input.summary, warnings: checks.warnings }
  })
}
