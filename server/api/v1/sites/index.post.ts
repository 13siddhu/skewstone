// Multisite stage 6: create a site (platform operators only). The creator becomes its first admin.
import { setResponseStatus } from 'h3'
import { z } from 'zod'
import { AppError } from '../../../services/errors'
import { provisionSite } from '../../../services/multisite/sites'
import { syncEdgeConfig } from '../../../services/multisite/edge-sync'
import { useMultisite } from '../../../services/multisite/state'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

const schema = z.object({ name: z.string().trim().min(1).max(120), slug: z.string().trim().toLowerCase().max(48).optional() })

export default defineApi(async (event) => {
  const actor = requireActor(event)
  if (!actor.isOperator) throw new AppError('forbidden', 'Only a platform operator can create sites.')
  const ms = useMultisite()
  if (!ms) throw new AppError('not_set_up', 'Multisite is not switched on for this builder.')
  const body = await parseBody(event, schema)
  const created = provisionSite(ms.install, ms.pool, ms.dataRoot, { name: body.name, slug: body.slug, adminIdentityId: actor.id, rootDomain: ms.rootDomain })
  syncEdgeConfig(ms)
  setResponseStatus(event, 201)
  return created
})
