import { z } from 'zod'
import { writeSecret } from '../../../../services/site-admin'
import { defineApi, param, parseBody, requireActor } from '../../../../utils/api'

// Write-only: secrets are never returned by the API (docs/15-security.md#secrets).
export default defineApi(async (event, ctx) => {
  const actor = requireActor(event)
  const { value } = await parseBody(event, z.object({ value: z.string().min(1).max(4000) }))
  return writeSecret(ctx, actor, param(event, 'name'), value)
})
