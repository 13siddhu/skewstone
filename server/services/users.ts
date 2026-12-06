// Inviting and changing users. The operator flag (ADR 0007) is god mode, so only an existing operator may set
// or clear it (shared/roles.ts).
import { and, eq } from 'drizzle-orm'
import { NO_CONTENT_ROLE, type Role } from '../../shared/roles'
import { users } from '../db/schema'
import { accessOf, writeAccess } from './people-access'
import { audit } from './audit'
import { createUser, revokeAllSessions } from './auth'
import type { ActingAs, ServiceCtx } from './context'
import { AppError, forbidden, notFound } from './errors'
import { notifyUsersChanged } from './multisite/principal'
import { updateMembership } from './multisite/sites'
import { useMultisite } from './multisite/state'

export interface UserPatch {
  role?: Role
  isOperator?: boolean
  status?: 'active' | 'deactivated'
}

/** Only an operator may hand out operator rights. An AI session or an agent token acting for an operator is that operator (no AI-specific gate). */
function canGrantOperator(actor: ActingAs): boolean {
  return actor.isOperator
}

function checkOperatorOnly(role: Role, isOperator: boolean) {
  if (role === NO_CONTENT_ROLE && !isOperator) {
    throw new AppError('validation_failed', 'An account with no content role has to be an operator.', [{ path: 'role', message: 'Only valid for an operator.' }])
  }
}

export function inviteUser(ctx: ServiceCtx, actor: ActingAs, input: { email: string; name: string; role: Role; isOperator?: boolean; active?: boolean }) {
  const isOperator = input.isOperator ?? false
  if ((isOperator || input.role === NO_CONTENT_ROLE) && !canGrantOperator(actor)) throw forbidden('Only an operator can make someone an operator.')
  checkOperatorOnly(input.role, isOperator)
  const created = createUser(ctx, { ...input, isOperator })
  audit(ctx, actor, input.active ? 'user.created' : 'user.invited', { type: 'user', id: created.user.id }, { role: created.user.role, isOperator: created.user.isOperator, status: created.user.status })
  if (isOperator) audit(ctx, actor, 'user.operator_granted', { type: 'user', id: created.user.id }, { via: 'invite' })
  notifyUsersChanged(ctx)
  return created
}

export function updateUser(ctx: ServiceCtx, actor: ActingAs, id: string, patch: UserPatch): void {
  const user = ctx.db.select().from(users).where(and(eq(users.id, id), eq(users.siteId, ctx.siteId))).get()
  if (!user) throw notFound('That user')
  const current = accessOf(ctx, id) ?? { role: 'none' as const, isOperator: false }
  const changesOperator = patch.isOperator !== undefined && patch.isOperator !== current.isOperator
  const makesNone = patch.role === NO_CONTENT_ROLE && current.role !== NO_CONTENT_ROLE
  if ((changesOperator || makesNone) && !canGrantOperator(actor)) throw forbidden('Only an operator can change the operator setting.')
  // An operator keeps full access whatever their own role, so only the role of a plain admin is guarded.
  if (id === actor.id && ((!actor.isOperator && patch.role && patch.role !== 'admin') || patch.status === 'deactivated')) {
    throw new AppError('invalid_state', "You can't remove your own admin access. Ask another admin.")
  }
  checkOperatorOnly(patch.role ?? current.role, patch.isOperator ?? current.isOperator)
  // Multisite: on any site but #1, a membership change goes through updateMembership (the site row only mirrors status).
  const ms = useMultisite()
  if (ms && ctx.siteId !== ms.legacySiteId) {
    if (changesOperator) throw new AppError('invalid_state', 'Operators are set on site #1.')
    if (patch.role === NO_CONTENT_ROLE) throw new AppError('validation_failed', 'Pick a site role.', [{ path: 'role', message: 'Pick a site role.' }])
    updateMembership(ms.install, ctx.siteId, id, { role: patch.role as Exclude<Role, 'none'> | undefined, status: patch.status }, ctx.now())
  }
  if (patch.status) ctx.db.update(users).set({ status: patch.status }).where(eq(users.id, id)).run()
  if (!(ms && ctx.siteId !== ms.legacySiteId)) writeAccess(ctx, id, patch)
  // On another site, deactivating removes this site's access only, so the person stays signed in to their other sites.
  if (patch.status === 'deactivated' && !(ms && ctx.siteId !== ms.legacySiteId)) revokeAllSessions(ctx, id)
  audit(ctx, actor, 'user.updated', { type: 'user', id }, patch as Record<string, unknown>)
  if (changesOperator) audit(ctx, actor, patch.isOperator ? 'user.operator_granted' : 'user.operator_cleared', { type: 'user', id }, { via: 'update' })
  notifyUsersChanged(ctx)
}
