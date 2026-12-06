// Publishing records. A row in `reviews` is the record of one publish, pinned to the sealed version
// the publish job puts live. It is created already approved (never pending). See ADR 0005 (amended 2 Dec 2026).
import { assertHasAddress } from './address'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { runChecks } from '../../shared/checks'
import { missingMediaIssues } from './media'
import { diffPages, type PageDiff } from '../../shared/diff'
import { newId } from '../../shared/ids'
import { validatePageDoc, type PageDoc } from '../../shared/page'
import { can } from '../../shared/roles'
import { readSettings } from '../../shared/settings'
import { canPublish, restingState, type WorkflowState } from '../../shared/workflow'
import { brandPacks, pages, reviewComments, reviews, siteParts, sites, templates, users } from '../db/schema'
import { audit } from './audit'
import { inTx, iso, viaOf, type ActingAs, type ServiceCtx } from './context'
import { AppError, forbidden, notFound } from './errors'
import { enqueueJob } from './jobs'
import { readDoc, requirePage, sealDraft } from './pages'
import { getOrCreateBrand, readBrandDoc } from './brand'
import { readSitePartDoc, requireSitePart, sitePartChecks } from './site-parts'
import { brandContrastChecks } from '../../shared/brand'
import { enforcedTemplateRules, getTemplateRules, readTemplateDoc, requireTemplate, siteCheckLevels } from './templates'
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
  const valid = validatePageDoc(doc, ctx.registry, enforcedTemplateRules(ctx, rules), { enforceRequired: false })
  const checks = runChecks(doc, ctx.registry, rules, siteCheckLevels(ctx))
  checks.blocking.push(...missingMediaIssues(ctx, doc))
  if (!siteSettings(ctx).choices.customCode) {
    doc.blocks.forEach((block, i) => {
      if (block.type === 'CustomHtml') checks.warnings.push({ path: `blocks.${i}.type`, message: 'Custom HTML is turned off in Settings › Checks and code, so this section is left out of the published page.' })
    })
  }
  if (!valid.ok) checks.blocking.unshift(...valid.issues)
  return checks
}

export function sealPageForPublish(ctx: ServiceCtx, actor: ActingAs, pageId: string, input: { overrideReason?: string } = {}) {
  const page = requirePage(ctx, pageId)
  if (!canPublish(page.workflowState)) throw new AppError('invalid_state', 'This page is being published. Try again in a moment.')
  assertHasAddress(page)
  if (page.draftVersionId === page.publishedVersionId) throw new AppError('invalid_state', 'There are no changes to publish.')
  const doc = readDoc(ctx, page.draftVersionId!)
  const checks = checksFor(ctx, page.template, doc)
  if (checks.blocking.length) {
    if (!input.overrideReason) throw new AppError('validation_failed', 'Fix these before publishing.', checks.blocking, { warnings: checks.warnings })
  }
  const live = page.publishedVersionId ? readDoc(ctx, page.publishedVersionId) : null
  const changes = summariseDiff(diffPages(live, doc), (t) => ctx.registry.get(t)?.label.toLowerCase() ?? t)
  const summary = live ? changes : `New page. ${changes}`
  const versionId = sealDraft(ctx, pageId, actor, 'submitted', summary)
  return { versionId, summary, warnings: checks.warnings }
}

/**
 * Queue the publish of a sealed version. The reviews row is the publish record: it is created already approved
 * (never pending). The target goes to "publishing" and the job puts it live. No second person.
 */
