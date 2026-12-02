import { z } from 'zod'
import { ROLES_WITH_NONE } from '../../../../shared/roles'
import { inviteAndNotify } from '../../../services/site-admin'
import { defineApi, parseBody, requireActor } from '../../../utils/api'

const schema = z.object({ email: z.string().trim().email().max(254), name: z.string().trim().min(1).max(100), role: z.enum(ROLES_WITH_NONE), isOperator: z.boolean().default(false) })

// Only an operator may set isOperator or use the operator-only role; the service says 403 otherwise.
export default defineApi(async (event, ctx) => inviteAndNotify(ctx, requireActor(event), await parseBody(event, schema)))
