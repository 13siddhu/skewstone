// Multisite (ADR 0025): put the request's site runtime on the event so routes take the site from the request, not
// from process-wide state. Stage 6: the site-routes plugin has already picked another site for /api/v1/s/<slug> and
// /agent/s/<slug> (see services/multisite/route.ts); an unknown slug is a 404 here. Everything else is site #1.
import { defineEventHandler, setResponseStatus } from 'h3'
import { demoMode } from '../services/demo-mode'
import { AppError } from '../services/errors'
import { tryDefaultRuntime } from '../utils/state'

export default defineEventHandler((event) => {
  if (event.context.siteMissing) {
    setResponseStatus(event, 404)
    return new AppError('not_found', 'That site was not found.').toBody()
  }
  // Demo mode: site #1 comes from the visitor's sandbox (useServiceCtx); other sites were picked from its install.
  if (demoMode()) return
  if (event.context.site) return
  const runtime = tryDefaultRuntime()
  if (runtime) event.context.site = runtime
})
