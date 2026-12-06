import { startBackup } from '../../../services/site-admin'
import { defineApi, requireActor } from '../../../utils/api'

export default defineApi((event, ctx) => startBackup(ctx, requireActor(event)))
