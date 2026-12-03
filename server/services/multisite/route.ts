// Multisite stage 6: pick the site from `/api/v1/s/<slug>/…`, `/agent/s/<slug>/…` or a builder page `/s/<slug>/…`, and
// rewrite the path to the normal route. This must run before h3 reads the path for its middleware and router, so the
// site-routes plugin calls it ahead of the app handler. Middleware then puts the default site on everything else.
import type { H3Event } from 'h3'
import { getRequestHeader } from 'h3'
import { siteBySlug } from '../site-pool'
import { useMultisite } from './state'

const SITE_ROUTE = /^\/(api\/v1|agent)\/s\/([a-z0-9-]{1,48})(\/[^?]*)?(\?.*)?$/
const BUILDER_SITE_PAGE = /^\/s\/[a-z0-9-]{1,48}(\/|\?|$)/

function rewrite(event: H3Event, path: string): void {
  ;(event as unknown as { _path: string })._path = path
  event.node.req.url = path
}

export function routeSiteRequest(event: H3Event): void {
  const ms = useMultisite()
  if (!ms) return
  const path = event.node.req.url ?? '/'
  const m = SITE_ROUTE.exec(path)
  if (m) {
    const site = siteBySlug(ms.install, m[2]!)
    if (!site) {
      event.context.siteMissing = true
      return
    }
    event.context.site = ms.pool.get(site)
    event.context.siteRoute = { slug: site.slug, siteId: site.id }
    rewrite(event, `/${m[1]}${m[3] ?? ''}${m[4] ?? ''}`)
    return
  }
  // The builder page for another site is the same single-page app. Preview links share the /s/ prefix but only on
  // the preview host, which nginx marks; there the preview route answers as before.
  if (BUILDER_SITE_PAGE.test(path) && getRequestHeader(event, 'x-skewstone-surface') !== 'preview') rewrite(event, '/pages')
}
