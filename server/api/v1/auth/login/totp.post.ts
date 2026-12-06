import { z } from 'zod'
import { AppError } from '../../../../services/errors'
import { openSession, personName } from '../../../../services/sign-in'
import { acceptTotpCode, personFromChallenge } from '../../../../services/two-factor'
import { defineApi, parseBody } from '../../../../utils/api'
import { clientIp } from '../../../../utils/client-ip'
import { hit } from '../../../../utils/rate-limit'

const schema = z.object({
  challenge: z.string().min(20).max(4000),
  code: z.string().trim().min(6).max(40),
})

export default defineApi(async (event, ctx) => {
  const { challenge, code } = await parseBody(event, schema)
  const ip = clientIp(event) ?? 'unknown'
  const limit = Math.max(1, Number(process.env.SITEBUILDER_LOGIN_LIMIT) || 10)
  if (!hit(`totp:ip:${ip}`, limit * 2, 15 * 60_000)) {
    throw new AppError('rate_limited', 'Too many sign-in attempts. Wait 15 minutes and try again.')
  }
  const who = personFromChallenge(ctx, challenge)
  if (!hit(`totp:email:${who.email.toLowerCase()}`, limit, 15 * 60_000)) {
    throw new AppError('rate_limited', 'Too many sign-in attempts. Wait 15 minutes and try again.')
  }
  const person = acceptTotpCode(ctx, challenge, code)
  return openSession(event, ctx, { id: person.id, email: person.email, name: personName(ctx, person.id) })
})
