import { setResponseHeader } from 'h3'
import { z } from 'zod'
import { createBackupKey } from '../../../services/site-admin'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

const schema = z.object({ replace: z.boolean().optional() })

// The key is in this one response only. It is never logged; the stored copy is encrypted under SITEBUILDER_SECRET_KEY.
export default defineApi(async (event, ctx) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return createBackupKey(ctx, requireActor(event), await parseBody(event, schema))
})
