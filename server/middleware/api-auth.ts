// For /api/v1: CSRF origin check on writes, then resolve the session cookie to an actor.
// See docs/14-api.md#conventions and docs/15-security.md#the-builder.
// Multisite stage 6: the session lives in install.db and the actor is the person's role on the request's site; a
// request routed to a site (`/api/v1/s/<slug>`) by someone who may not act there gets a 404, as if it did not exist.
import { defineEventHandler, getCookie, getRequestHeader, getRequestURL, setResponseStatus } from 'h3'
import { getSessionUser } from '../services/auth'
import { currentSandbox } from '../services/demo-sandbox'
import { demoMode } from '../services/demo-mode'
import { AppError } from '../services/errors'
import { installSessionIdentity } from '../services/multisite/install-sessions'
import { principalOnSite, resolveActor } from '../services/multisite/principal'
import { ensurePerson } from '../services/multisite/sites'
import { useMultisite } from '../services/multisite/state'
import { SESSION_COOKIE } from '../utils/api'
import { useServiceCtx } from '../utils/state'

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])

export default defineEventHandler((event) => {
  if (!event.path.startsWith('/api/v1/')) return
  if (!SAFE.has(event.method)) {
    const expected = process.env.SITEBUILDER_ORIGIN ?? getRequestURL(event, { xForwardedHost: true, xForwardedProto: true }).origin
    if (getRequestHeader(event, 'origin') !== expected) {
      setResponseStatus(event, 403)
      return new AppError('csrf', 'This request did not come from the builder. Reload the page and try again.').toBody()
    }
  }
  const siteRoute = event.context.siteRoute as { slug: string; siteId: string } | undefined
  const hidden = () => {
    setResponseStatus(event, 404)
    return new AppError('not_found', 'That site was not found.').toBody()
  }
  // No cookie means no actor. Skip the database so liveness routes stay up in demo mode,
  // where a sandbox is deliberately not opened for /api/v1/health.
  const token = getCookie(event, SESSION_COOKIE)
  if (!token) return siteRoute ? hidden() : undefined
  // In demo mode a session lives inside its visitor's sandbox. With no sandbox (idle eviction or a
  // redeploy cleared it) the cookie is stale, so treat the visitor as signed out rather than 503 every
  // public route, including /api/v1/demo/status, which the login page needs to show the Turnstile check.
  if (demoMode() && !currentSandbox()) return
  try {
    const ctx = useServiceCtx(event)
    const ms = useMultisite()
    if (ms) {
      const identity = installSessionIdentity(ms.install, token)
      const actor = identity ? principalOnSite(ms.install, identity.id, ctx.siteId) : null
      if (!actor) return siteRoute ? hidden() : undefined
      // Keep the site file's people row in step, so foreign keys (created_by, author) hold for anyone acting here.
      // Site #1's rows are the source install.db mirrors from, so they are left alone.
      if (ctx.siteId !== ms.legacySiteId) ensurePerson(ctx, { id: identity!.id, email: identity!.email, name: identity!.name, role: actor.role, isOperator: actor.isOperator, status: 'active' })
      event.context.actor = actor
      return
    }
    const user = getSessionUser(ctx, token)
    const actor = user ? resolveActor(ctx, user) : null
    if (actor) event.context.actor = actor
  } catch (error) {
    if (error instanceof AppError) {
      setResponseStatus(event, error.status)
      return error.toBody()
    }
    throw error
  }
})
