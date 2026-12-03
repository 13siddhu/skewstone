import { previewLinksStatus } from '../../../services/preview-links'
import { defineApi, requireActor } from '../../../utils/api'

// Is the feature on, and is the server set up for it? For the Settings screen and the Share buttons.
export default defineApi((event, ctx) => {
  requireActor(event)
  return previewLinksStatus(ctx)
})
