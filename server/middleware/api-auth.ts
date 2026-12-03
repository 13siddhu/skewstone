// For /api/v1: CSRF origin check on writes, then resolve the session cookie to an actor.
// See docs/14-api.md#conventions and docs/15-security.md#the-builder.
import { getCookie, getRequestHeader, getRequestURL, setResponseStatus } from 'h3'
import { getSessionUser } from '../services/auth'
import { currentSandbox } from '../services/demo-sandbox'
import { demoMode } from '../services/demo-mode'
import { AppError } from '../services/errors'
import { resolveActor } from '../services/multisite/principal'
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
  // No cookie means no actor. Skip the database so liveness routes stay up in demo mode,
  // where a sandbox is deliberately not opened for /api/v1/health.
  const token = getCookie(event, SESSION_COOKIE)
  if (!token) return
  // In demo mode a session lives inside its visitor's sandbox. With no sandbox (idle eviction or a
  // redeploy cleared it) the cookie is stale, so treat the visitor as signed out rather than 503 every
  // public route, including /api/v1/demo/status, which the login page needs to show the Turnstile check.
  if (demoMode() && !currentSandbox()) return
  try {
    const ctx = useServiceCtx(event)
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
