import { z } from 'zod'
import { saveComponentSettings } from '../../../services/components'
import { defineApi, parseBody, requireCan } from '../../../utils/api'

// Save one section type's CSS and/or defaults. The type goes in the body: plugin types contain a slash.
const schema = z.object({
  type: z.string().min(1).max(64),
  css: z.string().max(16384).optional(),
  defaults: z.record(z.string(), z.unknown()).optional(),
})

export default defineApi(async (event, ctx) => {
  const actor = requireCan(event, 'template.edit')
  const { type, ...input } = await parseBody(event, schema)
  return saveComponentSettings(ctx, actor, type, input)
})
