import { listUserTokens } from '../../../../services/agent/user-tokens'
import { defineApi, param, requireActor } from '../../../../utils/api'

// A person's AI tokens (metadata only). Admins for anyone; a person for themselves.
export default defineApi((event, ctx) => ({ tokens: listUserTokens(ctx, requireActor(event), param(event, 'id')) }))
