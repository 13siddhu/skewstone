import { z } from 'zod'
import { ROLES_WITH_NONE } from '../../../../shared/roles'
import { enqueueJob } from '../../../services/jobs'
import { inviteUser } from '../../../services/users'
import { defineApi, parseBody, requireCan } from '../../../utils/api'

const schema = z.object({ email: z.string().trim().email().max(254), name: z.string().trim().min(1).max(100), role: z.enum(ROLES_WITH_NONE), isOperator: z.boolean().default(false) })

export default defineApi(async (event, ctx) => {
  const actor = requireCan(event, 'users.manage')
  const input = await parseBody(event, schema)
  // Only an operator may set isOperator or use the operator-only role; the service says 403 otherwise.
  const { user } = inviteUser(ctx, actor, input)
  // No raw token in the job payload: the email job mints its own invite link when it sends.
  enqueueJob(ctx, 'send_email', { kind: 'invite', userId: user.id }, { createdBy: actor.id })
  return { user: { id: user.id, email: user.email, name: user.name, role: user.role, status: user.status } }
})
