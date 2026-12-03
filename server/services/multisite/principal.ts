// Multisite stage 3 (ADR 0025, ADR 0021 "Roles"): where a signed-in person's role on this site comes from.
//
// Default: the site file's `users` row, exactly as before. With SITEBUILDER_ROLES_FROM_INSTALL=1 (and
// SITEBUILDER_INSTALL_DB set) the role comes from install.db: the identity must be active, and either hold the
// platform operator flag (god mode, every site, no membership needed) or have an active membership on this site.
// No membership means no actor, so the person is treated as signed out on that site (a 404 in later stages).
import type Database from 'better-sqlite3'
import { syncInstallFromSite } from './phase1'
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

type Source = (ctx: ServiceCtx, user: { id: string; role: Role; isOperator: boolean }) => Actor | null
let source: Source | null = null

/** Point role resolution at install.db (or back at the site file with null). Set once at start-up. */
export function setPrincipalSource(next: Source | null): void {
  source = next
}

/** The actor for a site `users` row: from install.db when switched on, otherwise from the row itself. */
export function resolveActor(ctx: ServiceCtx, user: { id: string; role: Role; isOperator: boolean }): Actor | null {
  return source ? source(ctx, user) : actorOf(user)
}

type UsersChanged = (ctx: ServiceCtx) => void
let usersChanged: UsersChanged | null = null

/** Called after people change in the site file, so install.db can be re-mirrored at once (not at the next boot). */
export function setUsersChangedListener(next: UsersChanged | null): void {
  usersChanged = next
}

export function notifyUsersChanged(ctx: ServiceCtx): void {
  usersChanged?.(ctx)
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

/** Stage 6: several sites, one sign-in. Needs roles from install.db as well. Sessions then live in install.db. */
export function multisiteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SITEBUILDER_MULTISITE === '1' && rolesFromInstallEnabled(env)
}

/** True when SITEBUILDER_ROLES_FROM_INSTALL=1 and install.db is configured. */
export function rolesFromInstallEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SITEBUILDER_ROLES_FROM_INSTALL === '1' && !!env.SITEBUILDER_INSTALL_DB
}

/**
 * Switch role resolution for the legacy site to install.db, and keep install.db mirrored after every change to
 * people in the site file. Other sites (demo sandboxes) keep the site-file path. A failed mirror is logged and the
 * last mirrored state stays in force; it never falls back to the site file silently.
 */
export function enableRolesFromInstall(install: Database.Database, legacySiteId: string): void {
  // Site #1 and any site provisioned into install.db (stage 6) take roles from install.db. Sites install.db does not
  // know (demo sandboxes) keep their own rows.
  const known = install.prepare('SELECT 1 FROM sites WHERE id = ?')
  setPrincipalSource((ctx, user) => (ctx.siteId === legacySiteId || known.get(ctx.siteId) ? principalOnSite(install, user.id, ctx.siteId) : actorOf(user)))
  setUsersChangedListener((ctx) => {
    if (ctx.siteId !== legacySiteId) return
    try {
      // The drizzle handle wraps the same better-sqlite3 connection, so rows written in an open transaction are seen.
      syncInstallFromSite((ctx.db as unknown as { $client: Database.Database }).$client, install, { skipSessions: multisiteEnabled() })
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'install.db mirror after a people change failed', error: err instanceof Error ? err.message : String(err) }))
    }
  })
}
