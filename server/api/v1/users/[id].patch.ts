import { z } from 'zod'
import { ROLES_WITH_NONE } from '../../../../shared/roles'
import { updateUser } from '../../../services/users'
import { defineApi, param, parseBody, requireCan } from '../../../utils/api'

const schema = z.object({ role: z.enum(ROLES_WITH_NONE).optional(), isOperator: z.boolean().optional(), status: z.enum(['active', 'deactivated']).optional() })

export default defineApi(async (event, ctx) => {
  const actor = requireCan(event, 'users.manage')
  const id = param(event, 'id')
  const input = await parseBody(event, schema)
  // Only an operator may change isOperator or use the operator-only role; the service says 403 otherwise.
  updateUser(ctx, actor, id, input)
  return { ok: true }
})
