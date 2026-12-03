// Multisite stage 2 (ADR 0025): put site #1's runtime on the event so routes take the site from the request, not
// from process-wide state. Later stages resolve /s/<slug> here; until then there is only the legacy default site.
import { demoMode } from '../services/demo-mode'
import { tryDefaultRuntime } from '../utils/state'

export default defineEventHandler((event) => {
  if (demoMode()) return
  const runtime = tryDefaultRuntime()
  if (runtime) event.context.site = runtime
})
