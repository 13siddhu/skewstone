import { listNotificationsFor } from '../../../services/site-admin'
import { defineApi, requireActor } from '../../../utils/api'

export default defineApi((event, ctx) => listNotificationsFor(ctx, requireActor(event)))
