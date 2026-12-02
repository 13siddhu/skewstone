import { z } from 'zod'
import { publishPage } from '../../../../services/publish-now'
import { defineApi, param, parseBody, requireActor } from '../../../../utils/api'

const schema = z.object({ note: z.string().trim().max(1000).optional(), overrideReason: z.string().trim().min(5).max(500).optional() })

/** Publish a page. The old /submit path is kept so existing clients still work; it publishes, it does not start a review. */
export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  return publishPage(ctx, actor, param(event, 'id'), await parseBody(event, schema))
})
