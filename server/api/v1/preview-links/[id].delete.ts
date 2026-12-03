import { revokePreviewLink } from '../../../services/preview-links'
import { defineApi, param, requireActor } from '../../../utils/api'

// End one preview link now. The person who made it, or an admin.
export default defineApi((event, ctx) => ({ link: revokePreviewLink(ctx, requireActor(event), param(event, 'id')) }))
