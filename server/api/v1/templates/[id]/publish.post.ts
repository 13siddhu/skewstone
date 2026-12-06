import { z } from 'zod'
import { publishTemplate } from '../../../../services/publish-now'
import { defineApi, param, parseBody, requireActor } from '../../../../utils/api'

export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  return publishTemplate(ctx, actor, param(event, 'id'), await parseBody(event, z.object({ note: z.string().trim().max(1000).optional(), overrideReason: z.string().trim().min(5).max(500).optional() })))
})
