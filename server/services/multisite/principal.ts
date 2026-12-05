// ADR 0025, ADR 0021 "Roles": where a signed-in person's role on a site comes from. Always install.db: the identity must
// be active, and either hold the platform operator flag (god mode, every site, no membership needed) or have an active
// membership on this site. No membership means no actor, so the person is treated as signed out on that site.
import type Database from 'better-sqlite3'
import { syncPeople } from '../people-access'
import { installOf, maybeInstallOf } from '../install-db'
import { actorOf, type Actor, type Role } from '../../../shared/roles'
import type { ServiceCtx } from '../context'

interface IdentityRow { status: string; platform_operator: number }
interface MembershipRow { role: Exclude<Role, 'none'>; status: string }

/** The actor for `identityId` on `siteId`, read from install.db. Null when they may not act on that site. */
export function principalOnSite(install: Database.Database, identityId: string, siteId: string): Actor | null {
  const identity = install.prepare('SELECT status, platform_operator FROM identities WHERE id = ?').get(identityId) as IdentityRow | undefined
  if (!identity || identity.status !== 'active') return null
  const membership = install
    .prepare("SELECT role, status FROM memberships WHERE identity_id = ? AND site_id = ? AND status = 'active'")
    .get(identityId, siteId) as MembershipRow | undefined
  const isOperator = identity.platform_operator === 1
  if (!isOperator && !membership) return null
  return actorOf({ id: identityId, role: membership?.role ?? 'none', isOperator })
}

/** The actor for a person on this context's site, from its install.db. Null when they may not act on the site. */
export function actorFor(ctx: ServiceCtx, identityId: string): Actor | null {
  return principalOnSite(installOf(ctx), identityId, ctx.siteId)
}

/** The actor for a signed-in site `users` row. */
export function resolveActor(ctx: ServiceCtx, user: { id: string }): Actor | null {
  return actorFor(ctx, user.id)
}

/** Called after people change in a classic site file, so install.db is updated at once (not at the next start). */
export function notifyUsersChanged(ctx: ServiceCtx): void {
  if (!maybeInstallOf(ctx)) return
  try {
    syncPeople(ctx)
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'install.db update after a people change failed', error: err instanceof Error ? err.message : String(err) }))
  }
}

type SessionsRevoked = (userId: string) => void
let sessionsRevoked: SessionsRevoked | null = null

/** Stage 6: when a site revokes all of a person's sessions (password reset, deactivation), revoke install.db's too. */
export function setSessionsRevokedListener(next: SessionsRevoked | null): void {
  sessionsRevoked = next
}

export function notifySessionsRevoked(userId: string): void {
  sessionsRevoked?.(userId)
}

/** Stage 6: several sites, one sign-in (SITEBUILDER_MULTISITE=1). Sessions then live in install.db. */
export function multisiteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SITEBUILDER_MULTISITE === '1'
}
