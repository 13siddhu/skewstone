import { jobStatus } from '../../../services/site-admin'
import { defineApi, param, requireActor } from '../../../utils/api'

export default defineApi((event, ctx) => jobStatus(ctx, requireActor(event), param(event, 'id')))
