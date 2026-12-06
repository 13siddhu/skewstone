import { resetTotp } from '../../../../../services/two-factor'
import { defineApi, param, requireCan } from '../../../../../utils/api'

export default defineApi((event, ctx) => {
  resetTotp(ctx, requireCan(event, 'users.manage'), param(event, 'id'))
  return { ok: true }
})
