import { z } from 'zod'
import { publishBrand } from '../../../services/publish-now'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  return publishBrand(ctx, actor, await parseBody(event, z.object({ note: z.string().trim().max(1000).optional() })))
})
