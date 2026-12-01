// Roles and what each may do. Checked on the server for every route. See docs/04-gui.md#roles.

/** Lowest to highest. Each role has everything the one below has (Spencer, 1 Dec 2026 ladder). */
export const ROLES = ['publisher', 'editor', 'approver', 'admin'] as const
export type Role = (typeof ROLES)[number]

const RANK: Record<Role, number> = { publisher: 1, editor: 2, approver: 3, admin: 4 }

export interface Actor {
  id: string
  role: Role
  isOperator: boolean
}

export function atLeast(role: Role, min: Role): boolean {
  return RANK[role] >= RANK[min]
}

/** Minimum role per action. "operator" actions are allowed for operators (and listed admins). */
const ACTIONS = {
  'page.read': 'publisher',
  'page.edit': 'publisher',
  'page.submit': 'publisher',
  /** Publish a page they can edit with no second person (1 Dec 2026, 21:12). Only through the paths that check it. */
  'page.publish': 'publisher',
  'page.unpublish': 'approver',
  'page.restoreFromBin': 'approver',
  'media.upload': 'publisher',
  'media.delete': 'approver',
  'review.read': 'approver',
  'review.decide': 'approver',
  'sitePart.edit': 'approver',
  'embed.read': 'publisher',
  'embed.manage': 'approver',
  'redirect.manage': 'approver',
  'release.read': 'approver',
  'template.read': 'publisher',
  'template.edit': 'editor',
  'brand.edit': 'approver',
  /** Custom CSS on a section or the brand. Admin only: roles are a ladder, not per-person grants. */
  'design.css': 'admin',
  'users.manage': 'admin',
  'settings.manage': 'admin',
  'site.rollback': 'admin',
  'audit.read': 'admin',
  'memory.site': 'admin',
} as const satisfies Record<string, Role>

const OPERATOR_ACTIONS = {
  'system.read': { admin: false },
  'backups.manage': { admin: true },
  'secrets.write': { admin: true },
} as const

export type Action = keyof typeof ACTIONS | keyof typeof OPERATOR_ACTIONS

export function can(actor: Pick<Actor, 'role' | 'isOperator'>, action: Action): boolean {
  if (action in OPERATOR_ACTIONS) {
    const rule = OPERATOR_ACTIONS[action as keyof typeof OPERATOR_ACTIONS]
    return actor.isOperator || (rule.admin && actor.role === 'admin')
  }
  return atLeast(actor.role, ACTIONS[action as keyof typeof ACTIONS])
}
