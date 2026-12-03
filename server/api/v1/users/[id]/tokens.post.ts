import { z } from 'zod'
import { issueUserToken } from '../../../../services/agent/user-tokens'
import { defineApi, param, parseBody, requireActor } from '../../../../utils/api'

// Issue an AI token for a person. The secret is in the reply once and never again.
const schema = z.object({ name: z.string().trim().max(80).optional(), access: z.enum(['read', 'draft']).optional() })

export default defineApi(async (event, ctx) => issueUserToken(ctx, requireActor(event), param(event, 'id'), await parseBody(event, schema)))
