import { setCookie, setResponseHeader } from 'h3'
import { z } from 'zod'
import { checkLogin, createSession } from '../../../services/auth'
import { audit } from '../../../services/audit'
import { demoLoginFailed, demoLoginLocked, demoLoginSucceeded } from '../../../services/demo-sandbox'
import { demoMode } from '../../../services/demo-mode'
import { AppError } from '../../../services/errors'
import { checkInstallLogin, createInstallSession } from '../../../services/multisite/install-sessions'
import { principalOnSite } from '../../../services/multisite/principal'
import { useMultisite } from '../../../services/multisite/state'
import { defineApi, parseBody, secureCookies, SESSION_COOKIE } from '../../../utils/api'
import { clientIp } from '../../../utils/client-ip'
import { hit } from '../../../utils/rate-limit'
import { accessOf } from '../../../services/people-access'

const schema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
  // Demo mode checks this in the request plugin, before a sandbox is minted. Normal mode ignores it.
  turnstileToken: z.string().max(2048).optional(),
})

export default defineApi(async (event, ctx) => {
  const { email, password } = await parseBody(event, schema)
  const ip = clientIp(event) ?? 'unknown'
  if (demoMode() && demoLoginLocked(ip)) {
    setResponseHeader(event, 'retry-after', 900)
    throw new AppError('rate_limited', 'Too many sign-in attempts from this address. Wait and try again.', undefined, { retryAfterSeconds: 900 })
  }
  // The public demo has one shared, published login. A per-email cap would lock every visitor out after ten sign-ins,
  // so demo mode relies on the per-address cap, the demo lockout and Turnstile instead.
  // SITEBUILDER_LOGIN_LIMIT: sign-ins per email per 15 minutes (default 10; an address gets twice that). Raise it for test suites.
  const limit = Math.max(1, Number(process.env.SITEBUILDER_LOGIN_LIMIT) || 10)
  if (!hit(`login:ip:${ip}`, limit * 2, 15 * 60_000) || (!demoMode() && !hit(`login:email:${email.toLowerCase()}`, limit, 15 * 60_000))) {
    throw new AppError('rate_limited', 'Too many sign-in attempts. Wait 15 minutes and try again.')
  }
  // Multisite stage 6: one sign-in for every site, checked against install.db identities.
  const ms = useMultisite()
  if (ms) {
    const identity = checkInstallLogin(ms.install, email, password)
    if (!identity) {
      if (demoMode()) demoLoginFailed(ip)
      throw new AppError('unauthenticated', "That email and password don't match.")
    }
    if (demoMode()) demoLoginSucceeded(ip)
    const { token, expiresAt } = createInstallSession(ms.install, identity.id)
    setCookie(event, SESSION_COOKIE, token, { httpOnly: true, secure: secureCookies(), sameSite: 'strict', path: '/', expires: new Date(expiresAt) })
    const actor = principalOnSite(ms.install, identity.id, ctx.siteId)
    ms.install.prepare(`INSERT INTO audit_events (at, actor_identity_id, site_id, action) VALUES (?, ?, ?, 'auth.login')`).run(new Date().toISOString(), identity.id, ctx.siteId)
    return { user: { id: identity.id, name: identity.name, email: identity.email, role: actor?.role ?? 'none', isOperator: identity.platformOperator } }
  }
  const user = checkLogin(ctx, email, password)
  if (!user) {
    if (demoMode()) demoLoginFailed(ip)
    throw new AppError('unauthenticated', "That email and password don't match.")
  }
  if (demoMode()) demoLoginSucceeded(ip)
  const { token, expiresAt } = createSession(ctx, user.id)
  setCookie(event, SESSION_COOKIE, token, { httpOnly: true, secure: secureCookies(), sameSite: 'strict', path: '/', expires: new Date(expiresAt) })
  const access = accessOf(ctx, user.id) ?? { role: 'none' as const, isOperator: false }
  audit(ctx, { id: user.id, ...access }, 'auth.login')
  return { user: { id: user.id, name: user.name, email: user.email, ...access } }
})
