// What the builder offers on a page besides editing: Take offline, Delete (to the bin) and Restore.
// The same can() as the API routes (/pages/:id/unpublish, DELETE /pages/:id, /pages/:id/restore), so the screen never
// offers what the API would refuse for a role. Whether a particular page qualifies (children, links) is the API's call.
import { can, type Role } from '#shared/roles'
import type { WorkflowState } from '#shared/workflow'

export interface PageActionUser {
  role: Role
  isOperator?: boolean
}

export interface PageActionFacts {
  workflowState: WorkflowState
  publishedVersionId: string | null
  isSystem: boolean
}

export interface PageActions {
  takeOffline: boolean
  delete: boolean
  /** Why Delete is shown but not available yet. */
  deleteHint: string | null
  restore: boolean
}

export function pageActions(user: PageActionUser | null | undefined, page: PageActionFacts): PageActions {
  const none: PageActions = { takeOffline: false, delete: false, deleteHint: null, restore: false }
  if (!user) return none
  const actor = { role: user.role, isOperator: user.isOperator ?? false }
  const restore = can(actor, 'page.restoreFromBin')
  if (page.isSystem || page.workflowState === 'approved') return { ...none, restore }
  const live = Boolean(page.publishedVersionId)
  const mayDelete = can(actor, 'page.edit')
  return {
    takeOffline: live && can(actor, 'page.unpublish'),
    delete: mayDelete && !live,
    deleteHint: mayDelete && live ? 'Take it offline first.' : null,
    restore,
  }
}
