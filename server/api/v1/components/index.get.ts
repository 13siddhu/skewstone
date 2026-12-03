import { listComponents } from '../../../services/components'
import { defineApi, requireCan } from '../../../utils/api'

// Every section type with the site's CSS and defaults for it. Editor and up (Spencer, 3 Dec 2026).
export default defineApi((event, ctx) => ({ components: listComponents(ctx, requireCan(event, 'template.edit')) }))
