// Can or can't (Spencer, 2 Dec 2026): whoever can edit a thing publishes it. No second person, no review queue, no
// self-approval switch. Someone who cannot edit it cannot draft, submit or publish it. The builder routes and the
// in-app assistant call these; agent tokens reach the same submit + publish in agent/changes.ts, as the same person.
import { can } from '../../shared/roles'
import { assertConfirmedAddresses } from './address'
import { submitBrand } from './brand'
import { inTx, type ActingAs, type ServiceCtx } from './context'
import { forbidden } from './errors'
import { requirePage } from './pages'
import { publishOwnSubmission, submitPage } from './reviews'
import { submitSitePart } from './site-parts'
import { submitTemplate } from './templates'

export function publishPage(ctx: ServiceCtx, actor: ActingAs, pageId: string, input: { address?: string | null; overrideReason?: string; note?: string } = {}) {
  if (!can(actor, 'page.edit') || !can(actor, 'page.publish')) throw forbidden()
  return inTx(ctx, () => {
    const page = requirePage(ctx, pageId)
    assertConfirmedAddresses(ctx, [page.path], input.address ? [input.address] : [])
    const sub = submitPage(ctx, actor, pageId, { note: input.note, overrideReason: input.overrideReason, quiet: true })
    return { ...sub, ...publishOwnSubmission(ctx, actor, sub.reviewId, { versionId: sub.versionId, overrideReason: input.overrideReason }) }
  })
}

export function publishTemplate(ctx: ServiceCtx, actor: ActingAs, id: string, input: { note?: string } = {}) {
  if (!can(actor, 'template.edit')) throw forbidden('Only editors and above can change page types.')
  return inTx(ctx, () => {
    const sub = submitTemplate(ctx, actor, id, { note: input.note, quiet: true })
    return { ...sub, ...publishOwnSubmission(ctx, actor, sub.reviewId, { versionId: sub.versionId }) }
  })
}

export function publishSitePart(ctx: ServiceCtx, actor: ActingAs, id: string, input: { note?: string } = {}) {
  if (!can(actor, 'sitePart.edit')) throw forbidden('Only approvers and admins can change the header, footer and menus.')
  return inTx(ctx, () => {
    const sub = submitSitePart(ctx, actor, id, { note: input.note, quiet: true })
    return { ...sub, ...publishOwnSubmission(ctx, actor, sub.reviewId, { versionId: sub.versionId }) }
  })
}

export function publishBrand(ctx: ServiceCtx, actor: ActingAs, input: { note?: string } = {}) {
  if (!can(actor, 'brand.edit')) throw forbidden('Only approvers and admins can change the brand and design.')
  return inTx(ctx, () => {
    const sub = submitBrand(ctx, actor, { note: input.note, quiet: true })
    return { ...sub, ...publishOwnSubmission(ctx, actor, sub.reviewId, { versionId: sub.versionId }) }
  })
}
