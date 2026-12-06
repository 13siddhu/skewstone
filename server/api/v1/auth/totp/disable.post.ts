import { z } from 'zod'
import { disableTotp } from '../../../../services/two-factor'
import { defineApi, parseBody, requireActor } from '../../../../utils/api'

const schema = z
  .object({
    password: z.string().min(1).max(200).optional(),
    code: z.string().trim().min(6).max(40).optional(),
  })
  .refine((value) => value.password || value.code, { message: 'Enter your current password or a code.' })

export default defineApi(async (event, ctx) => {
  const input = await parseBody(event, schema)
  disableTotp(ctx, requireActor(event).id, input)
  return { ok: true }
})
