import { z } from 'zod'
import { savePluginCss } from '../../../../services/plugins/lifecycle'
import { defineApi, param, parseBody, requireCan } from '../../../../utils/api'

// The site's own CSS for a plugin's blocks. Editor and up, the same as plugin settings (Spencer, 2 Dec 2026).
const schema = z.object({ css: z.string().max(16384) })

export default defineApi(async (event, ctx) => {
  const actor = requireCan(event, 'plugin.configure')
  const { css } = await parseBody(event, schema)
  return savePluginCss(ctx, actor, param(event, 'id'), css)
})
