// Multisite (ADR 0025): put the request's site runtime on the event so routes take the site from the request, not
// from process-wide state. Stage 6: with SITEBUILDER_MULTISITE=1, `/api/v1/s/<slug>/...` and `/agent/s/<slug>/...`
// select that site and are rewritten to the normal route (`/api/v1/...`, `/agent/...`). Everything else is site #1.
import type { H3Event } from 'h3'
import { defineEventHandler, setResponseStatus } from 'h3'
import { demoMode } from '../services/demo-mode'
import { AppError } from '../services/errors'
import { useMultisite } from '../services/multisite/state'
import { siteBySlug } from '../services/site-pool'
import { tryDefaultRuntime } from '../utils/state'

const SITE_ROUTE = /^\/(api\/v1|agent)\/s\/([a-z0-9-]{1,48})(\/[^?]*)?(\?.*)?$/

/** Rewrite the request path in place (h3 1.15 keeps it in `_path` and on the Node request). */
function rewrite(event: H3Event, path: string): void {
  ;(event as unknown as { _path: string })._path = path
  event.node.req.url = path
}

export default defineEventHandler((event) => {
  if (demoMode()) return
  const ms = useMultisite()
  const m = ms ? SITE_ROUTE.exec(event.path) : null
  if (ms && m) {
    const site = siteBySlug(ms.install, m[2]!)
    if (!site) {
      setResponseStatus(event, 404)
      return new AppError('not_found', 'That site was not found.').toBody()
    }
    event.context.site = ms.pool.get(site)
    event.context.siteRoute = { slug: site.slug, siteId: site.id }
    rewrite(event, `/${m[1]}${m[3] ?? ''}${m[4] ?? ''}`)
    return
  }
  const runtime = tryDefaultRuntime()
  if (runtime) event.context.site = runtime
})
