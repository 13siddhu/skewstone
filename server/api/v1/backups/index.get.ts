import { getQuery } from 'h3'
import { listBackups } from '../../../services/site-admin'
import { defineApi, requireActor } from '../../../utils/api'

// `?banner=1` returns only the warning the builder shell shows (no folder listing).
export default defineApi(async (event, ctx) => {
  const status = await listBackups(ctx, requireActor(event))
  return getQuery(event).banner ? { banner: status.banner } : status
})
