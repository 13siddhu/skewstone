import { regenerateAgentToken } from '../../../../../services/agent/user-tokens'
import { defineApi, param, requireActor } from '../../../../../utils/api'

// A new secret for the same token; the old one stops at once. The secret is in the reply once.
export default defineApi((event, ctx) => regenerateAgentToken(ctx, requireActor(event), param(event, 'id')))
