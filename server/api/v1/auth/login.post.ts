import { setResponseHeader } from 'h3'
import { z } from 'zod'
import { demoLoginFailed, demoLoginLocked, demoLoginSucceeded } from '../../../services/demo-sandbox'
import { demoMode } from '../../../services/demo-mode'
import { AppError } from '../../../services/errors'
import { findPerson, openSession } from '../../../services/sign-in'
import { twoFactorChallenge } from '../../../services/two-factor'
import { defineApi, parseBody } from '../../../utils/api'
import { clientIp } from '../../../utils/client-ip'
import { hit } from '../../../utils/rate-limit'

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
  const person = findPerson(ctx, email, password)
  if (!person) {
    if (demoMode()) demoLoginFailed(ip)
    throw new AppError('unauthenticated', "That email and password don't match.")
  }
  // Demo mode never asks for a code, even if a totp blob was stored. No session until the code, when one is required.
  const challenge = twoFactorChallenge(ctx, person.id)
  if (challenge) return challenge
  if (demoMode()) demoLoginSucceeded(ip)
  return openSession(event, ctx, person)
})
