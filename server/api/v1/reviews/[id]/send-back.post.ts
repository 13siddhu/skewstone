import { defineApi, requireActor } from '../../../../utils/api'
import { AppError } from '../../../../services/errors'

export default defineApi(async (event) => {
  requireActor(event)
  throw new AppError('invalid_state', 'Approvals were removed. Click Publish on the page, site part, brand or page type instead.')
})
