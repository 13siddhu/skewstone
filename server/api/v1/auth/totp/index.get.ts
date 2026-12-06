import { totpStatus } from '../../../../services/two-factor'
import { defineApi, requireActor } from '../../../../utils/api'

export default defineApi((event, ctx) => totpStatus(ctx, requireActor(event).id))
