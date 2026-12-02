import { newId } from '../../shared/ids'
import { auditEvents } from '../db/schema'
import { iso, type ActingAs, type ServiceCtx } from './context'

export function audit(
  ctx: ServiceCtx,
  actor: ActingAs | 'system',
  action: string,
  target?: { type: string; id: string },
  details?: Record<string, unknown>,
) {
  ctx.db
    .insert(auditEvents)
    .values({
      id: newId('audit', ctx.now().getTime()),
      siteId: ctx.siteId,
      at: iso(ctx),
      actorType: actor === 'system' ? 'system' : actor.agent ? 'agent' : actor.aiSessionId ? 'ai' : 'user',
      actorId: actor === 'system' ? null : actor.id,
      aiSessionId: actor === 'system' ? null : (actor.aiSessionId ?? null),
      action,
      targetType: target?.type ?? null,
      targetId: target?.id ?? null,
      // For an agent, the token goes in the details (the actor is the person who owns the token).
      details: auditDetails(actor, details),
    })
    .run()
}

/**
 * An operator acts with full access on any site (ADR 0007), so every event they cause is marked `operator: true`.
 * For an agent the token goes in the details too (the actor is the person who owns the token).
 */
function auditDetails(actor: ActingAs | 'system', details?: Record<string, unknown>): Record<string, unknown> | null {
  if (actor === 'system') return details ?? null
  const extra: Record<string, unknown> = {}
  if (actor.isOperator) extra.operator = true
  if (actor.agent) extra.agent = { tokenId: actor.agent.tokenId, tokenName: actor.agent.tokenName }
  return Object.keys(extra).length ? { ...details, ...extra } : (details ?? null)
}
