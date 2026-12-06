import { z } from 'zod'
import { EMBED_VALUE_MAX } from '../../../../shared/embeds'
import { createEmbed } from '../../../services/site'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

const schema = z.object({
  provider: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(100),
  config: z.record(z.string().max(40), z.string().max(EMBED_VALUE_MAX)),
})

export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  return createEmbed(ctx, actor, await parseBody(event, schema))
})