export function queuePublish(
  ctx: ServiceCtx,
  actor: ActingAs,
  input: { type: ReviewTarget['type']; id: string; versionId: string; summary: string; note?: string; overrideReason?: string; basis?: string },
) {
  return inTx(ctx, () => {
    const target = loadReviewTarget(ctx, input.type, input.id)
    const checks = targetChecks(ctx, target, input.versionId)
    if (checks.blocking.length && !input.overrideReason) throw new AppError('validation_failed', 'There are problems to fix first.', checks.blocking)
    const id = newId('review', ctx.now().getTime())
    const jobId = enqueueJob(ctx, 'publish', { reviewId: id }, { createdBy: actor.id })
    // The person it ran as (an agent token is recorded as the token). The audit event says whether it was a human, the assistant or a token.
    const by = actor.agent ? `agent:${actor.agent.tokenId}` : actor.id
    ctx.db
      .insert(reviews)
      .values({
        id,
        siteId: ctx.siteId,
        targetType: input.type,
        targetId: input.id,
        versionId: input.versionId,
        state: 'approved',
        note: input.note ?? null,
        changeSummary: input.summary,
        submittedBy: actor.id,
        decidedBy: by,
        decidedAt: iso(ctx),
        selfApproved: false,
        decisionComment: input.basis ?? null,
        overrideReason: input.overrideReason ?? null,
        jobId,
        createdAt: iso(ctx),
      })
      .run()
    setTargetState(ctx, target, 'approved')
    audit(ctx, actor, 'publish.requested', { type: target.type, id: target.id }, { publishId: id, reviewId: id, versionId: input.versionId, via: viaOf(actor), basis: input.basis ?? null, overrideReason: input.overrideReason ?? null })
    return { publishId: id, reviewId: id, versionId: input.versionId, jobId, summary: input.summary, warnings: checks.warnings }
  })
}

/** Turn leftover pending reviews back into drafts. The SQL migration does this for existing databases; this is the same work for tests and as a safety net. */
export function settlePendingReviews(ctx: ServiceCtx): number {
  return inTx(ctx, () => {
    const pending = ctx.db.select().from(reviews).where(and(eq(reviews.siteId, ctx.siteId), eq(reviews.state, 'pending'))).all()
    for (const row of pending) {
      ctx.db.update(reviews).set({ state: 'withdrawn' }).where(eq(reviews.id, row.id)).run()
      try {
        const target = loadReviewTarget(ctx, row.targetType, row.targetId)
        if (target.workflowState === 'in_review') setTargetState(ctx, target, restingState(target))
      } catch {
        /* Target may already have been deleted. */
      }
    }
    for (const table of [pages, siteParts, brandPacks, templates]) {
      for (const row of ctx.db.select().from(table).where(and(eq(table.siteId, ctx.siteId), eq(table.workflowState, 'in_review'))).all()) {
        setTargetState(ctx, { type: table === pages ? 'page' : table === siteParts ? 'site_part' : table === brandPacks ? 'brand' : 'template', id: row.id }, restingState(row))
      }
    }
    return pending.length
  })
}

export function addReviewComment(ctx: ServiceCtx, actor: ActingAs, reviewId: string, body: string, blockId?: string) {
  const review = requireReview(ctx, reviewId)
  if (review.submittedBy !== actor.id && !can(actor, 'review.read')) throw forbidden()
  const id = newId('comment', ctx.now().getTime())
  ctx.db.insert(reviewComments).values({ id, siteId: ctx.siteId, reviewId, blockId: blockId ?? null, authorId: actor.id, body, createdAt: iso(ctx) }).run()
  return { id }
}

/** Anyone with review.read (Editor and up) sees every publish record; others only see what they published themselves. */

function namesById(ctx: ServiceCtx, ids: string[]): Map<string, string> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map()
  return new Map(ctx.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, unique)).all().map((u) => [u.id, u.name]))
}

function decidedByName(names: Map<string, string>, id: string): string {
  return id.startsWith('agent:') ? 'An agent, as its owner' : (names.get(id) ?? 'Someone')
}

function targetTitle(ctx: ServiceCtx, type: ReviewRow['targetType'], id: string): string {
  try {
    return loadReviewTarget(ctx, type, id).title
  } catch {
    return 'Unknown'
  }
}

