// Publishing (ADR 0005, amended 2 Dec 2026). Access is the only rule: whoever can edit a thing can publish it.
// There is no approver and no separate publish right. A person, the AI assistant and an agent token all come through
// here with the same kind of actor (the user's own), and are held to the same `can` check. The audit log records who
// published and how (`via`: human, ai or token). Nothing here looks at who or what is calling.
import { can, type Action } from '../../shared/roles'
import { getOrCreateBrand, sealBrandForPublish } from './brand'
import { inTx, type ActingAs, type ServiceCtx } from './context'
import { forbidden } from './errors'
import { queuePublish, sealPageForPublish } from './reviews'
import { sealSitePartForPublish } from './site-parts'
import { sealTemplateForPublish } from './templates'

export interface PublishHow {
  note?: string
  overrideReason?: string
  /** Why this publish happened, for the record (for example an admin's undo of an agent change). */
  basis?: string
}

function require(actor: ActingAs, action: Action) {
  if (!can(actor, action)) throw forbidden()
}

export function publishPage(ctx: ServiceCtx, actor: ActingAs, pageId: string, how: PublishHow = {}) {
  require(actor, 'page.edit')
  return inTx(ctx, () => {
    const sealed = sealPageForPublish(ctx, actor, pageId, { overrideReason: how.overrideReason })
    return queuePublish(ctx, actor, { type: 'page', id: pageId, ...sealed, note: how.note, overrideReason: how.overrideReason, basis: how.basis })
  })
}

export function publishSitePart(ctx: ServiceCtx, actor: ActingAs, id: string, how: PublishHow = {}) {
  require(actor, 'sitePart.edit')
  return inTx(ctx, () => {
    const sealed = sealSitePartForPublish(ctx, actor, id)
    return queuePublish(ctx, actor, { type: 'site_part', id, ...sealed, note: how.note, basis: how.basis })
  })
}

export function publishBrand(ctx: ServiceCtx, actor: ActingAs, how: PublishHow = {}) {
  require(actor, 'brand.edit')
  return inTx(ctx, () => {
    const pack = getOrCreateBrand(ctx)
    const sealed = sealBrandForPublish(ctx, actor)
    return queuePublish(ctx, actor, { type: 'brand', id: pack.id, ...sealed, note: how.note, basis: how.basis })
  })
}

export function publishTemplate(ctx: ServiceCtx, actor: ActingAs, id: string, how: PublishHow = {}) {
  require(actor, 'template.edit')
  return inTx(ctx, () => {
    const sealed = sealTemplateForPublish(ctx, actor, id, { overrideReason: how.overrideReason })
    return queuePublish(ctx, actor, { type: 'template', id, ...sealed, note: how.note, overrideReason: how.overrideReason, basis: how.basis })
  })
}
