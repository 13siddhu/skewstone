import { listBackups } from '../../../services/site-admin'
import { defineApi, requireActor } from '../../../utils/api'

export default defineApi(async (event, ctx) => listBackups(ctx, requireActor(event)))
