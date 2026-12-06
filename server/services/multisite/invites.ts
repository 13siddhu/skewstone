// Multisite: inviting people onto a site other than site #1. install.db is the authority for people on those sites
// (ADR 0025), so the invite lives there: a new identity (status invited) plus a membership, or just a membership for
// someone who already has an account. The person sets a password with a one-time link; the token is stored hashed in
// install.db's auth_tokens, as site #1's are in its own file. Site #1 keeps its own invite path, mirrored as before.
import { randomBytes } from 'node:crypto'
import type Database from 'better-sqlite3'
import { NO_CONTENT_ROLE, type Role } from '../../../shared/roles'
import { newId } from '../../../shared/ids'
import { audit } from '../audit'
import { hashPassword, passwordSchema, sha256 } from '../auth'
import type { ActingAs, ServiceCtx } from '../context'
import { AppError, forbidden } from '../errors'
import type { SitePool } from '../site-pool'
import { addMember } from './sites'

export const SITE_INVITE_TTL_MS = 7 * 24 * 60 * 60_000

export interface SiteInviteResult {
  user: { id: string; email: string; name: string; role: Role; status: 'invited' | 'active' }
  /** True when the person already had an account and was only given a role here. */
  existing: boolean
  /** A one-time link token for a brand-new person (shown once to the admin who invited them). */
  inviteToken?: string
}

interface IdentityRow { id: string; email: string; name: string; status: 'invited' | 'active' | 'deactivated'; password_hash: string | null }

export function inviteToSite(install: Database.Database, pool: SitePool, ctx: ServiceCtx, actor: ActingAs, input: { email: string; name: string; role: Role; isOperator?: boolean; active?: boolean }): SiteInviteResult {
  if (input.isOperator || input.role === NO_CONTENT_ROLE) {
    if (!actor.isOperator) throw forbidden('Only an operator can make someone an operator.')
    throw new AppError('validation_failed', 'Make operators on site #1. Here, pick a site role.', [{ path: 'role', message: 'Pick a site role.' }])
  }
  const role = input.role as Exclude<Role, 'none'>
  const email = input.email.trim().toLowerCase()
  const now = ctx.now()
  const found = install.prepare('SELECT id, email, name, status, password_hash FROM identities WHERE email = ?').get(email) as IdentityRow | undefined
  if (found?.status === 'deactivated') throw new AppError('invalid_state', 'That person\'s account is deactivated. An operator can reactivate it.')
  const already = found && install.prepare("SELECT role FROM memberships WHERE identity_id = ? AND site_id = ? AND status = 'active'").get(found.id, ctx.siteId)
  if (already) throw new AppError('validation_failed', 'Someone with that email is already a user.', [{ path: 'email', message: 'Already in use.' }])
  let inviteToken: string | undefined
  const id = found?.id ?? newId('user', now.getTime())
  install.transaction(() => {
    if (!found && input.active) {
      // Active with no password: holds tokens at once; sets a password later with Forgot password.
      install
        .prepare("INSERT INTO identities (id, email, name, password_hash, status, platform_operator, created_at, last_login_at) VALUES (?, ?, ?, NULL, 'active', 0, ?, NULL)")
        .run(id, email, input.name.trim(), now.toISOString())
    } else if (!found) {
      install
        .prepare("INSERT INTO identities (id, email, name, password_hash, status, platform_operator, created_at, last_login_at) VALUES (?, ?, ?, NULL, 'invited', 0, ?, NULL)")
        .run(id, email, input.name.trim(), now.toISOString())
      inviteToken = randomBytes(32).toString('base64url')
      install
        .prepare("INSERT INTO auth_tokens (id, identity_id, site_id, purpose, created_at, expires_at, used_at) VALUES (?, ?, ?, 'invite', ?, ?, NULL)")
        .run(sha256(inviteToken), id, ctx.siteId, now.toISOString(), new Date(now.getTime() + SITE_INVITE_TTL_MS).toISOString())
    }
    addMember(install, pool, ctx.siteId, id, role, { invitedBy: actor.id, now: () => now })
  })()
  const status = found?.status === 'active' || (!found && input.active) ? 'active' : 'invited'
  audit(ctx, actor, !found && input.active ? 'user.created' : 'user.invited', { type: 'user', id }, { role, existing: !!found, status })
  return { user: { id, email, name: found?.name ?? input.name.trim(), role, status }, existing: !!found, inviteToken }
}

/** Accept an install.db invite: set the name and password, and switch the account on. False if the token is not one of these. */
export function acceptSiteInvite(install: Database.Database, raw: string, name: string, password: string, now = new Date()): { id: string; name: string; email: string } | null {
  const token = install.prepare("SELECT id, identity_id, expires_at, used_at FROM auth_tokens WHERE id = ? AND purpose = 'invite'").get(sha256(raw)) as
    | { id: string; identity_id: string; expires_at: string; used_at: string | null }
    | undefined
  if (!token) return null
  if (token.used_at || token.expires_at < now.toISOString()) throw new AppError('validation_failed', 'This link has expired or was already used. Ask for a new one.')
  const check = passwordSchema.safeParse(password)
  if (!check.success) throw new AppError('validation_failed', check.error.issues[0]!.message, [{ path: 'password', message: check.error.issues[0]!.message }])
  const person = install.prepare('SELECT id, email, name, status FROM identities WHERE id = ?').get(token.identity_id) as IdentityRow | undefined
  if (!person || person.status === 'deactivated') throw new AppError('validation_failed', 'This link has expired or was already used. Ask for a new one.')
  install.transaction(() => {
    install.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').run(now.toISOString(), token.id)
    // Only an invited account takes a password here: an active one keeps its own (it already signs in elsewhere).
    if (person.status === 'invited') install.prepare("UPDATE identities SET name = ?, password_hash = ?, status = 'active' WHERE id = ?").run(name.trim(), hashPassword(password), person.id)
  })()
  return { id: person.id, name: person.status === 'invited' ? name.trim() : person.name, email: person.email }
}
