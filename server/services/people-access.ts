// People's access to a site lives in install.db (ADR 0021): the operator flag on the identity, and a membership with a
// role per site. These helpers are the one place that writes it, for site #1 as for any other site.
import type Database from 'better-sqlite3'
import type { Role } from '../../shared/roles'
import type { ServiceCtx } from './context'
import { installOf } from './install-db'
import { syncInstallFromSite } from './multisite/phase1'

type UserStatus = 'invited' | 'active' | 'deactivated'
const MEMBERSHIP_STATUS: Record<UserStatus, 'invited' | 'active' | 'removed'> = { invited: 'invited', active: 'active', deactivated: 'removed' }

function sqliteOf(ctx: ServiceCtx): Database.Database {
  return (ctx.db as unknown as { $client: Database.Database }).$client
}

/** True for a classic site file (site #1 or a demo sandbox), whose people rows are copied into install.db. */
export function isClassicSite(install: Database.Database, siteId: string): boolean {
  const row = install.prepare('SELECT storage_ref FROM sites WHERE id = ?').get(siteId) as { storage_ref: string } | undefined
  return !row || row.storage_ref === 'legacy'
}

/**
 * Copy a classic site's people (names, emails, passwords, status) into install.db after a change in the site file.
 * Sessions are left alone: in multisite mode install.db owns them. Other sites' people already live in install.db.
 */
export function syncPeople(ctx: ServiceCtx): void {
  const install = installOf(ctx)
  if (!isClassicSite(install, ctx.siteId)) return
  syncInstallFromSite(sqliteOf(ctx), install, { skipSessions: true, now: ctx.now })
}

/** Write a person's role, operator flag and/or membership status on this site to install.db. */
export function writeAccess(ctx: ServiceCtx, userId: string, patch: { role?: Role; isOperator?: boolean; status?: UserStatus }): void {
  const install = installOf(ctx)
  syncPeople(ctx)
  install.transaction(() => {
    if (patch.isOperator !== undefined) install.prepare('UPDATE identities SET platform_operator = ? WHERE id = ?').run(patch.isOperator ? 1 : 0, userId)
    const existing = install.prepare('SELECT role, status FROM memberships WHERE identity_id = ? AND site_id = ?').get(userId, ctx.siteId) as { role: string; status: string } | undefined
    if (patch.role === 'none') {
      // No content role (an operator only): no membership on this site.
      install.prepare('DELETE FROM memberships WHERE identity_id = ? AND site_id = ?').run(userId, ctx.siteId)
      return
    }
    const status = patch.status ? MEMBERSHIP_STATUS[patch.status] : existing?.status
    if (patch.role) {
      install
        .prepare(`INSERT INTO memberships (identity_id, site_id, role, status, invited_by, created_at) VALUES (?, ?, ?, ?, NULL, ?)
                  ON CONFLICT (identity_id, site_id) DO UPDATE SET role = excluded.role, status = excluded.status`)
        .run(userId, ctx.siteId, patch.role, status ?? 'active', ctx.now().toISOString())
    } else if (existing && status && status !== existing.status) {
      install.prepare('UPDATE memberships SET status = ? WHERE identity_id = ? AND site_id = ?').run(status, userId, ctx.siteId)
    }
  })()
}

/** A person's role and operator flag on this site, from install.db (a removed membership keeps its role). Null when install.db does not know them. */
export function accessOf(ctx: ServiceCtx, userId: string): { role: Role; isOperator: boolean } | null {
  const install = installOf(ctx)
  const identity = install.prepare('SELECT platform_operator FROM identities WHERE id = ?').get(userId) as { platform_operator: number } | undefined
  if (!identity) return null
  const m = install.prepare("SELECT role FROM memberships WHERE identity_id = ? AND site_id = ?").get(userId, ctx.siteId) as { role: Role } | undefined
  return { role: m?.role ?? 'none', isOperator: identity.platform_operator === 1 }
}
