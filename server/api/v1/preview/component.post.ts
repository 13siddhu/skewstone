import { z } from 'zod'
import { renderComponentPreview } from '../../../services/draft-preview'
import { defineApi, parseBody, requireCan } from '../../../utils/api'

// One section of a type with unsaved CSS and defaults, for the section-type editor's live preview.
const schema = z.object({
  type: z.string().min(1).max(64),
  css: z.string().max(16384).optional(),
  defaults: z.record(z.string(), z.unknown()).optional(),
})

export default defineApi(async (event, ctx) => {
  requireCan(event, 'template.edit')
  return renderComponentPreview(ctx, await parseBody(event, schema))
})
