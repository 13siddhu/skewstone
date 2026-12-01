import { z } from 'zod'
import { publishPage } from '../../../../services/publish-now'
import { defineApi, param, parseBody, requireActor } from '../../../../utils/api'

// Whoever can edit the page publishes it (no second person). `address` is the builder's required address box: it must
// be where the page goes live (the same rule the agent meets with confirm_url).
const schema = z.object({
  address: z.string().trim().max(2048).optional(),
  note: z.string().trim().max(1000).optional(),
  overrideReason: z.string().trim().min(5).max(500).optional(),
})

export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  return publishPage(ctx, actor, param(event, 'id'), await parseBody(event, schema))
})
