// In-app notifications plus email jobs. See docs/16-operations.md#email.
import { and, eq } from 'drizzle-orm'
import { newId } from '../../shared/ids'
import type { Role } from '../../shared/roles'
import { notifications, users } from '../db/schema'
import { iso, type ServiceCtx } from './context'
import { enqueueJob } from './jobs'
import { accessOf } from './people-access'

export type NotificationKind = 'review_requested' | 'sent_back' | 'published' | 'publish_failed' | 'emergency_rollback' | 'backup_failed' | 'agent_change' | 'agent_paused' | 'soul_proposal'

export function usersWithRoles(ctx: ServiceCtx, roles: Role[]): string[] {
  return ctx.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.siteId, ctx.siteId), eq(users.status, 'active')))
    .all()
    .map((u) => u.id)
    .filter((id) => {
      const access = accessOf(ctx, id)
      return !!access && roles.includes(access.role)
    })
}

export function notify(
  ctx: ServiceCtx,
  userIds: string[],
  kind: NotificationKind,
  message: string,
  target?: { type: string; id: string },
  /** Longer text for the email only (for example a diff). The in-app message stays one line. */
  body?: string,
) {
  for (const userId of new Set(userIds)) {
    ctx.db
      .insert(notifications)
      .values({ id: newId('notification', ctx.now().getTime()), siteId: ctx.siteId, userId, kind, targetType: target?.type ?? null, targetId: target?.id ?? null, message, createdAt: iso(ctx) })
      .run()
    enqueueJob(ctx, 'send_email', { userId, kind, message, target: target ?? null, ...(body ? { body } : {}) })
  }
}
