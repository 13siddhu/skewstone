import { startTotp } from '../../../../services/two-factor'
import { defineApi, requireActor } from '../../../../utils/api'

export default defineApi((event, ctx) => startTotp(ctx, requireActor(event).id))
