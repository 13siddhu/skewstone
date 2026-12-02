// The Publish button is the last gate (ADR 0005, amended 2 Dec 2026). Anyone whose role can publish a thing
// (approver+ for pages and site parts, admin for brand and page types, operators in god mode) publishes it
// directly. Editors can still edit drafts; they cannot publish. The assistant cannot publish. An agent token
// only reaches these functions after its own confirm-and-rule checks (via: 'agent').
import { can } from '../../shared/roles'
import { getOrCreateBrand, sealBrandForPublish } from './brand'
import { inTx, type ActingAs, type ServiceCtx } from './context'
import { forbidden } from './errors'
import { queuePublish, sealPageForPublish, type PublishVia } from './reviews'
import { sealSitePartForPublish } from './site-parts'
import { sealTemplateForPublish } from './templates'

export interface PublishHow {
  note?: string
  overrideReason?: string
  basis?: string
  via?: PublishVia
}

function assertNotAssistant(actor: ActingAs, via: PublishVia) {
  if (actor.aiSessionId) throw forbidden('The assistant cannot publish.')
  if (actor.agent && via !== 'agent') throw forbidden('An agent can only publish through its own publish path, after its rules and the person confirm.')
}

export function publishPage(ctx: ServiceCtx, actor: ActingAs, pageId: string, how: PublishHow = {}) {
  const via = how.via ?? 'person'
  if (!can(actor, 'page.publish')) throw forbidden()
  assertNotAssistant(actor, via)
  return inTx(ctx, () => {
    const sealed = sealPageForPublish(ctx, actor, pageId, { overrideReason: how.overrideReason })
    return queuePublish(ctx, actor, { type: 'page', id: pageId, ...sealed, note: how.note, overrideReason: how.overrideReason, basis: how.basis, via })
  })
}

export function publishSitePart(ctx: ServiceCtx, actor: ActingAs, id: string, how: PublishHow = {}) {
  const via = how.via ?? 'person'
  if (!can(actor, 'sitePart.edit')) throw forbidden()
  assertNotAssistant(actor, via)
  return inTx(ctx, () => {
    const sealed = sealSitePartForPublish(ctx, actor, id)
    return queuePublish(ctx, actor, { type: 'site_part', id, ...sealed, note: how.note, basis: how.basis, via })
  })
}

export function publishBrand(ctx: ServiceCtx, actor: ActingAs, how: PublishHow = {}) {
  const via = how.via ?? 'person'
  if (!can(actor, 'brand.edit')) throw forbidden()
  assertNotAssistant(actor, via)
  return inTx(ctx, () => {
    const pack = getOrCreateBrand(ctx)
    const sealed = sealBrandForPublish(ctx, actor)
    return queuePublish(ctx, actor, { type: 'brand', id: pack.id, ...sealed, note: how.note, basis: how.basis, via })
  })
}

export function publishTemplate(ctx: ServiceCtx, actor: ActingAs, id: string, how: PublishHow = {}) {
  const via = how.via ?? 'person'
  if (!can(actor, 'template.edit')) throw forbidden()
  assertNotAssistant(actor, via)
  return inTx(ctx, () => {
    const sealed = sealTemplateForPublish(ctx, actor, id)
    return queuePublish(ctx, actor, { type: 'template', id, ...sealed, note: how.note, basis: how.basis, via })
  })
}