export function listReviews(ctx: ServiceCtx, actor: ActingAs, state?: ReviewRow['state']) {
  const own = can(actor, 'review.read') ? undefined : eq(reviews.submittedBy, actor.id)
  const rows = ctx.db
    .select()
    .from(reviews)
    .where(and(eq(reviews.siteId, ctx.siteId), state ? eq(reviews.state, state) : undefined, own))
    .orderBy(desc(reviews.createdAt))
    .limit(100)
    .all()
  const names = namesById(ctx, rows.flatMap((r) => [r.submittedBy, r.decidedBy ?? '']))
  return rows.map((r) => ({
    ...r,
    title: targetTitle(ctx, r.targetType, r.targetId),
    submittedByName: names.get(r.submittedBy) ?? 'Someone',
    decidedByName: r.decidedBy ? decidedByName(names, r.decidedBy) : null,
  }))
}

export function getReview(ctx: ServiceCtx, actor: ActingAs, reviewId: string) {
  const review = requireReview(ctx, reviewId)
  if (review.submittedBy !== actor.id && !can(actor, 'review.read')) throw forbidden()
  const comments = ctx.db.select().from(reviewComments).where(eq(reviewComments.reviewId, reviewId)).all()
  const names = namesById(ctx, [review.submittedBy, review.decidedBy ?? '', ...comments.map((c) => c.authorId)])
  const withNames = {
    submittedByName: names.get(review.submittedBy) ?? 'Someone',
    decidedByName: review.decidedBy ? decidedByName(names, review.decidedBy) : null,
    comments: comments.map((c) => ({ ...c, authorName: names.get(c.authorId) ?? 'Someone' })),
  }
  const draftChangedSinceSubmit = (t: { draftVersionId: string | null }) => t.draftVersionId !== review.versionId
  if (review.targetType === 'brand') {
    const pack = getOrCreateBrand(ctx)
    if (pack.id !== review.targetId) throw notFound('That brand pack')
    const doc = readBrandDoc(ctx, pack, review.versionId)
    const liveDoc = pack.publishedVersionId ? readBrandDoc(ctx, pack, pack.publishedVersionId) : null
    return {
      review,
      target: { type: 'brand' as const, id: pack.id, title: 'Brand and Design', state: pack.workflowState },
      doc,
      liveDoc,
      hasLive: !!liveDoc,
      checks: brandContrastChecks(doc),
      draftChangedSinceSubmit: draftChangedSinceSubmit(pack),
      ...withNames,
    }
  }
  if (review.targetType === 'site_part') {
    const part = requireSitePart(ctx, review.targetId)
    const doc = readSitePartDoc(ctx, part, review.versionId)
    const liveDoc = part.publishedVersionId ? readSitePartDoc(ctx, part, part.publishedVersionId) : null
    return {
      review,
      target: { type: 'site_part' as const, id: part.id, title: part.label, kind: part.kind, state: part.workflowState },
      doc,
      liveDoc,
      hasLive: !!liveDoc,
      checks: sitePartChecks(ctx, part.kind, doc),
      draftChangedSinceSubmit: draftChangedSinceSubmit(part),
      ...withNames,
    }
  }
  if (review.targetType === 'template') {
    const pack = requireTemplate(ctx, review.targetId)
    const doc = readTemplateDoc(ctx, pack, review.versionId)
    const liveDoc = pack.publishedVersionId ? readTemplateDoc(ctx, pack, pack.publishedVersionId) : null
    return {
      review,
      target: { type: 'template' as const, id: pack.id, title: pack.label, key: pack.key, state: pack.workflowState },
      doc,
      liveDoc,
      hasLive: !!liveDoc,
      checks: templateChecks(doc),
      draftChangedSinceSubmit: draftChangedSinceSubmit(pack),
      ...withNames,
    }
  }
  const page = requirePage(ctx, review.targetId)
  const doc = readDoc(ctx, review.versionId)
  const live = page.publishedVersionId ? readDoc(ctx, page.publishedVersionId) : null
  return {
    review,
    target: { type: 'page' as const, id: page.id, title: page.title, path: page.path, template: page.template, state: page.workflowState },
    page: { id: page.id, title: page.title, path: page.path, template: page.template, state: page.workflowState },
    doc,
    hasLive: !!live,
    diff: diffPages(live, doc),
    checks: checksFor(ctx, page.template, doc),
    draftChangedSinceSubmit: draftChangedSinceSubmit(page),
    ...withNames,
  }
}
