// Finish a sign-in: the session cookie, the audit row, and last_login_at. Called only after the password and,
// when two-factor is on, the code. The password check itself does not record a sign-in.
import { setCookie, type H3Event } from 'h3'
import { eq } from 'drizzle-orm'
import { users } from '../db/schema'
import { createSession } from './auth'
import { maybeInstallOf } from './install-db'
import { audit } from './audit'
import { iso, type ServiceCtx } from './context'
import { AppError } from './errors'
import { accessOf } from './people-access'
import { checkInstallLogin, createInstallSession } from './multisite/install-sessions'
import { principalOnSite } from './multisite/principal'
import { useMultisite } from './multisite/state'
import { checkLogin } from './auth'
import { SESSION_COOKIE, secureCookies } from '../utils/api'

export interface SignedInPerson {
  id: string
  name: string
  email: string
}

export function personName(ctx: ServiceCtx, id: string): string {
  const user = ctx.db.select({ name: users.name }).from(users).where(eq(users.id, id)).get()
  if (user) return user.name
  const install = useMultisite()?.install ?? maybeInstallOf(ctx)
  const row = install?.prepare('SELECT name FROM identities WHERE id = ?').get(id) as { name: string } | undefined
  if (!row) throw new AppError('unauthenticated', 'That sign-in expired. Enter your password again.')
  return row.name
}

export function findPerson(ctx: ServiceCtx, email: string, password: string): SignedInPerson | null {
  const ms = useMultisite()
  if (ms) {
    const identity = checkInstallLogin(ms.install, email, password)
    return identity ? { id: identity.id, name: identity.name, email: identity.email } : null
  }
  const user = checkLogin(ctx, email, password)
  return user ? { id: user.id, name: user.name, email: user.email } : null
}

export function openSession(event: H3Event, ctx: ServiceCtx, person: SignedInPerson) {
  const ms = useMultisite()
  if (ms) {
    const actor = principalOnSite(ms.install, person.id, ctx.siteId)
    if (!actor) throw new AppError('unauthenticated', "That email and password don't match.")
    ms.install.prepare('UPDATE identities SET last_login_at = ? WHERE id = ?').run(ctx.now().toISOString(), person.id)
    const { token, expiresAt } = createInstallSession(ms.install, person.id, ctx.now())
    setCookie(event, SESSION_COOKIE, token, { httpOnly: true, secure: secureCookies(), sameSite: 'strict', path: '/', expires: new Date(expiresAt) })
    ms.install.prepare(`INSERT INTO audit_events (at, actor_identity_id, site_id, action) VALUES (?, ?, ?, 'auth.login')`).run(ctx.now().toISOString(), person.id, ctx.siteId)
    return { user: { id: person.id, name: person.name, email: person.email, role: actor.role, isOperator: actor.isOperator } }
  }
  const user = ctx.db.select({ status: users.status }).from(users).where(eq(users.id, person.id)).get()
  if (!user || user.status !== 'active') throw new AppError('unauthenticated', "That email and password don't match.")
  ctx.db.update(users).set({ lastLoginAt: iso(ctx) }).where(eq(users.id, person.id)).run()
  const { token, expiresAt } = createSession(ctx, person.id)
  setCookie(event, SESSION_COOKIE, token, { httpOnly: true, secure: secureCookies(), sameSite: 'strict', path: '/', expires: new Date(expiresAt) })
  const access = accessOf(ctx, person.id) ?? { role: 'none' as const, isOperator: false }
  audit(ctx, { id: person.id, ...access }, 'auth.login')
  return { user: { id: person.id, name: person.name, email: person.email, ...access } }
}
