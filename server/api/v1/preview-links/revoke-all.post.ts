import { revokeAllPreviewLinks } from '../../../services/preview-links'
import { defineApi, requireActor } from '../../../utils/api'

// Admins: end every preview link on the site.
export default defineApi((event, ctx) => revokeAllPreviewLinks(ctx, requireActor(event)))
