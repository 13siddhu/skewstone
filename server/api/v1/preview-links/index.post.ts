import { z } from 'zod'
import { PREVIEW_LINK_SUBJECTS } from '../../../db/schema'
import { PREVIEW_LINK_DEFAULT_DAYS, PREVIEW_LINK_LABEL_MAX, PREVIEW_LINK_MAX_DAYS, createPreviewLink } from '../../../services/preview-links'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

// Make a preview link (G12). The response carries the link once; it is never shown again.
const schema = z
  .object({
    subjectType: z.enum(PREVIEW_LINK_SUBJECTS),
    subjectId: z.string().min(1).max(80),
    days: z.number().int().min(1).max(PREVIEW_LINK_MAX_DAYS).default(PREVIEW_LINK_DEFAULT_DAYS),
    label: z.string().trim().max(PREVIEW_LINK_LABEL_MAX).nullable().optional(),
  })
  .strict()

export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  const body = await parseBody(event, schema)
  return createPreviewLink(ctx, actor, { subject: { type: body.subjectType, id: body.subjectId }, days: body.days, label: body.label })
})
