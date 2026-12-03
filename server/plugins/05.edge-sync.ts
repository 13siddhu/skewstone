// Multisite: rewrite edge/sites.conf soon after start and every 10 seconds when install.db changed it
// (services/multisite/edge-sync.ts). The sites API also syncs straight after creating a site. Cheap: the file is only
// written when its text changes. The database plugin sets multisite up asynchronously, so each tick looks it up
// afresh rather than deciding once at start.
import { syncEdgeConfig } from '../services/multisite/edge-sync'
import { useMultisite } from '../services/multisite/state'

export const EDGE_SYNC_MS = 10_000

export default defineNitroPlugin((nitro) => {
  if (import.meta.prerender) return
  const tick = () => {
    const ms = useMultisite()
    if (ms) syncEdgeConfig(ms)
  }
  const first = setTimeout(tick, 2_000)
  const timer = setInterval(tick, EDGE_SYNC_MS)
  first.unref?.()
  timer.unref?.()
  nitro.hooks.hook('close', () => {
    clearTimeout(first)
    clearInterval(timer)
  })
})
