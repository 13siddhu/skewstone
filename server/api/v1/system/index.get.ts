import { useRuntimeConfig } from 'nitropack/runtime'
import { systemPaths, systemStatus } from '../../../services/system'
import { defineApi, requireCan } from '../../../utils/api'
import { dbPath } from '../../../utils/state'

export default defineApi((event, ctx) => {
  requireCan(event, 'system.read')
  return systemStatus(ctx, { version: String(useRuntimeConfig().version ?? 'unknown'), ...systemPaths(ctx, dbPath) })
})
