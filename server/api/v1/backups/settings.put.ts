import { z } from 'zod'
import { updateBackupSettings } from '../../../services/site-admin'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

const schema = z.object({
  /** Absolute folder, or null for the default. */
  dir: z.string().max(500).nullable().optional(),
  encrypt: z.boolean().optional(),
})

export default defineApi(async (event, ctx) => updateBackupSettings(ctx, requireActor(event), await parseBody(event, schema)))
