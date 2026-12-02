import { z } from 'zod'
import { listAudit } from '../../../services/site-admin'
import { defineApi, paging, parseQuery, requireActor } from '../../../utils/api'

const schema = paging.extend({ targetType: z.string().max(40).optional(), targetId: z.string().max(64).optional(), actorId: z.string().max(64).optional() })

export default defineApi((event, ctx) => listAudit(ctx, requireActor(event), parseQuery(event, schema)))
