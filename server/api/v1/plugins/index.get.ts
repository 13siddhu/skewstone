import { listPlugins } from '../../../services/plugins/lifecycle'
import { defineApi, requireCan } from '../../../utils/api'

export default defineApi((event, ctx) => {
  const actor = requireCan(event, 'plugin.configure')
  return listPlugins(ctx, actor)
})
