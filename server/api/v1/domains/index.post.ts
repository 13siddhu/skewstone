import { z } from 'zod'
import { changeSiteDomain } from '../../../services/multisite/domain-admin'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

// One change to the site's addresses: add, confirm or fail (operators), primary, remove. Returns the new list.
const schema = z.object({
  change: z.enum(['add', 'confirm', 'fail', 'primary', 'remove']),
  id: z.string().max(80).optional(),
  hostname: z.string().trim().max(253).optional(),
  reason: z.string().max(300).optional(),
})

export default defineApi(async (event, ctx) => {
  const body = await parseBody(event, schema)
  return changeSiteDomain(ctx, requireActor(event), body.change, body)
})
