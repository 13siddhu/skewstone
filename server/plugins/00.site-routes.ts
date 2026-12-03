// Multisite stage 6: route /api/v1/s/<slug>, /agent/s/<slug> and /s/<slug> pages before h3 reads the request path
// (h3 fixes the path for every middleware and the router before its own onRequest hook runs). A no-op when
// SITEBUILDER_MULTISITE is off.
import { eventHandler } from 'h3'
import { routeSiteRequest } from '../services/multisite/route'

export default defineNitroPlugin((nitroApp) => {
  const inner = nitroApp.h3App.handler
  nitroApp.h3App.handler = eventHandler((event) => {
    routeSiteRequest(event)
    return inner(event)
  })
})
