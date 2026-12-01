// Can or can't (Spencer, 2 Dec 2026): whoever can edit a thing publishes it. No second person, no review queue, no
// self-approval switch, no submit-then-approve. Someone who cannot edit it cannot draft or publish it.
// One API, two clients (Spencer, 2 Dec 2026 03:08): the builder routes and the agent gateway both call these with the
// signed-in user (a token signs in as its owner). The same can(), the same public-URL rule, the same address rule.
import { can } from '../../shared/roles'
import { assertConfirmedAddresses, assertPublicUrl } from './address'
import { sealBrandForPublish, getOrCreateBrand } from './brand'
import { inTx, type ActingAs, type ServiceCtx } from './context'
import { forbidden } from './errors'
import { requirePage } from './pages'
import { queuePublish, sealPageForPublish, type PublishVia } from './reviews'
import { sealSitePartForPublish } from './site-parts'
import { sealTemplateForPublish } from './templates'

interface How {
  note?: string
  overrideReason?: string
  /** Extra words for the audit log (which token, an admin undo). */
  basis?: string
  via?: PublishVia
}

/**
 * May this user publish these pages now? Their role (can), each page's public URL, and each live address confirmed
 * (the builder's address box, or the agent's confirm_url). Checked for all the pages at once so one error names every
 * address still to confirm.
 */
export function assertMayPublishPages(ctx: ServiceCtx, actor: ActingAs, pageIds: string[], given: string[], field = 'address') {
  if (!can(actor, 'page.edit') || !can(actor, 'page.publish')) throw forbidden()
  const found = pageIds.map((id) => requirePage(ctx, id))
  for (const page of found) assertPublicUrl(ctx, page.path, found.length > 1 ? `"${page.title}"` : 'This page')
  assertConfirmedAddresses(ctx, found.map((p) => p.path), given, field)
}

/** Publish a page: the builder's Publish button and the agent's publish_change both come here. */
export function publishPage(ctx: ServiceCtx, actor: ActingAs, pageId: string, input: { address?: string | null; addresses?: string[]; field?: string; overrideReason?: string; note?: string; basis?: string; via?: PublishVia } = {}) {
  return inTx(ctx, () => {
    assertMayPublishPages(ctx, actor, [pageId], input.addresses ?? (input.address ? [input.address] : []), input.field)
    return publishPageNow(ctx, actor, pageId, { note: input.note, overrideReason: input.overrideReason, basis: input.basis, via: input.via ?? 'person' })
  })
}

/** Publish the page's draft at its public URL as this person, without the address box (an admin undo puts back what was live). */
export function publishPageNow(ctx: ServiceCtx, actor: ActingAs, pageId: string, how: How = {}) {
  if (!can(actor, 'page.edit') || !can(actor, 'page.publish')) throw forbidden()
  return inTx(ctx, () => {
    const page = requirePage(ctx, pageId)
    assertPublicUrl(ctx, page.path, `"${page.title}"`)
    const sealed = sealPageForPublish(ctx, actor, pageId, { overrideReason: how.overrideReason })
    return queuePublish(ctx, actor, { type: 'page', id: pageId, ...sealed, note: how.note, overrideReason: how.overrideReason, basis: how.basis, via: how.via ?? 'person' })
  })
}

export function publishTemplate(ctx: ServiceCtx, actor: ActingAs, id: string, how: How = {}) {
  if (!can(actor, 'template.edit')) throw forbidden('Only editors and above can change page types.')
  return inTx(ctx, () => {
    const sealed = sealTemplateForPublish(ctx, actor, id)
    return queuePublish(ctx, actor, { type: 'template', id, ...sealed, note: how.note, basis: how.basis, via: how.via ?? 'person' })
  })
}

export function publishSitePart(ctx: ServiceCtx, actor: ActingAs, id: string, how: How = {}) {
  if (!can(actor, 'sitePart.edit')) throw forbidden('Only approvers and admins can change the header, footer and menus.')
  return inTx(ctx, () => {
    const sealed = sealSitePartForPublish(ctx, actor, id)
    return queuePublish(ctx, actor, { type: 'site_part', id, ...sealed, note: how.note, basis: how.basis, via: how.via ?? 'person' })
  })
}

export function publishBrand(ctx: ServiceCtx, actor: ActingAs, how: How = {}) {
  if (!can(actor, 'brand.edit')) throw forbidden('Only approvers and admins can change the brand and design.')
  return inTx(ctx, () => {
    const sealed = sealBrandForPublish(ctx, actor)
    return queuePublish(ctx, actor, { type: 'brand', id: getOrCreateBrand(ctx).id, ...sealed, note: how.note, basis: how.basis, via: how.via ?? 'person' })
  })
}
