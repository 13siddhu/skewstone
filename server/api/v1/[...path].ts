// Any /api/v1 path with no route answers 404 in the API's error shape, not the builder's HTML page.
// A removed or mistyped route must say so plainly to API clients.
import { defineApi } from '../../utils/api'
import { AppError } from '../../services/errors'

export default defineApi(() => {
  throw new AppError('not_found', 'There is no such API route.')
})
