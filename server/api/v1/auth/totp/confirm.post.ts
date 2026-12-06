import { z } from 'zod'
import { confirmTotp } from '../../../../services/two-factor'
import { defineApi, parseBody, requireActor } from '../../../../utils/api'

const schema = z.object({ code: z.string().trim().min(6).max(12) })

export default defineApi(async (event, ctx) => {
  const { code } = await parseBody(event, schema)
  return confirmTotp(ctx, requireActor(event).id, code)
})
