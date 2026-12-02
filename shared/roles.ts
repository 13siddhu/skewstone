// Roles and what each may do. Checked on the server for every route. See docs/04-gui.md#roles.
//
// Access is the only rule (ADR 0005, amended 2 Dec 2026). If a principal can see and edit a thing, it can draft AND
// publish it: there is no separate publish permission, no approver step, and no difference between a person, the
// AI assistant or an agent token. They all reach the same core services, which call `can` with the user's own actor.
//
// Target ladder (documented in docs/04-gui.md, not yet the stored names): operator = everything on every site;
// admin = site settings, menus, brand, plugins and everything below; editor = page types and content; publisher =
// content and pages. The stored names are still editor / approver / admin until the Kate-branch merge renames them.

/** The content roles, a ladder. Each one is a person who works on the site. */
export const ROLES = ['editor', 'approver', 'admin'] as const

/**
 * The role of an operator-only account (a hosting partner or the owner): no site role at all, rank 0.
 * It is only valid together with the operator flag, which carries every right (below).
 */
export const NO_CONTENT_ROLE = 'none' as const
export const ROLES_WITH_NONE = [...ROLES, NO_CONTENT_ROLE] as const
export type Role = (typeof ROLES_WITH_NONE)[number]

const RANK: Record<Role, number> = { none: 0, editor: 1, approver: 2, admin: 3 }

export interface Actor {
  id: string
  role: Role
  isOperator: boolean
}

export function atLeast(role: Role, min: Role): boolean {
  return RANK[role] >= RANK[min]
}

/** Minimum role per action. An operator passes every one of them (see `can`). */
const ACTIONS = {
  'page.read': 'editor',
  'page.edit': 'editor',
  /** Taking a page offline is a publish, so it is the same right as editing the page. */
  'page.unpublish': 'editor',
  'page.restoreFromBin': 'approver',
  'media.upload': 'editor',
  'media.delete': 'approver',
  'review.read': 'approver',
  'sitePart.edit': 'approver',
  'embed.read': 'editor',
  'embed.manage': 'approver',
  'redirect.manage': 'approver',
  'release.read': 'approver',
  'template.read': 'editor',
  'template.edit': 'admin',
  'brand.edit': 'admin',
  /** Writing or clearing custom CSS on a section or the brand. Admin only. Publishing it needs no extra right: it is edit-time only. */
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

export const ACTION_NAMES = [...Object.keys(ACTIONS), ...Object.keys(OPERATOR_ACTIONS)] as Action[]

/**
 * The operator flag is god mode (ADR 0007, amended 2 Dec 2026): every action, content included, with any site
 * role or none. Only an operator can set or clear the flag (services/users.ts), so it cannot be reached by promotion.
 */
export function can(actor: Pick<Actor, 'role' | 'isOperator'>, action: Action): boolean {
  if (actor.isOperator) return true
  if (action in OPERATOR_ACTIONS) {
    const rule = OPERATOR_ACTIONS[action as keyof typeof OPERATOR_ACTIONS]
    return rule.admin && actor.role === 'admin'
  }
  return atLeast(actor.role, ACTIONS[action as keyof typeof ACTIONS])
}

/** The role to compare against a ladder: an operator counts as an admin, whatever role they hold. */
export function effectiveRole(user: Pick<Actor, 'role' | 'isOperator'>): Role {
  return user.isOperator ? 'admin' : user.role
}

/** The actor for a signed-in person, built the one way so a role comparison and `can` agree. */
export function actorOf(user: { id: string; role: Role; isOperator: boolean }): Actor {
  return { id: user.id, role: effectiveRole(user), isOperator: user.isOperator }
}
