import { listUsers } from '../../../services/site-admin'
import { defineApi, requireActor } from '../../../utils/api'

export default defineApi((event, ctx) => listUsers(ctx, requireActor(event)))
