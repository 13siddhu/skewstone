import { z } from 'zod'
import { PREVIEW_LINK_SUBJECTS } from '../../../db/schema'
import { listPreviewLinks, previewLinksStatus } from '../../../services/preview-links'
import { defineApi, parseQuery, requireActor } from '../../../utils/api'

// Preview links made for one page or agent change (G12), with whether the feature is on. Never returns a link secret.
const schema = z.object({ subjectType: z.enum(PREVIEW_LINK_SUBJECTS), subjectId: z.string().min(1).max(80) })

export default defineApi((event, ctx) => {
  const actor = requireActor(event)
  const q = parseQuery(event, schema)
  return { ...previewLinksStatus(ctx), links: listPreviewLinks(ctx, actor, { type: q.subjectType, id: q.subjectId }) }
})
